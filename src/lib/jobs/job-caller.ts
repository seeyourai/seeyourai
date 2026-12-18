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
 * Walk up from pid through its parents: the first match, 'clear' when the walk reaches the top (pid 1),
 * 'unknown' when a step cannot be read or the walk is longer than 64 (a chain we did not finish proves nothing).
 */
async function walkUp<T>(pid: number, match: (pid: number, info: { ppid: number; pgid: number }) => T | undefined, procInfo: (pid: number) => Promise<{ ppid: number; pgid: number } | null>): Promise<T | 'clear' | 'unknown'> {
  for (let hop = 0; hop < 64; hop++) {
    if (pid <= 1) return 'clear'
    const info = await procInfo(pid)
    if (!info) return 'unknown'
    const found = match(pid, info)
    if (found !== undefined) return found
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
  const r = await walkUp(pid, (_, info) => groups.has(info.pgid) ? 'job' as const : undefined, d.procInfo ?? defaultProcInfo)
  return r === 'clear' ? 'no' : r
}

/** True for a job and for a caller that could not be traced while a job runs (the callers only refuse). */
export async function callerIsJob(req: Request, home: string | undefined, d: JobCallerDeps = {}): Promise<boolean> {
  return (await callerKind(req, home, d)) !== 'no'
}

/** One clone-job reader per home, so each job file that is not a clone is read once (lib/jobs/clone-jobs.ts). */
const cloneReaders = new Map<string, () => Promise<Job[]>>()

export interface CloneCaller { id: string; agent?: string; job?: string }

/**
 * The root process of each running instance of an agent (commands/instances.ts): its tmux pane, whose tree is the copy.
 * Both kinds of record count: a clone job in the job store (every clone started here now) and an old record in
 * <home>/instances. Missing the first would let a new clone start clones.
 * null = a running instance whose pane could not be read (tmux failed, or it is ending): unknown, never "none".
 */
export async function runningInstanceRoots(seeyouraiHome: string, pids: (session: string) => Promise<number[]> = panePids, unreadable?: (session: string) => void): Promise<Map<number, CloneCaller> | null> {
  const dir = join(seeyouraiHome, 'instances')
  const sessions = new Map<string, CloneCaller>()
  for (const f of await readdir(dir).catch(() => [] as string[])) {
    if (!/^i-[0-9a-f]{8}\.json$/.test(f)) continue
    const rec = await readFile(join(dir, f), 'utf8').then(t => JSON.parse(t) as { state?: unknown; session?: unknown; agent?: unknown; remote?: unknown }).catch(() => null)
    // A clone on a worker keeps a session name here, but its pane lives on the worker: no process of this computer can be it.
    if (!rec || rec.state !== 'running' || typeof rec.session !== 'string' || rec.remote) continue
    sessions.set(rec.session, { id: f.slice(0, -5), ...(typeof rec.agent === 'string' ? { agent: rec.agent } : {}) })
  }
  let reader = cloneReaders.get(seeyouraiHome)
  if (!reader) { reader = cloneJobReader(seeyouraiHome); cloneReaders.set(seeyouraiHome, reader) }
  for (const j of await reader()) if (!isFinal(j.status) && typeof j.clone?.session === 'string') {
    sessions.set(j.clone.session, { id: j.clone.id, job: j.id, ...(j.agent ? { agent: j.agent } : {}) })
  }
  const out = new Map<number, CloneCaller>()
  let unknown = false
  for (const [session, clone] of sessions) {
    const got = await pids(session)
    if (!got.length) { unknown = true; unreadable?.(session) }
    for (const p of got) out.set(p, clone)
  }
  return unknown ? null : out
}

export interface InstanceCallerDeps extends Pick<JobCallerDeps, 'pidOfPort' | 'procInfo'> {
  roots?: (home: string) => ReturnType<typeof runningInstanceRoots>
  /** Told once per instance session whose pane could not be read (so every call is refused while it runs). */
  log?: (line: string) => void
}

/** Instance sessions already reported unreadable, so the log says it once, not on every call. */
const saidUnreadable = new Set<string>()

/**
 * Identify a clone by its pane ancestry. Use the socket owner for a request, or the CLI's own pid for
 * a direct command. An unreadable pane or an incomplete trace returns 'unknown'.
 */
export async function callerInstance(req: Request | number, home: string | undefined, d: InstanceCallerDeps = {}): Promise<CloneCaller | 'no' | 'unknown'> {
  if (!home) return 'no'
  const roots = await (d.roots ?? (h => runningInstanceRoots(h, panePids, session => {
    if (saidUnreadable.has(session)) return
    saidUnreadable.add(session)
    ;(d.log ?? ((l: string) => console.error(l)))(`instance ${session}: cannot read its tmux pane. Caller checks are blocked until it ends or the tick notices it is gone`)
  })))(home)
  if (!roots) return 'unknown'
  if (roots.size === 0) return 'no'
  const conn = typeof req === 'number' ? undefined : peerConnOf(req)
  const pid = typeof req === 'number' ? req : conn && await (d.pidOfPort ?? defaultPidOfPort)(conn.port, conn)
  if (!pid) return 'unknown'
  const result = await walkUp(pid, p => roots.get(p), d.procInfo ?? defaultProcInfo)
  return result === 'clear' ? 'no' : result
}

/** The brain and instance guards also refuse an unknown caller while a clone runs. */
export async function callerIsInstance(req: Request, home: string | undefined, d: InstanceCallerDeps = {}): Promise<boolean> {
  return (await callerInstance(req, home, d)) !== 'no'
}

export interface AgentSessionDeps extends Pick<JobCallerDeps, 'pidOfPort' | 'procInfo'> {
  /** The pids at the root of the agent's own tmux session (its pane); empty = not running or not readable. */
  rootsOf?: (session: string) => Promise<number[]>
}

/**
 * Is this request made from inside the agent's OWN session: its process walks up to the pane of the agent's tmux session
 * (bot-roster sessionOf)? A job or a copy runs in other trees, and any other program on this computer is not under that pane.
 * Anything that cannot be traced is no. It stops mistakes and other local programs, not a hostile process the agent itself
 * starts (that is the agent, as far as anything can tell).
 */
export async function callerIsAgentSession(req: Request, session: string, d: AgentSessionDeps = {}): Promise<boolean> {
  const roots = new Set(await (d.rootsOf ?? panePids)(session).catch(() => [] as number[]))
  if (!roots.size) return false
  const conn = peerConnOf(req)
  const pid = conn && await (d.pidOfPort ?? defaultPidOfPort)(conn.port, conn)
  if (!pid) return false
  const r = await walkUp(pid, p => (roots.has(p) ? true : undefined), d.procInfo ?? defaultProcInfo)
  return r === true
}
