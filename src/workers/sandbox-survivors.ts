// After a job's setup step (setup-phase.ts): find and kill any process it left behind, even one that left its process group,
// moved its working folder away, cleared its environment and keeps forking a new copy of itself and exiting ("pid hopping"),
// so that a list of processes is out of date before it can be acted on.
//
// What still gives it away is its sandbox: macOS keeps a process in the sandbox it was started in, and that sandbox lets it
// write the job's checkout, which no other process of this user's may do unless it is unsandboxed (or is another sandbox that
// happens to allow that folder). So a survivor is: sandboxed, allowed by its own sandbox to write the checkout, and NOT allowed to
// write the folder the checkout is in, asked of the kernel with sandbox_check(3). The last part is what tells a step's own
// narrow sandbox from a loose one of another program that may write nearly everything (one that only closes a few folders for
// reading): the folder above is the worker's, and no step may write it. A process cannot leave or widen its sandbox, so a real
// leftover always matches.
//
// The list, the check and the kill happen together in a small compiled helper, with no time in between for a process to move
// on: pass after pass, the new pids first, every pid again whenever a pass finds nothing, until two whole passes in a row find
// nothing. If that does not happen within a cap, the answer is null and the caller fails the job. macOS only (null elsewhere).
//
// Linux needs none of this: setup has a PID namespace of its own (setup-bwrap.ts), and the kernel ends a namespace's first process
// only after every other process in it is dead. So that one is killed, and seen gone (endNamespace).

import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

type Sweeper = (dir: string, cap: number, sinceSec: number) => number
let loading: Promise<Sweeper | null> | null = null

// sandbox_check is variadic: the call is made from C, so the platform's calling convention for the path is kept.
const SOURCE = `extern int sandbox_check(int pid, const char *operation, int type, ...);
extern int proc_listallpids(void *buffer, int buffersize);
extern int kill(int pid, int sig);
extern int getpid(void);
extern int proc_pidinfo(int pid, int flavor, unsigned long long arg, void *buffer, int buffersize);
#define MAXP 100000
static int pids[MAXP];
static unsigned char neg[MAXP];
static unsigned char dead[MAXP];
/* One that takes a while to end is killed again (dead is cleared), and counted once. */
static unsigned char counted[MAXP];
static int self;
extern unsigned int getuid(void);
static unsigned int me;
static unsigned long long since;
/* From struct proc_bsdinfo (136 bytes): status at word 1 (5 = SZOMB), uid at word 5, start seconds at bytes 120..127. A zombie
   has no BSD info at all. So: running, this user's, and started since setup began (no long-lived program is ever touched). */
static int candidate(int pid) {
  unsigned int b[64];
  if (proc_pidinfo(pid, 3 /* PROC_PIDTBSDINFO */, 0, b, 136) != 136) return 0;
  unsigned long long start = (unsigned long long)b[30] | ((unsigned long long)b[31] << 32);
  return b[1] != 5 && b[5] == me && start + 1 >= since;
}
static int ours(int pid, const char *dir, const char *above) {
  return candidate(pid) && sandbox_check(pid, 0, 0) == 1 && sandbox_check(pid, "file-write-data", 1, dir) == 0
    && sandbox_check(pid, "file-write-data", 1, above) != 0;
}
/* One pass: list, check, kill at once. all = also the pids a pass already found not to be ours. Returns how many it found, -1 if it could not list. */
static int pass(const char *dir, const char *above, int all, int *killed) {
  int n = proc_listallpids(pids, (int)sizeof(pids));
  if (n <= 0) return -1;
  int found = 0;
  for (int i = 0; i < n && i < MAXP; i++) {
    int pid = pids[i];
    if (pid <= 1 || pid == self || pid >= MAXP) continue;
    if (!all && (neg[pid] || dead[pid])) continue;
    if (ours(pid, dir, above)) {
      kill(pid, 9);
      found++;
      dead[pid] = 1;
      if (!counted[pid]) { counted[pid] = 1; (*killed)++; }
    } else neg[pid] = 1;
  }
  return found;
}
int sya_sweep(const char *dir, const char *above, int cap, double sinceSec) {
  self = getpid();
  me = getuid();
  since = (unsigned long long)sinceSec;
  for (int i = 0; i < MAXP; i++) { neg[i] = 0; dead[i] = 0; counted[i] = 0; }
  int killed = 0, quiet = 0;
  for (int it = 0; it < cap; it++) {
    int f = pass(dir, above, 0, &killed);
    if (f < 0) return -1;
    if (f > 0) { quiet = 0; continue; }
    for (int i = 0; i < MAXP; i++) neg[i] = 0;
    f = pass(dir, above, 1, &killed);
    if (f < 0) return -1;
    if (f > 0) { quiet = 0; for (int i = 0; i < MAXP; i++) dead[i] = 0; continue; }
    if (++quiet >= 2) return killed;
  }
  return -1;
}
`

async function load(): Promise<Sweeper | null> {
  if (process.platform !== 'darwin') return null
  const dir = await mkdtemp(join(tmpdir(), 'syai-sbcheck-'))
  try {
    const src = join(dir, 'sweep.c')
    await writeFile(src, SOURCE)
    const { cc, FFIType, ptr } = await import('bun:ffi')
    const { symbols } = cc({ source: src, symbols: { sya_sweep: { args: [FFIType.ptr, FFIType.ptr, FFIType.i32, FFIType.f64], returns: FFIType.i32 } } })
    return (path, cap, sinceSec) => { const b = Buffer.from(`${path}\0`); const above = Buffer.from(`${dirname(path)}\0`); return symbols.sya_sweep(ptr(b), ptr(above), cap, sinceSec) }
  } catch { return null } finally { await rm(dir, { recursive: true, force: true }).catch(() => {}) }
}

/** The compiled helper, made once; a failure is not kept, so the next setup tries again. */
async function sweeper(): Promise<Sweeper | null> {
  const s = await (loading ??= load())
  if (!s) loading = null
  return s
}

/** Most passes before giving up (a pass over new pids takes well under a millisecond). */
export const SWEEP_CAP = 200_000

/**
 * Kill every process of this user's, started since `sinceMs`, whose own sandbox may write `dir` (an existing folder, real path) and not the folder it is in,
 * until two whole passes in a row find none. Start time, user and sandbox are read for each pid at the moment it is killed. How many were killed; null when this cannot be done here or did not settle within the cap (the caller must not go on).
 */
export async function killSandboxedWriters(dir: string, sinceMs: number, o: { cap?: number } = {}): Promise<number | null> {
  const s = await sweeper()
  if (!s) return null
  const n = s(dir, o.cap ?? SWEEP_CAP, Math.floor(sinceMs / 1000))
  return n < 0 ? null : n
}

/** `/proc/<pid>/stat`'s state and start time (they follow the last ')': a program's name may hold anything). Pure. */
export function procStat(text: string): { state: string; start: string } | null {
  const f = text.slice(text.lastIndexOf(')') + 2).trim().split(' ')
  return text.includes(')') && f.length > 19 ? { state: f[0]!, start: f[19]! } : null
}

/** Null: no such process. One that is there but cannot be read is an error, never taken for gone. */
const readStat = async (pid: number): Promise<string | null> => {
  try { return await readFile(`/proc/${pid}/stat`, 'utf8') } catch (e) {
    const code = (e as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ESRCH') return null
    throw e
  }
}

/** The sandbox's first process, by its pid on this computer. `start`: its start time when first seen (a reused pid is not it); null when it was already gone. */
export interface NamespaceInit { pid: number; start: string | null }

/** The first process's pid from what bwrap wrote on its `--info-fd`; null while that is not whole. */
export function infoChildPid(text: string): number | null {
  try { const n = (JSON.parse(text) as { 'child-pid'?: unknown } | null)?.['child-pid']; return Number.isInteger(n) && (n as number) > 1 ? n as number : null } catch { return null }
}

/** Read bwrap's `--info-fd` for the sandbox's first process. Null: bwrap named none. Rejects when it is there but cannot be read. */
export async function watchNamespace(info: AsyncIterable<unknown>, read = readStat): Promise<NamespaceInit | null> {
  let text = ''
  for await (const c of info) {
    text += String(c)
    const pid = infoChildPid(text)
    if (pid === null) { if (text.length > 4096) return null; continue }
    const stat = await read(pid)
    const s = stat === null ? null : procStat(stat)
    if (stat !== null && !s) throw new Error(`could not read process ${pid}`)
    return { pid, start: s?.start ?? null }
  }
  return null
}

/**
 * Kill a PID namespace by its first process and wait until that one is gone or a zombie, which the kernel allows only once
 * nothing else in the namespace is alive. False when that was not seen in time (the caller must not go on).
 */
export async function endNamespace(init: NamespaceInit, o: { read?: (pid: number) => Promise<string | null>; kill?: (pid: number) => void; tries?: number; wait?: () => Promise<void> } = {}): Promise<boolean> {
  if (init.start === null) return true
  const read = o.read ?? readStat
  const kill = o.kill ?? ((pid: number) => { try { process.kill(pid, 'SIGKILL') } catch { /* gone */ } })
  const wait = o.wait ?? (() => new Promise<void>(r => setTimeout(r, 20)))
  for (let i = 0; i < (o.tries ?? 500); i++) {
    const text = await read(init.pid)
    if (text === null) return true
    const s = procStat(text)
    if (!s) return false
    if (s.start !== init.start || s.state === 'Z' || s.state === 'X') return true
    kill(init.pid)
    await wait()
  }
  return false
}

/** How many processes this user has now (setup's process limit is set from it; Linux's limit counts threads, so there they are counted). Null when ps cannot say. */
export function userProcessCount(): Promise<number | null> {
  return new Promise(res => {
    execFile('ps', ['-A', ...(process.platform === 'linux' ? ['-L'] : []), '-o', 'uid='], { timeout: 15_000, maxBuffer: 16 * 1024 * 1024 }, (_e, out) => {
      const uid = String(process.getuid?.() ?? -1)
      const n = (out ?? '').split('\n').filter(l => l.trim() === uid).length
      res(n > 0 ? n : null)
    })
  })
}
