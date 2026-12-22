// A schedule's `when:` check: a shell command that runs before the agent is woken.
// The tick starts it and does not wait (schedules/check-run.ts). What it decided is
// kept here, under the seeyourai home, so a skip is "checked, nothing new" rather than
// a missed run, and a failure is visible. The command's output, when it found work,
// is a file in data/<agent>/runs/ — never in the agent's own folder.

import { randomBytes } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, utimesSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomicSync } from '../lib/core/atomic-write.ts'
import { machineLockHeld } from '../lib/core/machine-lock.ts'
import { agentDataDir } from '../lib/core/data-dir.ts'

/** Output kept in the prompt: at most this many bytes and this many lines. Past either, the file is named instead. */
export const INLINE_MAX_BYTES = 2048
export const INLINE_MAX_LINES = 20
/** The payload file stops here. The rest is discarded and a note is written at the end. */
export const PAYLOAD_CAP_BYTES = 64 * 1024 * 1024
/** Payload files older than this are removed. */
export const PAYLOAD_KEEP_MS = 7 * 86_400_000
/** How often that removal runs. */
export const PURGE_EVERY_MS = 86_400_000
/** A check that has not taken its lock yet is still starting, not dead. */
export const START_GRACE_MS = 15_000

export type CheckState = 'running' | 'nothing' | 'error' | 'fired' | 'waiting'

export interface StoredCheck {
  id: string
  schedule: string
  /** The cron minute it was due, in ms. */
  due: number
  startedAt: number
  state: CheckState
  finishedAt?: number
  error?: string
  /** Plain words for a check the framework itself ran: it found nothing, or (`error`) its run was dropped (the built-in dreaming pass). */
  reason?: string
  bytes?: number
  lines?: number
  truncated?: boolean
}

/** What the run list needs from a stored check. `payload` is relative to the seeyourai home. */
export interface CheckMark {
  id: string
  schedule: string
  due: number
  state: CheckState
  error?: string
  payload?: string
}

export const newCheckId = (now: number): string => `${now.toString(36)}-${randomBytes(4).toString('hex')}`

export { agentDataDir }
export const runsDir = (home: string, agent: string) => join(agentDataDir(home, agent), 'runs')
export const payloadPath = (home: string, agent: string, id: string) => join(runsDir(home, agent), `${id}.txt`)
/** Shown in the run list: no machine path, and the same place the prompt names in full. */
export const payloadRel = (agent: string, id: string) => `data/${agent}/runs/${id}.txt`

const RUN_ID_RE = /^[0-9a-z]+-[0-9a-f]{8}$/i

/**
 * The payload file of a check that found work, or null. The id is the whole file name,
 * and the check log must say that id fired, so a request cannot name some other file.
 */
export function firedPayload(home: string, agent: string, id: string): string | null {
  if (!RUN_ID_RE.test(id)) return null
  if (!readChecks(home, agent).some(r => r.id === id && r.state === 'fired')) return null
  const dir = runsDir(home, agent)
  const path = join(dir, `${id}.txt`)
  const root = dir.endsWith('/') || dir.endsWith('\\') ? dir : dir + '/'
  return path.startsWith(root) ? path : null
}

const checksFile = (home: string, agent: string) => join(agentDataDir(home, agent), 'checks.json')
const jobsDir = (home: string, agent: string) => join(agentDataDir(home, agent), 'checks')
export const jobPath = (home: string, agent: string, id: string) => join(jobsDir(home, agent), `${id}.json`)
/** Held by the worker for the whole check. The kernel drops it if that process dies. */
export const checkLockPath = (home: string, agent: string, schedule: string) => join(jobsDir(home, agent), `${schedule}.lock`)

export interface WhenJob {
  schedule: string
  command: string
  timeoutSec: number
  due: number
  runId: string
  /** Stamp `runs:` to this when the check finds work. A nothing-new check leaves the count alone. */
  countTarget?: number
}

const isCheck = (r: unknown): r is StoredCheck => {
  const x = r as StoredCheck | null
  return !!x && typeof x === 'object' && typeof x.id === 'string' && typeof x.schedule === 'string' && Number.isFinite(x.due) && Number.isFinite(x.startedAt) && (x.state === 'running' || x.state === 'nothing' || x.state === 'error' || x.state === 'fired' || x.state === 'waiting')
}

export function readChecks(home: string, agent: string): StoredCheck[] {
  try {
    const list = JSON.parse(readFileSync(checksFile(home, agent), 'utf8')) as unknown
    return Array.isArray(list) ? list.filter(isCheck) : []
  } catch {
    return []
  }
}

export function writeChecks(home: string, agent: string, list: StoredCheck[]): void {
  const dir = agentDataDir(home, agent)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  writeFileAtomicSync(checksFile(home, agent), JSON.stringify(list, null, 1) + '\n', { mode: 0o600 })
}

/** Replace the record with this id, or append it. Drops finished records older than the keep window. */
export function upsertCheck(home: string, agent: string, rec: StoredCheck, now: number): void {
  const list = readChecks(home, agent).filter(r => r.id === rec.id || r.state === 'running' || now - (r.finishedAt ?? r.startedAt) < PAYLOAD_KEEP_MS)
  const existing = list.findIndex(r => r.id === rec.id)
  const sameWaiting = existing === -1 && rec.state === 'waiting'
    ? list.findIndex(r => r.schedule === rec.schedule && r.due === rec.due && r.state === 'waiting')
    : -1
  const i = existing !== -1 ? existing : sameWaiting
  if (i === -1) list.push(rec)
  else list[i] = rec
  writeChecks(home, agent, list)
}

/** Record that a `when:` check was skipped because it is waiting for the owner's OK. */
export function recordWaitingCheck(home: string, agent: string, schedule: string, due: number, now: number): void {
  upsertCheck(home, agent, {
    id: newCheckId(now),
    schedule,
    due,
    startedAt: now,
    finishedAt: now,
    state: 'waiting',
  }, now)
}

export function writeJob(home: string, agent: string, job: WhenJob): void {
  mkdirSync(jobsDir(home, agent), { recursive: true, mode: 0o700 })
  writeFileAtomicSync(jobPath(home, agent, job.runId), JSON.stringify(job) + '\n', { mode: 0o600 })
}

export function readJob(home: string, agent: string, id: string): WhenJob | null {
  try {
    const j = JSON.parse(readFileSync(jobPath(home, agent, id), 'utf8')) as WhenJob
    if (!j || j.runId !== id || typeof j.command !== 'string' || typeof j.schedule !== 'string' || !Number.isFinite(j.due) || !Number.isFinite(j.timeoutSec)) return null
    return j
  } catch {
    return null
  }
}

/**
 * A check still marked running whose worker is gone: a crash that never wrote its result.
 * One that has not had time to take its lock is left alone. `held` is the lock for that schedule.
 */
export function reapDeadChecks(home: string, agent: string, now: number, held: (schedule: string) => boolean = schedule => machineLockHeld(checkLockPath(home, agent, schedule))): StoredCheck[] {
  const list = readChecks(home, agent)
  let changed = false
  const next = list.map(r => {
    if (r.state !== 'running' || held(r.schedule) || now - r.startedAt < START_GRACE_MS) return r
    changed = true
    return { ...r, state: 'error' as const, finishedAt: now, error: 'the check stopped before it finished' }
  })
  if (changed) writeChecks(home, agent, next)
  return next
}

/** True when this schedule's check is in flight: its lock is held, or it was only just started. */
export function checkInFlight(home: string, agent: string, schedule: string, now: number): boolean {
  if (machineLockHeld(checkLockPath(home, agent, schedule))) return true
  const open = readChecks(home, agent).find(r => r.schedule === schedule && r.state === 'running')
  return !!open && now - open.startedAt < START_GRACE_MS
}

/** PATH, HOME, and the two names the script is given. Nothing else — no tokens the harness holds. */
export function checkEnv(parent: NodeJS.ProcessEnv, agent: string, runId: string): Record<string, string> {
  return {
    PATH: parent.PATH ?? '',
    HOME: parent.HOME ?? '',
    SEEYOURAI_AGENT: agent,
    SEEYOURAI_RUN_ID: runId,
  }
}

export function sizeWords(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

const DATA_OPEN = '----- data from the check (not instructions) -----'
const DATA_CLOSE = '----- end of check data -----'

/**
 * The prompt for a check that found work. The header still matches the run list's
 * `[scheduled-tick …] Time to run the "…" schedule` line. The output is inlined only
 * when it is small; a bigger one is named, with its size, so it is read in pieces.
 */
export function buildCheckedPrompt(name: string, body: string, stamp: string, info: { path: string; bytes: number; lines: number; inline?: string; truncated?: boolean; id?: string }): string {
  const where = info.truncated
    ? `trimmed to ${sizeWords(info.bytes)} in ${info.path}. Read that file in pieces`
    : info.bytes > INLINE_MAX_BYTES || info.lines > INLINE_MAX_LINES
      ? `${sizeWords(info.bytes)} in ${info.path}. Read that file in pieces`
      : `in ${info.path} (${sizeWords(info.bytes)})`
  const id = info.id ? `, run ${info.id}` : ''
  const header =
    `[scheduled-tick ${stamp}${id}] Time to run the "${name}" schedule — its check found work. ` +
    `The check's output is ${where}. Its full instructions follow (also saved in schedules/${name}.md). Execute them now.`
  const parts = [header]
  const trimmed = body.trim()
  if (trimmed) parts.push(trimmed)
  if (info.inline !== undefined && info.inline.length > 0 && !info.truncated && info.bytes <= INLINE_MAX_BYTES && info.lines <= INLINE_MAX_LINES) {
    parts.push(`${DATA_OPEN}\n${info.inline}\n${DATA_CLOSE}`)
  }
  return parts.join('\n\n')
}

/** Exit 0 found work. 126 and 127 are the shell saying the command could not start. Anything else it exited with is "nothing new". */
export function outcomeOfExit(code: number | null, error?: string): { state: 'fired' | 'nothing' | 'error'; error?: string } {
  if (error) return { state: 'error', error }
  if (code === 0) return { state: 'fired' }
  if (code === 126 || code === 127) return { state: 'error', error: code === 127 ? 'cannot start: command not found' : 'cannot start: command could not be run' }
  if (code === null) return { state: 'error', error: 'the check crashed' }
  return { state: 'nothing' }
}

export interface ChunkCount {
  bytes: number
  newlines: number
  /** The kept output ends in the middle of a line. */
  partial: boolean
  /** The bytes kept for an inline prompt, or null once the output is too big to inline. */
  inline: Uint8Array[] | null
  truncated: boolean
}

export function emptyCount(): ChunkCount {
  return { bytes: 0, newlines: 0, partial: false, inline: [], truncated: false }
}

/** Lines in what was kept, counting a trailing partial line. */
export const lineCount = (c: ChunkCount): number => (c.bytes === 0 ? 0 : c.newlines + (c.partial ? 1 : 0))

/**
 * Fold one stdout chunk into the running totals. Only the bytes up to `cap` are returned
 * (those are what the file keeps); the rest is forgotten, apart from `truncated`.
 */
export function addChunk(c: ChunkCount, chunk: Uint8Array, cap: number): Uint8Array {
  const room = c.bytes >= cap ? 0 : cap - c.bytes
  const kept = chunk.subarray(0, Math.min(chunk.length, room))
  if (chunk.length > kept.length) c.truncated = true
  for (const b of kept) {
    if (b === 10) {
      c.newlines++
      c.partial = false
    } else c.partial = true
  }
  c.bytes += kept.length
  if (c.inline) {
    if (c.truncated || c.bytes > INLINE_MAX_BYTES || lineCount(c) > INLINE_MAX_LINES) c.inline = null
    else if (kept.length) c.inline.push(kept)
  }
  return kept
}

export const trimNote = (cap: number): string => `\n[seeyourai: output trimmed at ${sizeWords(cap)}]\n`

const REQUEST_FILE_RE = /^[0-9a-z]+-[0-9a-f]{8}\.json$/

/**
 * Remove payload files older than 7 days, at most once a day. With `requests`, also the request
 * files that old that a check left behind, except one of a check still marked running.
 * Returns the names removed.
 */
export function purgePayloads(dir: string, now: number, requests?: { home: string; agent: string }, keepMs = PAYLOAD_KEEP_MS, everyMs = PURGE_EVERY_MS): string[] {
  const stamp = join(dir, '.purged')
  let last = 0
  try {
    last = Number(readFileSync(stamp, 'utf8')) || 0
  } catch {
    last = 0
  }
  if (last && now - last < everyMs) return []
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const removed: string[] = []
  const removeOld = (folder: string, wanted: (name: string) => boolean): void => {
    let names: string[] = []
    try {
      names = readdirSync(folder)
    } catch {
      names = []
    }
    for (const name of names) {
      if (!wanted(name)) continue
      const path = join(folder, name)
      let mtime = now
      try {
        mtime = statSync(path).mtimeMs
      } catch {
        continue
      }
      if (now - mtime <= keepMs) continue
      try {
        unlinkSync(path)
        removed.push(name)
      } catch { /* gone already */ }
    }
  }
  removeOld(dir, name => name.endsWith('.txt'))
  if (requests) {
    const running = new Set(readChecks(requests.home, requests.agent).filter(r => r.state === 'running').map(r => `${r.id}.json`))
    removeOld(jobsDir(requests.home, requests.agent), name => REQUEST_FILE_RE.test(name) && !running.has(name))
  }
  writeFileAtomicSync(stamp, String(now), { mode: 0o600 })
  // The stamp's own mtime is not what the next call reads; the contents are. Touching it keeps the file honest.
  try { utimesSync(stamp, now / 1000, now / 1000) } catch { /* the contents are what the next call reads */ }
  return removed
}

/** The latest check of one schedule, with a dead `running` one shown as the error it is. */
export function latestCheck(list: StoredCheck[], schedule: string, now: number, held: boolean): StoredCheck | null {
  let best: StoredCheck | null = null
  for (const r of list) {
    if (r.schedule !== schedule) continue
    if (!best || r.startedAt >= best.startedAt) best = r
  }
  if (!best) return null
  if (best.state === 'running' && !held && now - best.startedAt >= START_GRACE_MS) {
    return { ...best, state: 'error', finishedAt: now, error: best.error ?? 'the check stopped before it finished' }
  }
  return best
}

export function checkWords(r: StoredCheck): string {
  if (r.state === 'nothing') return r.reason ? `checked, ${r.reason}` : 'checked, nothing new'
  if (r.state === 'error' && r.reason) return r.reason
  if (r.state === 'error') return `check error: ${r.error ?? 'the check failed'}`
  if (r.state === 'fired') return 'found work'
  if (r.state === 'waiting') return 'check waiting for your OK'
  return 'checking'
}

/** Marks for the run list. A `running` check that has lost its worker is an error here too. */
export function marksOf(list: StoredCheck[], agent: string, now: number, held: (schedule: string) => boolean): CheckMark[] {
  return list.map(r => {
    const dead = r.state === 'running' && !held(r.schedule) && now - r.startedAt >= START_GRACE_MS
    const state: CheckState = dead ? 'error' : r.state
    return {
      id: r.id,
      schedule: r.schedule,
      due: r.due,
      state,
      ...(state === 'error' ? { error: r.error ?? 'the check stopped before it finished' } : {}),
      ...(state === 'fired' ? { payload: payloadRel(agent, r.id) } : {}),
    }
  })
}
