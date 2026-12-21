// ENDING A JOB MEANS NOTHING OF IT SURVIVES. Killing the job's process group is not enough: a child that
// double-forks and calls setsid() leaves the group, and macOS's sandbox has no pid namespace, so the survivor keeps the
// job's rights (its folder, its allowed hosts). After the group kill the worker therefore also finds, by facts only,
// every process that belongs to the job and kills it, pass after pass until none is left.
//
// A process belongs to the job only if it STARTED AT OR AFTER the job's first process (a shell or editor of the owner
// that merely stands in the folder, a grep that names the tag, or a process holding a hard link to the job's file, all
// began earlier) AND any of these is true (never its name, never a pattern):
//   - it was seen as a descendant of the job's first process while the job ran (pid + start time, so a reused pid is not it);
//   - its working folder is inside the job's folder (macOS: lsof -d cwd), or on Linux also a file it holds open (/proc/<pid>/cwd and /fd);
//   - its environment carries this job's SEEYOURAI_JOB tag (macOS: `ps eww`, which cannot show the environment of Apple's
//     own programs such as /bin/sleep; Linux: /proc/<pid>/environ). The tag is a bonus on top of the first two.
// The worker's own process and its ancestors are never touched.

import { execFile } from 'node:child_process'
import { readdir, readFile, readlink, realpath } from 'node:fs/promises'
import { inside } from './job-command.ts'

export const JOB_TAG_ENV = 'SEEYOURAI_JOB'
const PASSES = 5

interface Proc { pid: number; ppid: number; key: string; started: number }

const run = (cmd: string, args: string[]): Promise<string> => new Promise(res => {
  // The same text on every computer: ps's start times are in the owner's language otherwise.
  execFile(cmd, args, { env: { ...process.env, LC_ALL: 'C', LANG: 'C', TZ: 'UTC' }, timeout: 15_000, maxBuffer: 64 * 1024 * 1024 }, (_e, out) => res(out ?? ''))
})

/** The process table: pid, parent, and a key (pid + start time) that a reused pid cannot share. */
export async function processTable(): Promise<Proc[]> {
  const out = await run('ps', ['-A', '-o', 'pid=,ppid=,lstart='])
  const procs: Proc[] = []
  for (const l of out.split('\n')) {
    const m = l.trim().match(/^(\d+)\s+(\d+)\s+(.+)$/)
    if (m) procs.push({ pid: Number(m[1]), ppid: Number(m[2]), key: `${m[1]}:${m[3]!.trim()}`, started: Date.parse(`${m[3]!.trim()} UTC`) })
  }
  return procs
}

/** Of `pids`, those with a working folder or an open file inside `dir` (by path, not by inode). */
async function pidsInFolder(dir: string, pids: number[]): Promise<Set<number>> {
  const found = new Set<number>()
  if (process.platform === 'linux') {
    for (const pid of pids) {
      const base = `/proc/${pid}`
      const cwd = await readlink(`${base}/cwd`).catch(() => '')
      if (cwd && inside(cwd.replace(/ \(deleted\)$/, ''), dir)) { found.add(pid); continue }
      for (const fd of await readdir(`${base}/fd`).catch(() => [] as string[])) {
        const t = await readlink(`${base}/fd/${fd}`).catch(() => '')
        if (t.startsWith('/') && inside(t.replace(/ \(deleted\)$/, ''), dir)) { found.add(pid); break }
      }
    }
    return found
  }
  // Only the young processes are asked, and only where they STAND (their working folder). An open file is not used:
  // lsof names a file by the vnode's latest link, so a hard link made by the job would pull in an unrelated process.
  for (let i = 0; i < pids.length; i += 200) {
    let p = 0
    for (const l of (await run('lsof', ['-w', '-n', '-P', '-a', '-d', 'cwd', '-F', 'pn', '-p', pids.slice(i, i + 200).join(',')])).split('\n')) {
      if (l.startsWith('p')) p = Number(l.slice(1))
      else if (l.startsWith('n/') && p && inside(l.slice(1), dir)) found.add(p)
    }
  }
  return found
}

/** Pids whose environment carries the job's tag. */
async function pidsWithTag(id: string, only: Set<number>): Promise<Set<number>> {
  const found = new Set<number>()
  const tag = `${JOB_TAG_ENV}=${id}`
  if (process.platform === 'linux') {
    for (const e of await readdir('/proc').catch(() => [] as string[])) {
      if (!/^\d+$/.test(e) || !only.has(Number(e))) continue
      const env = await readFile(`/proc/${e}/environ`, 'utf8').catch(() => '')
      if (env.split('\0').includes(tag)) found.add(Number(e))
    }
    return found
  }
  for (const l of (await run('ps', ['eww', '-A', '-o', 'pid=,command='])).split('\n')) {
    const m = l.trim().match(/^(\d+)\s(.*)$/)
    if (m && only.has(Number(m[1])) && (m[2] === tag || m[2]!.endsWith(` ${tag}`) || m[2]!.includes(` ${tag} `))) found.add(Number(m[1]))
  }
  return found
}

/** The pids that must never be touched: this process and everything above it. */
function protectedPids(table: Proc[]): Set<number> {
  const byPid = new Map(table.map(p => [p.pid, p]))
  const keep = new Set<number>([0, 1, process.pid])
  for (let p = byPid.get(process.pid); p && !keep.has(p.ppid); p = byPid.get(p.ppid)) keep.add(p.ppid)
  return keep
}

export interface JobSweeper {
  /** Stop polling. */
  stop(): void
  /** Kill every process of the job that is still alive; returns how many were killed. */
  sweep(): Promise<number>
}

export function trackJob(o: { rootPid: number; dir: string; id: string; /** Count the job's processes from this time (ms) instead: when its setup step began. */ since?: number; pollMs?: number; log?: (line: string) => void; kill?: (pid: number) => void }): JobSweeper {
  const kill = o.kill ?? ((pid: number) => { try { process.kill(pid, 'SIGKILL') } catch { /* gone */ } })
  const seen = new Map<number, string>([]) // pid -> key, for every descendant seen of the job's first process
  // Nothing that began before the job's first process is the job's. Until it is seen in the table: a second before this moment (the job was started just now).
  const sinceFloor = o.since !== undefined ? Math.floor(o.since / 1000) * 1000 - 1000 : undefined
  let rootStart = sinceFloor ?? Math.floor(Date.now() / 1000) * 1000 - 1000
  let rootKey: string | null = null
  let warned = false
  const note = (table: Proc[]) => {
    if (!table.length) return
    if (!warned && table.some(p => !Number.isFinite(p.started))) { warned = true; o.log?.(`job ${o.id}: could not read some process start times; processes that left the job's group may be missed`) }
    const live = new Map(table.map(p => [p.pid, p.key]))
    // A recorded pid counts only while it is still the same process (same start time).
    for (const [pid, key] of [...seen]) if (live.get(pid) !== key) seen.delete(pid)
    if (!rootKey) {
      const r = table.find(p => p.pid === o.rootPid)
      if (r) { rootKey = r.key; if (Number.isFinite(r.started)) rootStart = sinceFloor !== undefined ? Math.min(sinceFloor, r.started) : r.started }
    }
    const family = new Set<number>([...(rootKey && live.get(o.rootPid) === rootKey ? [o.rootPid] : []), ...seen.keys()])
    // Repeat so a chain seen in one snapshot (child, grandchild) is all taken.
    for (let changed = true; changed;) {
      changed = false
      for (const p of table) {
        if (!family.has(p.pid) && family.has(p.ppid) && p.pid !== process.pid && p.started >= rootStart) { family.add(p.pid); seen.set(p.pid, p.key); changed = true }
      }
    }
  }
  let busy = false
  const poll = async () => {
    if (busy) return
    busy = true
    try { note(await processTable()) } catch { /* next time */ } finally { busy = false }
  }
  void poll()
  const timer = setInterval(() => { void poll() }, o.pollMs ?? 1000)
  timer.unref?.()

  return {
    stop: () => clearInterval(timer),
    async sweep() {
      clearInterval(timer)
      let dir = o.dir
      try { dir = await realpath(o.dir) } catch { /* folder already gone: the open-file test finds nothing */ }
      const killed = new Set<number>()
      for (let pass = 0; pass < PASSES; pass++) {
        const table = await processTable().catch(() => [] as Proc[])
        // No process table (ps failed): nothing is known, so nothing is killed this pass.
        if (!table.length) break
        note(table)
        const live = new Map(table.map(p => [p.pid, p.key]))
        const keep = protectedPids(table)
        const hit = new Set<number>()
        for (const [pid, key] of seen) if (live.get(pid) === key) hit.add(pid)
        if (rootKey && live.get(o.rootPid) === rootKey) hit.add(o.rootPid)
        // Only processes that began with or after the job's first process can be matched by folder or tag.
        const young = table.filter(p => p.started >= rootStart && !keep.has(p.pid)).map(p => p.pid)
        const youngSet = new Set(young)
        for (const pid of await pidsInFolder(dir, young).catch(() => new Set<number>())) hit.add(pid)
        for (const pid of await pidsWithTag(o.id, youngSet).catch(() => new Set<number>())) hit.add(pid)
        const targets = [...hit].filter(p => !keep.has(p))
        if (!targets.length) break
        for (const pid of targets) { kill(pid); killed.add(pid) }
        await new Promise(r => setTimeout(r, 100))
      }
      return killed.size
    },
  }
}
