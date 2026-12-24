// Did a bot's schedules run? A run that reached the session is read back from Claude Code's own
// transcripts: every run, typed or sent as a channel message, enters the session under a header line
// (schedules/run.ts buildSchedulePrompt):
//
//   typed     a `user` record: `[scheduled-tick 2026-01-07 09:00] Time to run the "brief" schedule…`
//             (Claude Code wraps a paste in <pasted_content …>; a followed run adds `, run <id>`)
//   channel   a `user` record: `<channel source="scheduler" schedule="brief" id="…" …>` around
//             the same header
//   mid-turn  either, as an `attachment` of type queued_command, when it came while a turn ran
//
// After it: the first assistant record is the reply, one that IS an error (structurally, see
// ai-setup/answering.ts) makes the run an error, and end_turn or the turn's turn_duration ends it.
// A cron slot of the window with no header at all is a missed run.
// A `when:` check that found nothing, or failed, pastes no header, so those slots are folded in
// from the check log (schedules/check.ts) instead of being counted as missed.
//
// Reading goes through claude/transcript-cache.ts: the bytes appended since the last call, one
// chunk at a time, and only lines that can matter are parsed.

import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { assistantTurnFromRecord } from '../lib/claude/assistant-turn.ts'
import { everyTimestampBefore, hasAny, nodeTranscriptFs, TranscriptCache, type FileId, type TranscriptFold } from '../lib/claude/transcript-cache.ts'
import { triggerOf } from '../calendar/index.ts'
import type { CheckMark } from './check.ts'
import { tickStamp } from '../lib/core/dates.ts'

/** The most days of history kept and shown. */
export const HISTORY_DAYS = 7
const MIN = 60_000
/** Sent, and no reply for this long: no reply. */
export const NO_REPLY_MS = 30 * MIN
/** Answered, not finished, and quiet for this long: it stopped before it finished. */
export const QUIET_MS = 30 * MIN
/** A slot this recent may still be on its way (a busy bot, a followed run waiting to be idle). */
export const MISSED_GRACE_MS = 15 * MIN
/** Messages that waited together go into one turn, a moment apart. */
const TOGETHER_MS = 5000

// --- the header line ---------------------------------------------------------------

export interface RunMarker {
  schedule: string
  /** The local minute it was due, as written: `2026-01-07 09:00`. */
  stamp: string | null
  /** A followed run's id. */
  id: string | null
  way: 'typed' | 'channel'
}

const TICK = /^\s*(?:<pasted_content\b[^>]*>\s*)?\[scheduled-tick(?: ([^,\]\n]*))?(?:, run ([^\]\n]+))?\][^\n]*?Time to run the "([^"\n]+)" schedule/
const CHANNEL = /^\s*<channel source="scheduler"([^>]*)>/
const attr = (attrs: string, key: string) => new RegExp(`\\s${key}="([^"]*)"`).exec(attrs)?.[1] ?? null

/** Does this message start as a scheduled run? A quote of one, later in a message, does not count. */
export function parseRunMarker(text: string): RunMarker | null {
  const ch = CHANNEL.exec(text)
  if (ch) {
    const inner = TICK.exec(text.slice(ch[0].length))
    const schedule = attr(ch[1]!, 'schedule') || inner?.[3]
    if (!schedule) return null
    return { schedule, stamp: inner?.[1]?.trim() || null, id: attr(ch[1]!, 'id') || null, way: 'channel' }
  }
  const t = TICK.exec(text)
  return t ? { schedule: t[3]!, stamp: t[1]?.trim() || null, id: t[2]?.trim() || null, way: 'typed' } : null
}

/** A stamp back to the local time it names, or null. */
export function stampTime(stamp: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/.exec(stamp)
  return m ? new Date(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!).getTime() : null
}

// --- one transcript's runs -------------------------------------------------------

export interface FileRun extends RunMarker {
  startMs: number
  repliedMs?: number
  endMs?: number
  /** The latest record of its turn. */
  lastMs: number
  error?: string
  errorKind?: string
  /** Its turn is over, however it ended. */
  closed?: boolean
}

// A finished run no longer changes, so it moves out of its object into columns: about 65 bytes
// a run instead of about 290 as an object with its own schedule name and stamp strings. A week
// of an every-minute schedule is 10,080 runs, and the cache holds every bot's.
interface DoneRuns {
  /** Distinct schedule names in this file; `key` points into it. */
  names: string[]
  /** names index × 2, + 1 when it came as a channel message. */
  key: number[]
  start: number[]
  last: number[]
  replied: number[] // NaN: none
  end: number[] // NaN: none
  /** The stamp's local time, NaN when there is none or it does not round-trip (see `rare`). */
  stamp: number[]
  /** The fields most runs do not have, by row. */
  rare: Map<number, { stamp?: string; id?: string; error?: string; errorKind?: string }>
}

interface FileRuns {
  floorMs: number
  done: DoneRuns
  /** Runs whose turn may still be going. */
  open: FileRun[]
}

const emptyDone = (): DoneRuns => ({ names: [], key: [], start: [], last: [], replied: [], end: [], stamp: [], rare: new Map() })

function store(d: DoneRuns, run: FileRun): void {
  let n = d.names.indexOf(run.schedule)
  if (n === -1) n = d.names.push(run.schedule) - 1
  const row = d.key.push(n * 2 + (run.way === 'channel' ? 1 : 0)) - 1
  d.start.push(run.startMs)
  d.last.push(run.lastMs)
  d.replied.push(run.repliedMs ?? NaN)
  d.end.push(run.endMs ?? NaN)
  const ms = run.stamp === null ? null : stampTime(run.stamp)
  const exact = ms !== null && tickStamp(new Date(ms)) === run.stamp
  d.stamp.push(exact ? ms : NaN)
  const rare = {
    ...(run.stamp !== null && !exact ? { stamp: run.stamp } : {}),
    ...(run.id !== null ? { id: run.id } : {}),
    ...(run.error !== undefined ? { error: run.error } : {}),
    ...(run.errorKind !== undefined ? { errorKind: run.errorKind } : {}),
  }
  if (Object.keys(rare).length) d.rare.set(row, rare)
}

function rowOf(d: DoneRuns, i: number): FileRun {
  const rare = d.rare.get(i)
  const k = d.key[i]!
  return {
    schedule: d.names[k >> 1]!,
    stamp: Number.isNaN(d.stamp[i]!) ? rare?.stamp ?? null : tickStamp(new Date(d.stamp[i]!)),
    id: rare?.id ?? null,
    way: k & 1 ? 'channel' : 'typed',
    startMs: d.start[i]!,
    lastMs: d.last[i]!,
    ...(Number.isNaN(d.replied[i]!) ? {} : { repliedMs: d.replied[i]! }),
    ...(Number.isNaN(d.end[i]!) ? {} : { endMs: d.end[i]! }),
    ...(rare?.error !== undefined ? { error: rare.error } : {}),
    ...(rare?.errorKind !== undefined ? { errorKind: rare.errorKind } : {}),
    closed: true,
  }
}

// Keep the rows that started at or after `fromMs`. Rows go in as their turns end, so not in order.
function dropBefore(d: DoneRuns, fromMs: number): void {
  if (d.start.every(t => t >= fromMs)) return
  const out = emptyDone()
  out.names = d.names
  for (let i = 0; i < d.start.length; i++) {
    if (d.start[i]! < fromMs) continue
    const row = out.key.push(d.key[i]!) - 1
    out.start.push(d.start[i]!)
    out.last.push(d.last[i]!)
    out.replied.push(d.replied[i]!)
    out.end.push(d.end[i]!)
    out.stamp.push(d.stamp[i]!)
    const rare = d.rare.get(i)
    if (rare) out.rare.set(row, rare)
  }
  Object.assign(d, out)
}

/** A file's runs, finished and open, in the order they started. */
export function runsOf(f: FileRuns): FileRun[] {
  const out: FileRun[] = []
  for (let i = 0; i < f.done.start.length; i++) out.push(rowOf(f.done, i))
  for (const o of f.open) out.push({ ...o })
  return out.sort((a, b) => a.startMs - b.startMs)
}

interface Window { sinceMs: number; since: string; sinceBytes: Uint8Array }

type Rec = Record<string, any>

const textOf = (c: unknown): string => {
  if (typeof c === 'string') return c
  if (!Array.isArray(c)) return ''
  const t = c.find(x => x && typeof x === 'object' && x.type === 'text')
  return typeof t?.text === 'string' ? t.text : ''
}
const hasToolResult = (c: unknown) => Array.isArray(c) && c.some(x => x?.type === 'tool_result')

function markerOf(r: Rec): RunMarker | null {
  if (r.type === 'user' && !hasToolResult(r.message?.content)) return parseRunMarker(textOf(r.message?.content))
  if (r.type === 'attachment' && r.attachment?.type === 'queued_command') return parseRunMarker(textOf(r.attachment.prompt))
  return null
}

const close = (f: FileRuns, run: FileRun) => {
  f.open = f.open.filter(o => o !== run)
  store(f.done, run)
}

/** One record into the file's runs. Exported for tests. */
export function foldRecord(f: FileRuns, r: Rec): void {
  if (!r || typeof r !== 'object' || r.isSidechain) return
  const at = Date.parse(r.timestamp)
  if (!Number.isFinite(at)) return
  const m = markerOf(r)
  if (m) {
    // A new turn (not one taken into the running turn) ends what came before it.
    if (r.type === 'user') {
      for (const o of [...f.open]) {
        if (o.repliedMs !== undefined) {
          o.endMs ??= o.lastMs
          close(f, o)
        } else if (at - o.startMs > TOGETHER_MS) close(f, o)
      }
    }
    f.open.push({ ...m, startMs: at, lastMs: at })
    return
  }
  if (!f.open.length) return
  if (r.type === 'assistant') {
    const turn = assistantTurnFromRecord(r)
    if (!turn) return
    for (const o of [...f.open]) {
      o.repliedMs ??= at
      o.lastMs = at
      if (turn.filtered || turn.error) {
        o.errorKind = turn.filtered ? 'filtered' : turn.error!
        o.error = turn.filtered ? 'the safety filter stopped the answer' : turn.text.trim() || turn.error!
        close(f, o)
      } else if (r.message?.stop_reason === 'end_turn') {
        o.endMs = at
        close(f, o)
      }
    }
    return
  }
  if (r.type === 'system' && r.subtype === 'turn_duration') {
    for (const o of [...f.open]) if (o.repliedMs !== undefined) { o.endMs ??= at; close(f, o) }
    return
  }
  if (r.type !== 'user' || hasToolResult(r.message?.content) || r.isCompactSummary) return
  if (/^\[Request interrupted/.test(textOf(r.message?.content))) {
    for (const o of [...f.open]) { o.error = 'it was interrupted'; close(f, o) }
    return
  }
  // Something else begins a turn: what was answered is over, what was not never will be.
  if (r.origin || r.promptSource) {
    for (const o of [...f.open]) {
      if (o.repliedMs !== undefined) o.endMs ??= o.lastMs
      else if (at - o.startMs <= TOGETHER_MS) continue
      close(f, o)
    }
  }
}

// Only these lines can matter; everything else is skipped on its raw bytes.
const LINES = ['scheduled-tick', 'source=\\"scheduler', '"assistant"', '"turn_duration"', '"origin"', '"promptSource"', '[Request interrupted'].map(s => Buffer.from(s))

export const historyFold: TranscriptFold<FileRuns, Window> = {
  init: w => ({ floorMs: w.sinceMs, done: emptyDone(), open: [] }),
  stale: (f, w) => w.sinceMs < f.floorMs,
  settle: (f, w) => {
    if (w.sinceMs <= f.floorMs) return
    f.floorMs = w.sinceMs
    dropBefore(f.done, w.sinceMs)
    f.open = f.open.filter(r => r.startMs >= w.sinceMs)
  },
  weight: f => 128 + f.done.start.length * DONE_RUN_BYTES + f.done.rare.size * 160 + f.open.length * 320,
  keep: (bytes, w) => hasAny(bytes, LINES) && !everyTimestampBefore(bytes, w.sinceBytes),
  // The header, the attributes and an error's text are at the start of their strings; a body
  // or a tool's output is never needed whole.
  clipStrings: 4096,
  line: (f, line) => {
    let r: Rec
    try {
      r = JSON.parse(line)
    } catch {
      return
    }
    foldRecord(f, r)
  },
}

/** Fresh state, for tests that fold records by hand. */
export const emptyFileRuns = (sinceMs = 0): FileRuns => ({ floorMs: sinceMs, done: emptyDone(), open: [] })

/** What one finished run costs in the cache (measured: about 65 bytes). */
const DONE_RUN_BYTES = 64
/** Room for a week of runs of every-minute schedules: 10 bots with 3 each is 302,400 runs, 19 MB. */
export const HISTORY_CACHE_BYTES = 32 * 1024 * 1024
const historyCache = new TranscriptCache(historyFold, { maxFiles: 1024, maxWeight: HISTORY_CACHE_BYTES })

/**
 * Every run in the transcripts of one project folder since `now - HISTORY_DAYS`, oldest first. A
 * session that was resumed copies its history into a new file: the same run from two files is one.
 * The window is always the whole history kept, so callers asking for fewer days share one cache.
 */
export async function readRuns(dir: string, now: number, cache = historyCache): Promise<FileRun[]> {
  const sinceMs = now - HISTORY_DAYS * 86_400_000
  const since = new Date(sinceMs).toISOString()
  const win: Window = { sinceMs, since, sinceBytes: Buffer.from(since) }
  let files: string[]
  try {
    files = (await readdir(dir)).filter(f => f.endsWith('.jsonl')).sort()
  } catch {
    return []
  }
  const byKey = new Map<string, FileRun>()
  for (const f of files) {
    const path = join(dir, f)
    let id: FileId
    try {
      id = await nodeTranscriptFs.stat(path)
    } catch {
      cache.drop(path)
      continue
    }
    // Written to last before the window: nothing in it is.
    if (id.mtimeMs < sinceMs) {
      cache.drop(path)
      continue
    }
    const state = await cache.read(path, win, id)
    for (const r of state ? runsOf(state) : []) {
      const key = `${r.schedule}|${r.stamp ?? ''}|${r.id ?? ''}|${r.startMs}`
      const had = byKey.get(key)
      if (!had || progress(r) > progress(had)) byKey.set(key, r)
    }
  }
  return [...byKey.values()].sort((a, b) => a.startMs - b.startMs)
}
const progress = (r: FileRun) => (r.error ? 3 : r.endMs ? 3 : r.repliedMs ? 2 : r.closed ? 1 : 0)

// --- what is shown -----------------------------------------------------------------

/**
 *   ran        answered, and its turn finished
 *   running    sent a moment ago, or answered and still going
 *   no-reply   sent, and never answered
 *   error       the answer was an error (logged out, over a limit), or it stopped before it finished
 *   missed      due, and never reached the session: the bot or its computer was off, or it was lost
 *   checked     a check ran first and found nothing, so the agent was not woken
 *   check-error the check could not start, crashed, or timed out
 */
export type RunOutcome = 'ran' | 'running' | 'no-reply' | 'error' | 'missed' | 'checked' | 'check-error' | 'check-waiting'

export interface RunView {
  outcome: RunOutcome
  /** When it reached the session; for a missed one, or a check, when it was due. */
  at: string
  /** The slot it was due in, when known. */
  due?: string
  durationMs?: number
  /** In plain words. */
  error?: string
  /** Claude Code's own name for the error (`authentication_failed`, `rate_limit`, …). */
  errorKind?: string
  way?: 'typed' | 'channel'
  /** Check output, relative to the seeyourai home. Set when a check found work. */
  payload?: string
  /** The check's run id, for the payload link. */
  payloadId?: string
}

export function outcomeOf(r: FileRun, now: number): RunView {
  const base = { at: new Date(r.startMs).toISOString(), way: r.way, ...(r.stamp && stampTime(r.stamp) !== null ? { due: new Date(stampTime(r.stamp)!).toISOString() } : {}) }
  if (r.error) return { ...base, outcome: 'error', error: r.error, ...(r.errorKind ? { errorKind: r.errorKind } : {}) }
  if (r.endMs !== undefined) return { ...base, outcome: 'ran', durationMs: Math.max(0, r.endMs - r.startMs) }
  if (r.repliedMs !== undefined) {
    return now - r.lastMs < QUIET_MS ? { ...base, outcome: 'running' } : { ...base, outcome: 'error', error: 'it stopped before it finished' }
  }
  if (r.closed || now - r.startMs >= NO_REPLY_MS) return { ...base, outcome: 'no-reply' }
  return { ...base, outcome: 'running' }
}

export interface ScheduleSpec {
  name: string
  cron: string | null
  /** A calendar repeat rule, when the schedule has no cron. Missed slots come from it. */
  repeat?: string | null
  starts?: string | null
  ends?: string | null
  /** When the schedule file appeared: no slot before it is missed. */
  bornMs?: number
}

export interface Tally {
  ran: number
  running: number
  noReply: number
  error: number
  missed: number
  /** Left out when zero, so a tally with none still matches one that never counted them. */
  checked?: number
  checkError?: number
  checkWaiting?: number
}
const tally = (): Tally => ({ ran: 0, running: 0, noReply: 0, error: 0, missed: 0 })
const KEY: Record<RunOutcome, keyof Tally> = {
  ran: 'ran', running: 'running', 'no-reply': 'noReply', error: 'error', missed: 'missed', checked: 'checked', 'check-error': 'checkError', 'check-waiting': 'checkWaiting',
}
const count = (t: Tally, outcome: RunOutcome): void => {
  const k = KEY[outcome]
  t[k] = (t[k] ?? 0) + 1
}
const finish = (t: Tally): Tally => {
  if (!t.checked) delete t.checked
  if (!t.checkError) delete t.checkError
  if (!t.checkWaiting) delete t.checkWaiting
  return t
}

/** The minute a view belongs to, when it has one. */
const slotMs = (v: RunView): number | null => {
  const raw = v.due ?? (v.outcome === 'missed' ? v.at : undefined)
  if (!raw) return null
  const t = Date.parse(raw)
  return Number.isFinite(t) ? t : null
}

/**
 * Fold check results into the transcript views. A check still running only hides the missed
 * slot it is covering. One that found work attaches its file to the run (or the missed slot)
 * and does not add a row. Nothing-new and a check error replace the missed slot.
 */
function applyChecks(views: RunView[], marks: readonly CheckMark[], from: number): void {
  for (const m of marks) {
    if (m.due < from) continue
    const at = new Date(m.due).toISOString()
    const idx = views.findIndex(v => slotMs(v) === m.due)
    if (m.state === 'running') {
      if (idx >= 0 && views[idx]!.outcome === 'missed') views.splice(idx, 1)
      continue
    }
    if (m.state === 'fired') {
      const hit = idx >= 0 ? views[idx] : undefined
      if (hit) {
        if (m.payload) hit.payload = m.payload
        hit.payloadId = m.id
      }
      continue
    }
    const covered = idx >= 0 && views[idx]!.outcome !== 'missed'
    if (idx >= 0 && views[idx]!.outcome === 'missed') views.splice(idx, 1)
    if (covered) continue
    views.push(m.state === 'nothing'
      ? { outcome: 'checked', at, due: at }
      : m.state === 'waiting'
        ? { outcome: 'check-waiting', at, due: at }
        : { outcome: 'check-error', at, due: at, error: m.error ?? 'the check failed' })
  }
}

export interface ScheduleHistory {
  name: string
  /** The newest run or missed slot. */
  last: RunView | null
  /** Over the window. */
  counts: Tally
  /** Over the last 24 hours. */
  lastDay: Tally
  /** Newest first, at most RECENT (or the `keep` asked for). */
  recent: RunView[]
}

export const RECENT = 10

/**
 * Each schedule's runs and missed slots over the last `days` days. A run is matched to the slot
 * its header names; a header without a time, to the slot it came in within MISSED_GRACE_MS of.
 * A run in no slot (run by hand) still counts. Pure: `runs` come from readRuns.
 */
export function scheduleHistory(specs: ScheduleSpec[], runs: FileRun[], now: number, days = HISTORY_DAYS, keep = RECENT, checks: readonly CheckMark[] = []): ScheduleHistory[] {
  const from = now - Math.min(days, HISTORY_DAYS) * 86_400_000
  return specs.map(spec => {
    const mine = runs.filter(r => r.schedule === spec.name && r.startMs >= from)
    const views: RunView[] = mine.map(r => outcomeOf(r, now))
    if (spec.cron || spec.repeat) {
      const start = Math.max(from, spec.bornMs ?? 0)
      const until = now - MISSED_GRACE_MS
      const slots = until <= start
        ? []
        : spec.cron
          ? triggerOf({ cron: spec.cron, starts: spec.starts, ends: spec.ends }).between(new Date(start), new Date(until), HISTORY_DAYS * 1440 + 1)
          : triggerOf({ repeat: spec.repeat, starts: spec.starts, ends: spec.ends }).between(new Date(start), new Date(until), HISTORY_DAYS + 2)
      const stamps = new Set(mine.flatMap(r => (r.stamp ? [r.stamp] : [])))
      const loose = mine.filter(r => !r.stamp).map(r => r.startMs)
      for (const slot of slots) {
        const t = slot.getTime()
        if (stamps.has(tickStamp(slot)) || loose.some(s => s >= t && s - t < MISSED_GRACE_MS)) continue
        views.push({ outcome: 'missed', at: slot.toISOString(), due: slot.toISOString() })
      }
    }
    applyChecks(views, checks.filter(c => c.schedule === spec.name), from)
    views.sort((a, b) => b.at.localeCompare(a.at))
    const counts = tally()
    const lastDay = tally()
    for (const v of views) {
      count(counts, v.outcome)
      if (Date.parse(v.at) >= now - 86_400_000) count(lastDay, v.outcome)
    }
    return { name: spec.name, last: views[0] ?? null, counts: finish(counts), lastDay: finish(lastDay), recent: views.slice(0, keep) }
  })
}

/** Tallies added up. A zero check count is left out. */
export function addTallies(ts: Tally[]): Tally {
  const out = tally()
  for (const t of ts) {
    out.ran += t.ran
    out.running += t.running
    out.noReply += t.noReply
    out.error += t.error
    out.missed += t.missed
    if (t.checked) out.checked = (out.checked ?? 0) + t.checked
    if (t.checkError) out.checkError = (out.checkError ?? 0) + t.checkError
    if (t.checkWaiting) out.checkWaiting = (out.checkWaiting ?? 0) + t.checkWaiting
  }
  return finish(out)
}
