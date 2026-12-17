// After a job's setup step (setup-phase.ts): find and kill any process it left behind, even one that left its process group,
// moved its working folder away, cleared its environment and keeps forking a new copy of itself and exiting ("pid hopping"),
// so that a list of processes is out of date before it can be acted on.
//
// What still gives it away is its sandbox: macOS keeps a process in the sandbox it was started in, and that sandbox lets it
// write the job's checkout, which no other process of this user's may do unless it is unsandboxed (or is another sandbox that
// happens to allow that folder). So a survivor is: sandboxed, and allowed by its own sandbox to write the checkout, asked of
// the kernel with sandbox_check(3).
//
// The list, the check and the kill happen together in a small compiled helper, with no time in between for a process to move
// on: pass after pass, the new pids first, every pid again whenever a pass finds nothing, until two whole passes in a row find
// nothing. If that does not happen within a cap, the answer is null and the caller fails the job. macOS only (null elsewhere).

import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MACH_MARK_RE } from './job-sandbox.ts'

type Sweeper = (dir: string, cap: number, sinceSec: number, byMark: boolean) => number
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
/* mark: 0 = dir is a folder the process's sandbox may write (setup); 1 = dir is a made-up service name only its sandbox may look
   up, and it may not look up Launch Services (a preview sidecar: every other sandbox that allows a name it has never heard of
   allows Launch Services too). 2 = the global-name filter of sandbox_check. */
static int mark;
static int ours(int pid, const char *dir) {
  if (!candidate(pid) || sandbox_check(pid, 0, 0) != 1) return 0;
  if (!mark) return sandbox_check(pid, "file-write-data", 1, dir) == 0;
  return sandbox_check(pid, "mach-lookup", 2, dir) == 0 && sandbox_check(pid, "mach-lookup", 2, "com.apple.coreservices.launchservicesd") != 0;
}
/* One pass: list, check, kill at once. all = also the pids a pass already found not to be ours. Returns how many it found, -1 if it could not list. */
static int pass(const char *dir, int all, int *killed) {
  int n = proc_listallpids(pids, (int)sizeof(pids));
  if (n <= 0) return -1;
  int found = 0;
  for (int i = 0; i < n && i < MAXP; i++) {
    int pid = pids[i];
    if (pid <= 1 || pid == self || pid >= MAXP) continue;
    if (!all && (neg[pid] || dead[pid])) continue;
    if (ours(pid, dir)) {
      kill(pid, 9);
      found++;
      if (!dead[pid]) { dead[pid] = 1; (*killed)++; }
    } else neg[pid] = 1;
  }
  return found;
}
int sya_sweep(const char *dir, int cap, double sinceSec, int byMark) {
  mark = byMark;
  self = getpid();
  me = getuid();
  since = (unsigned long long)sinceSec;
  for (int i = 0; i < MAXP; i++) { neg[i] = 0; dead[i] = 0; }
  int killed = 0, quiet = 0;
  for (int it = 0; it < cap; it++) {
    int f = pass(dir, 0, &killed);
    if (f < 0) return -1;
    if (f > 0) { quiet = 0; continue; }
    for (int i = 0; i < MAXP; i++) neg[i] = 0;
    f = pass(dir, 1, &killed);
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
    const { symbols } = cc({ source: src, symbols: { sya_sweep: { args: [FFIType.ptr, FFIType.i32, FFIType.f64, FFIType.i32], returns: FFIType.i32 } } })
    return (path, cap, sinceSec, byMark) => { const b = Buffer.from(`${path}\0`); return symbols.sya_sweep(ptr(b), cap, sinceSec, byMark ? 1 : 0) }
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
 * Kill every process of this user's, started since `sinceMs`, whose own sandbox may write `dir` (an existing folder, real path),
 * until two whole passes in a row find none. Start time, user and sandbox are read for each pid at the moment it is killed. How many were killed; null when this cannot be done here or did not settle within the cap (the caller must not go on).
 */
export async function killSandboxedWriters(dir: string, sinceMs: number, o: { cap?: number } = {}): Promise<number | null> {
  const s = await sweeper()
  if (!s) return null
  const n = s(dir, o.cap ?? SWEEP_CAP, Math.floor(sinceMs / 1000), false)
  return n < 0 ? null : n
}

/**
 * The same hunt for a sandbox marked with a made-up service name (job-sandbox.ts, `machMark`: a job's preview sidecar): kill
 * every process of this user's, started since `sinceMs`, whose own sandbox may look up `mark` and may not look up Launch
 * Services, read from the kernel for each pid at the moment it is killed. No other sandbox allows that name, and nothing the
 * marked sandbox runs can change it, move away from it or hide behind a link. How many were killed; null when this cannot be
 * done here, the mark is not one, or it did not settle within the cap.
 */
export async function killSandboxedByMark(mark: string, sinceMs: number, o: { cap?: number } = {}): Promise<number | null> {
  if (!MACH_MARK_RE.test(mark)) return null
  const s = await sweeper()
  if (!s) return null
  const n = s(mark, o.cap ?? SWEEP_CAP, Math.floor(sinceMs / 1000), true)
  return n < 0 ? null : n
}

/** How many processes this user has now (setup's process limit is set from it). Null when ps cannot say. */
export function userProcessCount(): Promise<number | null> {
  return new Promise(res => {
    execFile('ps', ['-A', '-o', 'uid='], { timeout: 15_000, maxBuffer: 16 * 1024 * 1024 }, (_e, out) => {
      const uid = String(process.getuid?.() ?? -1)
      const n = (out ?? '').split('\n').filter(l => l.trim() === uid).length
      res(n > 0 ? n : null)
    })
  })
}
