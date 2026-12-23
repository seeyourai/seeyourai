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

export interface Proc { pid: number; ppid: number; key: string; started: number }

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

/** The arguments of some processes, whole. */
async function argvOf(pids: number[]): Promise<Map<number, string>> {
  const out = new Map<number, string>()
  for (const l of (await run('ps', ['-ww', '-o', 'pid=,command=', '-p', pids.join(',')])).split('\n')) {
    const m = l.trim().match(/^(\d+)\s([\s\S]*)$/)
    if (m) out.set(Number(m[1]), m[2]!)
  }
  return out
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

/** A process as it was first seen under the job's first process. Its line stays known when a parent ends and `ps` shows another. */
export interface Seen { key: string; started: number; /** When it was first seen. */ at: number; /** The process that started it; null = the job's first process. */ up: Seen | null }

/**
 * The processes that carry job `id`'s tag in their environment and began at or after `since` (ms): those that stand in one of `dirs`, and
 * the others. Never this process or one above it. Null: the processes could not be listed.
 */
export async function taggedProcesses(id: string, dirs: readonly string[], since: number): Promise<{ inside: number[]; elsewhere: number[] } | null> {
  const table = await processTable()
  if (!table.length) return null
  const keep = protectedPids(table)
  const tagged = [...await pidsWithTag(id, new Set(table.filter(p => p.started >= since && !keep.has(p.pid)).map(p => p.pid)))]
  if (!tagged.length) return { inside: [], elsewhere: [] }
  const at = new Set<number>()
  for (const dir of dirs) for (const pid of await pidsInFolder(dir, tagged)) at.add(pid)
  // On macOS ps shows arguments and environment as one line: one that names the tag in its arguments (a search for it) is not known to carry it.
  if (process.platform !== 'linux') for (const [pid, args] of await argvOf(tagged)) if (args.includes(`${JOB_TAG_ENV}=${id}`)) at.delete(pid)
  return { inside: tagged.filter(p => at.has(p)), elsewhere: tagged.filter(p => !at.has(p)) }
}

/**
 * The words of a command line, each between single spaces, so a command compares with the arguments of the shell that carries it:
 * the shell's quoting is no word, and what ps writes for a byte it does not print (\012 for a line break) is a gap, as that byte is.
 * Claude Code gives the first command of a pipe an empty input: that is not of the command either.
 */
const wordsOf = (s: string): string => ` ${s
  .replace(/\\([0-3][0-7]{2})/g, (_, o: string) => String.fromCharCode(parseInt(o, 8)))
  .replace(/<[\s\\]*\/dev\/null/g, ' ')
  .replace(/[^A-Za-z0-9]+/g, ' ').trim()} `

/**
 * Of a job's own processes, those of ONE command the agent started: `family` (descendants of the job's first process, never the
 * first process itself) that began with the command or later, grouped by the first of their line that did. A line that goes through
 * something an earlier command left running (a server) is never the command's; only what ran before the job's `first` command (its
 * program) may stand above it. Of the groups, the one whose arguments carry the command's words. None or several: no choice.
 */
export async function commandTrees(o: { table: Proc[]; family: ReadonlyMap<number, Seen>; at: number; first: number; command: string; argv: (pids: number[]) => Promise<Map<number, string>> }): Promise<{ pids: number[] } | { why: string }> {
  // ps shows start times to the second, and the command can begin just before its line in the stream is read.
  const floor = Math.floor(o.at / 1000) * 1000 - 1000
  const since = (s: Seen) => s.at >= o.at - 500 && s.started >= floor
  const groups = new Map<Seen, number[]>()
  for (const { pid } of o.table) {
    let top = o.family.get(pid) ?? null
    if (!top || !since(top)) continue
    let up = top.up
    while (up && since(up)) { top = up; up = up.up }
    while (up && up.at < o.first - 500) up = up.up
    if (!up) groups.set(top, [...(groups.get(top) ?? []), pid])
  }
  if (!groups.size) return { why: 'no process of it was found: it may have just ended' }
  const words = wordsOf(o.command)
  const argv = await o.argv([...groups.values()].flat()).catch(() => new Map<number, string>())
  const named = words.trim().length >= 3 ? [...groups.values()].filter(pids => pids.some(pid => wordsOf(argv.get(pid) ?? '').includes(words))) : []
  if (named.length !== 1) return { why: 'could not tell which of the job\'s processes are this command: stop the job instead' }
  return { pids: named[0]! }
}

export interface JobSweeper {
  /**
   * End one running command of the job and nothing else: asked to stop, then killed. `at`: when it began; `first`: when the job's
   * first one did. `onEnding` is called as soon as the first signals went.
   */
  stopCommand(o: { command: string; at: number; first: number; onEnding?: () => void }): Promise<{ ended: number } | { why: string }>
  /** Stop polling. */
  stop(): void
  /** Kill every process of the job that is still alive; returns how many were killed. Null: the processes could not be listed, or every look found another, so some may be left. */
  sweep(): Promise<number | null>
}

export function trackJob(o: { rootPid: number; dir: string; id: string; /** Count the job's processes from this time (ms) instead: when its setup step began. */ since?: number; pollMs?: number; log?: (line: string) => void; kill?: (pid: number) => void; /** Tests: the process table, the arguments of processes, the first (gentle) signal, and the wait after it. */ table?: () => Promise<Proc[]>; argv?: (pids: number[]) => Promise<Map<number, string>>; ask?: (pid: number) => void; graceMs?: number }): JobSweeper {
  const kill = o.kill ?? ((pid: number) => { try { process.kill(pid, 'SIGKILL') } catch { /* gone */ } })
  const ask = o.ask ?? ((pid: number) => { try { process.kill(pid, 'SIGTERM') } catch { /* gone */ } })
  const readTable = o.table ?? processTable
  const seen = new Map<number, string>([]) // pid -> key, for every descendant seen of the job's first process
  const firstSeen = new Map<number, Seen>() // for the pids in `seen`
  // Nothing that began before the job's first process is the job's. Until it is seen in the table: a second before this moment (the job was started just now).
  const sinceFloor = o.since !== undefined ? Math.floor(o.since / 1000) * 1000 - 1000 : undefined
  let rootStart = sinceFloor ?? Math.floor(Date.now() / 1000) * 1000 - 1000
  let rootKey: string | null = null
  let warned = false
  /** `at`: when the look was over, so a command that began while it was under way never counts as older than itself. */
  const note = (table: Proc[], at = Date.now()) => {
    if (!table.length) return
    if (!warned && table.some(p => !Number.isFinite(p.started))) { warned = true; o.log?.(`job ${o.id}: could not read some process start times; processes that left the job's group may be missed`) }
    const live = new Map(table.map(p => [p.pid, p.key]))
    // A recorded pid counts only while it is still the same process (same start time).
    for (const [pid, key] of [...seen]) if (live.get(pid) !== key) { seen.delete(pid); firstSeen.delete(pid) }
    if (!rootKey) {
      const r = table.find(p => p.pid === o.rootPid)
      if (r) { rootKey = r.key; if (Number.isFinite(r.started)) rootStart = sinceFloor !== undefined ? Math.min(sinceFloor, r.started) : r.started }
    }
    const family = new Set<number>([...(rootKey && live.get(o.rootPid) === rootKey ? [o.rootPid] : []), ...seen.keys()])
    // Repeat so a chain seen in one snapshot (child, grandchild) is all taken.
    for (let changed = true; changed;) {
      changed = false
      for (const p of table) {
        if (!family.has(p.pid) && family.has(p.ppid) && p.pid !== process.pid && p.started >= rootStart) { family.add(p.pid); seen.set(p.pid, p.key); firstSeen.set(p.pid, { key: p.key, started: p.started, at, up: firstSeen.get(p.ppid) ?? null }); changed = true }
      }
    }
  }
  let busy = false
  const poll = async () => {
    if (busy) return
    busy = true
    try { note(await readTable()) } catch { /* next time */ } finally { busy = false }
  }
  void poll()
  const timer = setInterval(() => { void poll() }, o.pollMs ?? 1000)
  timer.unref?.()

  return {
    stop: () => clearInterval(timer),
    async stopCommand(c) {
      const table = await readTable().catch(() => [] as Proc[])
      if (!table.length) return { why: 'this computer could not list its processes' }
      note(table)
      const picked = await commandTrees({ table, family: firstSeen, at: c.at, first: c.first, command: c.command, argv: o.argv ?? argvOf })
      if ('why' in picked) return picked
      const keep = protectedPids(table)
      const key = new Map(table.map(p => [p.pid, p.key]))
      // Never the job's own program, and only what this job started (`seen`).
      const own = (pid: number) => pid !== o.rootPid && !keep.has(pid) && seen.has(pid)
      const targets = picked.pids.filter(own)
      if (!targets.length) return { why: 'no process of it was found: it may have just ended' }
      for (const pid of targets) ask(pid)
      c.onEnding?.()
      await new Promise(r => setTimeout(r, o.graceMs ?? 2_000))
      // What did not stop, and what those processes started meanwhile: the same processes (pid and start time), or their children.
      const later = await readTable().catch(() => [] as Proc[])
      note(later)
      const ended = new Set(targets)
      const left = new Set(later.filter(p => ended.has(p.pid) && key.get(p.pid) === p.key).map(p => p.pid))
      for (let changed = true; changed;) {
        changed = false
        for (const p of later) if (!left.has(p.pid) && left.has(p.ppid) && own(p.pid)) { left.add(p.pid); ended.add(p.pid); changed = true }
      }
      for (const pid of left) kill(pid)
      return { ended: ended.size }
    },
    async sweep() {
      clearInterval(timer)
      let dir = o.dir
      try { dir = await realpath(o.dir) } catch { /* folder already gone: the open-file test finds nothing */ }
      const killed = new Set<number>()
      for (let pass = 0; pass < PASSES; pass++) {
        const table = await readTable().catch(() => [] as Proc[])
        if (!table.length) return null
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
        if (!targets.length) return killed.size
        for (const pid of targets) { kill(pid); killed.add(pid) }
        await new Promise(r => setTimeout(r, 100))
      }
      // Every look found one more: a job that keeps starting processes may have one still.
      return null
    },
  }
}
