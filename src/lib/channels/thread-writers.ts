// Is it safe to roll a thread now: is every running process that may write (or read) thread files
// one that takes the threads lock and reads archives (lib/channels/thread-roll.ts)?
//
// The processes that live long enough to be an older build than the one rolling are the web
// channel servers (started by an agent's session, they keep running through an update until the
// agent restarts) and the dashboard (restarted by an update, unless that restart failed). A short
// command (`seeyourai chat …`, a hook) always runs the build on disk.
//
// An older build cannot be asked anything, and it leaves nothing that says what it is. So each
// process of a build that DOES take the lock says so: at start it leaves a marker,
// <home>/.thread-writers/<pid>.json, with its pid, when it wrote it and the lock level it keeps.
// When a roll is due, the process list (ps) is read once: a web channel server or a dashboard of
// this home (and, for a channel server, of this agent) with no valid marker is an older build, or
// one that cannot be told, and the roll waits (logged once). A roll is only ever late, never wrong:
// a list that cannot be read waits too.
//
// Why a marker plus ps, and not the marker alone: an older build writes no marker, so only the
// process list can show that one is there. Why not ps alone: the command line of a channel
// server is the same for every build (the binary is replaced in place by an update).
//
// A marker is valid for a process only when the process started before the marker was written:
// a pid reused by a later process (an older build cannot start after the update, but any other
// program can) started after it, so a stale marker never vouches for it.
//
// Builds from before this file (lock-aware or not) leave no marker: rolling waits until each of
// their processes is gone, which an agent's restart does. Rolling off, this is never called;
// only the markers are written.

import { mkdirSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { expandTilde } from '../core/paths.ts'
import { writeFileAtomicSync } from '../core/atomic-write.ts'
import { envHas, pidAlive, type ProcRow } from '../system/proc.ts'

/** The markers' folder, in the seeyourai home (not under channels/: that folder's names are agents). */
export const WRITERS_DIR = '.thread-writers'
export const writersDir = (home: string): string => join(home, WRITERS_DIR)

/**
 * What a marker vouches for: 1 = takes the threads lock around every append, and reads a thread as
 * its archives then its live file (follows a roll). A later change to the layout raises it, and
 * ROLL_LEVEL with it, so a build that knows only the old one holds rolling back again.
 */
export const WRITER_LEVEL = 1
/** The level a roll needs of every running writer. */
export const ROLL_LEVEL = 1

export type WriterKind = 'web-channel' | 'dashboard'

export interface WriterMarker {
  pid: number
  /** When it was written, in ms since the epoch. */
  at: number
  level: number
  kind: WriterKind
  version?: string
}

/** What kind of thread writer a command line is, or null when it is none. Pure. */
export function threadWriterKind(command: string): WriterKind | null {
  // Matched from the start of the command line: the program itself (seeyourai, or bun running a
  // checkout's file), never a word further along, so a shell or tmux line that only mentions
  // `seeyourai dashboard` in its arguments is not taken for a dashboard.
  const SYA = String.raw`^(?:\S*/)?seeyourai\s+`
  const BUN = String.raw`^(?:\S*/)?bun(?:\s+-\S+)*\s+(?:run\s+)?\S*`
  const c = command.trim()
  // A checkout runs the same commands through bun: `bun [flags] [run] <path>/cli.ts internal channel web`.
  const CLI = String.raw`^(?:\S*/)?bun(?:\s+-\S+)*\s+(?:run\s+)?(?:\S*/)?cli\.ts\s+`
  if (new RegExp(`${SYA}internal channel web(?:\\s|$)|${CLI}internal channel web(?:\\s|$)|${BUN}/channels/web/server\\.ts(?:\\s|$)`).test(c)) return 'web-channel'
  if (new RegExp(`${SYA}(?:internal daemon|dashboard)(?:\\s|$)|${CLI}(?:internal daemon|dashboard)(?:\\s|$)`).test(c)) return 'dashboard'
  return null
}

function parseMarker(text: string): WriterMarker | null {
  try {
    const m = JSON.parse(text) as Partial<WriterMarker>
    if (!Number.isInteger(m.pid) || typeof m.at !== 'number' || !Number.isFinite(m.at) || typeof m.level !== 'number') return null
    if (m.kind !== 'web-channel' && m.kind !== 'dashboard') return null
    return { pid: m.pid!, at: m.at, level: m.level, kind: m.kind, ...(typeof m.version === 'string' ? { version: m.version } : {}) }
  } catch { return null }
}

/** The markers in a home, by pid. Unreadable ones are left out (they vouch for nobody). */
export function readMarkers(home: string): Map<number, WriterMarker> {
  const out = new Map<number, WriterMarker>()
  let names: string[] = []
  try { names = readdirSync(writersDir(home)) } catch { return out }
  for (const n of names) {
    if (!/^\d+\.json$/.test(n)) continue
    let m: WriterMarker | null = null
    try { m = parseMarker(readFileSync(join(writersDir(home), n), 'utf8')) } catch { /* gone meanwhile */ }
    if (m && `${m.pid}.json` === n) out.set(m.pid, m)
  }
  return out
}

export interface MarkOpts {
  pid?: number
  now?: () => number
  version?: string
  /** Is a pid alive (markers of dead ones are removed on the way). */
  alive?: (pid: number) => boolean
  /** Remove the marker when this process exits (default true). */
  onExit?: boolean
}

/**
 * Leave this process's marker (see the top of the file). Best effort: a marker that cannot be
 * written only makes rolling wait. Also removes the markers of processes that are gone. Returns
 * the function that removes it again.
 */
export function markThreadWriter(home: string, kind: WriterKind, o: MarkOpts = {}): () => void {
  const pid = o.pid ?? process.pid
  const dir = writersDir(home)
  const file = join(dir, `${pid}.json`)
  const alive = o.alive ?? pidAlive
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    for (const n of readdirSync(dir)) {
      const other = /^(\d+)\.json$/.exec(n)
      if (other && Number(other[1]) !== pid && !alive(Number(other[1]))) rmSync(join(dir, n), { force: true })
    }
    const m: WriterMarker = { pid, at: (o.now ?? Date.now)(), level: WRITER_LEVEL, kind, ...(o.version ? { version: o.version } : {}) }
    writeFileAtomicSync(file, `${JSON.stringify(m)}\n`, { mode: 0o600 })
  } catch { /* rolling waits for this process: never wrong */ }
  let removed = false
  const remove = () => {
    if (removed) return
    removed = true
    try { rmSync(file, { force: true }) } catch { /* a stale marker vouches for no later process */ }
  }
  if (o.onExit !== false) process.once('exit', remove)
  return remove
}

// ------------------------------------------------------------------ the check

/** The process list: null when it cannot be read (rolling then waits). */
function psRows(): ProcRow[] | null {
  try {
    const r = Bun.spawnSync(['ps', '-axo', 'pid=,ppid=,pgid=,stat=,lstart=,command='], { env: { ...process.env, LC_ALL: 'C' }, stdout: 'pipe', stderr: 'ignore' })
    if (r.exitCode !== 0) return null
    const rows: ProcRow[] = []
    for (const line of r.stdout.toString().split('\n')) {
      const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(\S+\s+\S+\s+\S+\s+\S+\s+\S+)(?:\s+(.*))?$/.exec(line)
      if (m) rows.push({ pid: +m[1]!, ppid: +m[2]!, pgid: +m[3]!, stat: m[4]!, start: Date.parse(m[5]!), command: m[6] ?? '' })
    }
    return rows.length ? rows : null // ps always lists itself: an empty list was not read
  } catch { return null }
}

/** Another process's environment as text (lib/system/proc.ts readProcessEnv, synchronous); null when it cannot be read. */
function envOf(pid: number): string | null {
  try {
    if (process.platform === 'linux') return readFileSync(`/proc/${pid}/environ`, 'utf8')
    const r = Bun.spawnSync(['ps', 'eww', '-o', 'command=', '-p', String(pid)], { env: { ...process.env, LC_ALL: 'C' }, stdout: 'pipe', stderr: 'ignore' })
    const out = r.exitCode === 0 ? r.stdout.toString() : ''
    return out || null
  } catch { return null }
}

/** The value of `key` in an environment text (ps or /proc), or null when it is not set. */
const envValue = (env: string, key: string): string | null => new RegExp(`(?:^|[\\s\\0])${key}=([^\\s\\0]*)`).exec(env)?.[1] ?? null

/**
 * Is a process's SEEYOURAI_HOME another home than `home`? Compared after ~ is expanded, a trailing /
 * dropped and links resolved, so a writer of this home spelled another way (~/.seeyourai, a link)
 * still counts as ours. A home that does not exist (a test home since deleted) is another one;
 * when `home` itself cannot be resolved, nothing can be told and it counts as ours.
 */
export function isOtherHome(theirs: string, home: string): boolean {
  const real = (p: string): string | null => {
    try { return realpathSync(resolve(expandTilde(p))) } catch { return null }
  }
  const b = real(home)
  if (b === null) return false
  const a = real(theirs)
  return a === null || a !== b
}

const hasKey = (env: string, key: string) => new RegExp(`(?:^|[\\s\\0])${key}=`).test(env)

export interface ScanDeps {
  /** The process list, or null when it cannot be read. */
  rows?: () => ProcRow[] | null
  readEnv?: (pid: number) => string | null
  markers?: (home: string) => Map<number, WriterMarker>
  selfPid?: number
}

/**
 * The thread writers of this home (and, for a channel server, of agent `bot`) that are running
 * with no valid marker of ROLL_LEVEL: older builds, or ones that cannot be told. A process whose
 * environment names another home or another agent is not ours; one whose environment cannot be
 * read is counted (it may be). Null = the process list could not be read.
 */
export function unmarkedWriters(home: string, bot: string, d: ScanDeps = {}): ProcRow[] | null {
  const rows = (d.rows ?? psRows)()
  if (!rows) return null
  const self = d.selfPid ?? process.pid
  let markers: Map<number, WriterMarker> | null = null
  const out: ProcRow[] = []
  for (const row of rows) {
    if (row.pid === self || row.stat.startsWith('Z')) continue
    const kind = threadWriterKind(row.command)
    if (!kind) continue
    markers ??= (d.markers ?? readMarkers)(home)
    const m = markers.get(row.pid)
    // Started before its marker was written (ps gives whole seconds, rounded down): the process that wrote it.
    if (m && m.level >= ROLL_LEVEL && Number.isFinite(row.start) && row.start <= m.at) continue
    const env = (d.readEnv ?? envOf)(row.pid)
    if (env !== null) {
      const theirHome = envValue(env, 'SEEYOURAI_HOME')
      if (theirHome !== null && isOtherHome(theirHome, home)) continue
      if (kind === 'web-channel' && hasKey(env, 'BOT_NAME') && !envHas(env, 'BOT_NAME', bot)) continue
    }
    out.push(row)
  }
  return out
}

/** How long one answer of rollWaitsFor is kept (so an append while a roll waits does not read the process list each time). */
export const CHECK_MS = 60_000

const answers = new Map<string, { at: number; why: string | null }>()
const said = new Set<string>()

export interface GateOpts extends ScanDeps {
  now?: () => number
  log?: (s: string) => void
}

/**
 * Why a roll of agent `bot`'s threads must wait now, or null when it need not: a thread writer
 * that may not take the threads lock is running (see unmarkedWriters). Kept CHECK_MS; logged once
 * per set of processes.
 */
export function rollWaitsFor(home: string, bot: string, o: GateOpts = {}): string | null {
  const now = (o.now ?? Date.now)()
  const key = `${home}\0${bot}`
  const had = answers.get(key)
  if (had && now - had.at < CHECK_MS) return had.why
  const found = unmarkedWriters(home, bot, o)
  const why = found === null
    ? 'the process list could not be read, so a thread writer of an older build cannot be ruled out'
    : found.length
      ? `a thread writer that may not take the threads lock is running (pid ${found.map(r => r.pid).join(', ')}; an older build, or one started before this one): rolling waits until it restarts`
      : null
  answers.set(key, { at: now, why })
  if (answers.size > 256) answers.clear()
  const once = `${key}\0${why}`
  if (why && !said.has(once)) {
    said.add(once)
    o.log?.(`thread roll: not rolling ${bot}'s threads: ${why}`)
  }
  return why
}

/** For tests: forget the kept answers and what was logged. */
export function forgetRollChecks(): void {
  answers.clear()
  said.clear()
}

/** The home and agent of a threads lock (<home>/channels/<bot>/web/.threads.lock, thread-roll.ts threadsLockPath). */
export function lockOwner(lockPath: string): { home: string; bot: string } {
  const chat = dirname(lockPath) // <home>/channels/<bot>/web
  const botDir = dirname(chat)
  return { home: dirname(dirname(botDir)), bot: basename(botDir) }
}
