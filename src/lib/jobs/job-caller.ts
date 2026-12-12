// Is this request coming from inside a job? A job must never start a job, and a header or an
// environment value is something the job can simply leave out. So the daemon looks at the
// PROCESS that made the connection: it finds who owns the caller's loopback socket and asks
// whether that process (or one of its parents) stands in a process group of a running job on
// this computer (the group ids local jobs record in local-jobs/pids/).
import { execFile } from 'node:child_process'
import { readdir, readFile } from 'node:fs/promises'
import { networkInterfaces } from 'node:os'
import { join } from 'node:path'
import { panePids } from '../system/tmux.ts'
import { addressKey } from './allow-hosts.ts'
import { cloneJobReader } from './clone-jobs.ts'
import { isFinal, type Job } from './job-store.ts'

/** One connection to the daemon, as its listener saw it: the caller's address and source port, and the daemon's own port. */
export interface PeerConn { port: number; ip?: string; local?: number }
/** The caller's connection, noted by the daemon's listener for each request (a Request cannot carry it). */
const peerConns = new WeakMap<Request, PeerConn>()
export const notePeerPort = (req: Request, port: number | undefined, o: { ip?: string; local?: number } = {}): void => {
  if (port) peerConns.set(req, { port, ...(o.ip ? { ip: o.ip } : {}), ...(o.local ? { local: o.local } : {}) })
}
export const peerPortOf = (req: Request): number | undefined => peerConns.get(req)?.port
export const peerConnOf = (req: Request): PeerConn | undefined => peerConns.get(req)

/** null = the tool failed or timed out (so the answer is unknown, never "nothing"). */
const run = (cmd: string, args: string[]): Promise<string | null> => new Promise(res => {
  // A non-zero exit with output is an answer (lsof exits 1 for "no match"); a timeout or a missing tool is not.
  execFile(cmd, args, { timeout: 5_000, maxBuffer: 8 * 1024 * 1024 }, (err, out) => res(err && typeof (err as { code?: unknown }).code !== 'number' ? null : (out ?? '')))
})

/** The process groups of the jobs running on this computer now (the pid files of commands/local-jobs.ts). */
export async function runningJobGroups(seeyouraiHome: string): Promise<Set<number>> {
  const dir = join(seeyouraiHome, 'local-jobs', 'pids')
  const out = new Set<number>()
  for (const f of await readdir(dir).catch(() => [] as string[])) {
    const n = Number((await readFile(join(dir, f), 'utf8').catch(() => '')).trim())
    if (Number.isInteger(n) && n > 1) out.add(n)
  }
  return out
}

/** Is this address one of this machine's own (loopback, or any of its interfaces: LAN, tailnet)? A job can dial any of them. */
export function isOwnAddress(ip: string | undefined, interfaces: () => ReturnType<typeof networkInterfaces> = networkInterfaces): boolean {
  if (!ip) return false
  const a = ip.replace(/^::ffff:/i, '')
  if (a === '::1' || a.startsWith('127.')) return true
  // Compared in one spelling (case, zeros and an IPv6 zone do not matter): a resolver and the interface list may write one address two ways.
  const key = addressKey(a)
  for (const list of Object.values(interfaces())) for (const i of list ?? []) if (i.address === a || (key !== null && addressKey(i.address) === key)) return true
  return false
}

export interface JobCallerDeps {
  /** The pid that owns the client end of this connection to the daemon; null = not found or the tool failed. */
  pidOfPort?: (port: number, conn: PeerConn) => Promise<number | null>
  /** pid -> { ppid, pgid }; null = gone or the tool failed. */
  procInfo?: (pid: number) => Promise<{ ppid: number; pgid: number } | null>
  groups?: (home: string) => Promise<Set<number>>
}

/** An address as lsof prints it (`[::1]`) or as the listener gave it (`::ffff:127.0.0.1`), made comparable. */
const bare = (a: string) => a.replace(/^\[|\]$/g, '').replace(/^::ffff:/i, '').toLowerCase()

/**
 * From `lsof -Fpn`, the pid holding the CLIENT end of exactly this connection: the line
 * `n<caller ip>:<caller port>-><daemon ip>:<daemon port>`, the caller's address being the one the daemon saw and the far
 * end one of this machine's own addresses. Never the first line that merely has `:<port>->` (another socket on that port
 * number, or one to another server). No daemon port or caller address known = null (unknown, so refused).
 */
export function pidFromLsof(out: string, conn: PeerConn): number | null {
  if (!conn.local || !conn.ip) return null
  const want = bare(conn.ip)
  let pid = 0
  for (const l of out.split('\n')) {
    if (l.startsWith('p')) { pid = Number(l.slice(1)); continue }
    if (!l.startsWith('n') || pid <= 1) continue
    const m = /^n(\[[^\]]+\]|[^:\[\]]+):(\d+)->(\[[^\]]+\]|[^:\[\]]+):(\d+)$/.exec(l.trim())
    if (!m || Number(m[2]) !== conn.port || Number(m[4]) !== conn.local) continue
    if (bare(m[1]!) !== want || !isOwnAddress(bare(m[3]!))) continue
    return pid
  }
  return null
}

async function defaultPidOfPort(port: number, conn: PeerConn): Promise<number | null> {
  // The client end: its LOCAL port is the caller's source port (the daemon's end has it as the remote one).
  const out = await run('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:ESTABLISHED', '-Fpn'])
  return out === null ? null : pidFromLsof(out, conn)
}

/**
 * Walk up from pid through its parents: 'hit' when `hit` says so of one, 'clear' when the walk reaches the top (pid 1),
 * 'unknown' when a step cannot be read or the walk is longer than 64 (a chain we did not finish proves nothing).
 */
async function walkUp(pid: number, hit: (pid: number, info: { ppid: number; pgid: number }) => boolean, procInfo: (pid: number) => Promise<{ ppid: number; pgid: number } | null>): Promise<'hit' | 'clear' | 'unknown'> {
  for (let hop = 0; hop < 64; hop++) {
    if (pid <= 1) return 'clear'
    const info = await procInfo(pid)
    if (!info) return 'unknown'
    if (hit(pid, info)) return 'hit'
    pid = info.ppid
  }
  return 'unknown'
}

async function defaultProcInfo(pid: number): Promise<{ ppid: number; pgid: number } | null> {
  const out = await run('ps', ['-o', 'ppid=,pgid=', '-p', String(pid)])
  const [ppid, pgid] = (out ?? '').trim().split(/\s+/).map(Number)
  return Number.isInteger(ppid) && Number.isInteger(pgid) ? { ppid: ppid!, pgid: pgid! } : null
}

/**
 * Is this request made from inside a job? 'job' = its process is in a running job's group; 'no' = traced
 * and it is not; 'unknown' = a job is running and the caller could not be traced. The caller refuses 'job'
 * AND 'unknown': it FAILS CLOSED, because a job can make the tools fail or time out. With no job running
 * there is nothing to be: 'no', and no process is looked at. Only for a caller on one of this machine's addresses.
 */
export async function callerKind(req: Request, home: string | undefined, d: JobCallerDeps = {}): Promise<'job' | 'no' | 'unknown'> {
  if (!home) return 'no'
  const groups = await (d.groups ?? runningJobGroups)(home)
  if (groups.size === 0) return 'no'
  const conn = peerConnOf(req)
  if (!conn) return 'unknown'
  const pid = await (d.pidOfPort ?? defaultPidOfPort)(conn.port, conn)
  if (!pid) return 'unknown'
  const r = await walkUp(pid, (_, info) => groups.has(info.pgid), d.procInfo ?? defaultProcInfo)
  return r === 'hit' ? 'job' : r === 'clear' ? 'no' : 'unknown'
}

/** True for a job and for a caller that could not be traced while a job runs (the callers only refuse). */
export async function callerIsJob(req: Request, home: string | undefined, d: JobCallerDeps = {}): Promise<boolean> {
  return (await callerKind(req, home, d)) !== 'no'
}

/** One clone-job reader per home, so each job file that is not a clone is read once (lib/jobs/clone-jobs.ts). */
const cloneReaders = new Map<string, () => Promise<Job[]>>()

/**
 * The root process of each running instance of an agent (commands/instances.ts): its tmux pane, whose tree is the copy.
 * Both kinds of record count: a clone job in the job store (every clone started here now) and an old record in
 * <home>/instances. Missing the first would let a new clone start clones.
 * null = a running instance whose pane could not be read (tmux failed, or it is ending): unknown, never "none".
 */
export async function runningInstanceRoots(seeyouraiHome: string, pids: (session: string) => Promise<number[]> = panePids, unreadable?: (session: string) => void): Promise<Set<number> | null> {
  const dir = join(seeyouraiHome, 'instances')
  const sessions = new Set<string>()
  for (const f of await readdir(dir).catch(() => [] as string[])) {
    if (!/^i-[0-9a-f]{8}\.json$/.test(f)) continue
    const rec = await readFile(join(dir, f), 'utf8').then(t => JSON.parse(t) as { state?: unknown; session?: unknown }).catch(() => null)
    if (!rec || rec.state !== 'running' || typeof rec.session !== 'string') continue
    sessions.add(rec.session)
  }
  let reader = cloneReaders.get(seeyouraiHome)
  if (!reader) { reader = cloneJobReader(seeyouraiHome); cloneReaders.set(seeyouraiHome, reader) }
  for (const j of await reader()) if (!isFinal(j.status) && typeof j.clone?.session === 'string') sessions.add(j.clone.session)
  const out = new Set<number>()
  let unknown = false
  for (const session of sessions) {
    const got = await pids(session)
    if (!got.length) { unknown = true; unreadable?.(session) }
    for (const p of got) out.add(p)
  }
  return unknown ? null : out
}

export interface InstanceCallerDeps extends Pick<JobCallerDeps, 'pidOfPort' | 'procInfo'> {
  roots?: (home: string) => Promise<Set<number> | null>
  /** Told once per instance session whose pane could not be read (so every call is refused while it runs). */
  log?: (line: string) => void
}

/** Instance sessions already reported unreadable, so the log says it once, not on every call. */
const saidUnreadable = new Set<string>()

/**
 * Is this request made from inside an instance (a copy of an agent in its own tmux pane)? An instance is told not to
 * write the brain, so it may not accept or decline the agent's brain changes either. Like callerIsJob it FAILS CLOSED:
 * true when an instance is running and the caller could not be traced, or a running instance's pane could not be read.
 * With no instance running it is false and no process is looked at.
 */
export async function callerIsInstance(req: Request, home: string | undefined, d: InstanceCallerDeps = {}): Promise<boolean> {
  if (!home) return false
  const roots = await (d.roots ?? (h => runningInstanceRoots(h, panePids, session => {
    if (saidUnreadable.has(session)) return
    saidUnreadable.add(session)
    ;(d.log ?? ((l: string) => console.error(l)))(`daemon: instance ${session}: its tmux pane could not be read, so while it is marked running no caller here can accept or decline a brain change (end it, or wait for the tick to notice it is gone)`)
  })))(home)
  if (!roots) return true
  if (roots.size === 0) return false
  const conn = peerConnOf(req)
  if (!conn) return true
  const pid = await (d.pidOfPort ?? defaultPidOfPort)(conn.port, conn)
  if (!pid) return true
  return (await walkUp(pid, p => roots.has(p), d.procInfo ?? defaultProcInfo)) !== 'clear'
}
