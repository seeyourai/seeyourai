// The runs of a bot whose schedules are followed (SCHEDULE_DELIVERY=tracked or channel):
// what is stored about each one, and what Claude Code's transcript proves about it. The
// steps are in commands/schedule-channel.ts.

import { closeSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { assistantTurnFromRecord } from '../claude/auth-health.ts'
import { writeFileAtomicSync } from '../core/atomic-write.ts'

/** How a bot's due schedules reach it (SCHEDULE_DELIVERY). */
export type Delivery = 'type' | 'tracked' | 'channel'
/** What the owner wrote: `type`, `tracked` or `channel`; null when unset or unknown. */
const chosenDelivery = (raw: Readonly<Record<string, string | undefined>>): Delivery | null => {
  const v = (raw.SCHEDULE_DELIVERY ?? '').trim().toLowerCase()
  return v === 'type' || v === 'tracked' || v === 'channel' ? v : null
}

/**
 * How due schedules reach the agent. The owner's SCHEDULE_DELIVERY wins, `type` included. Unset: an agent with a
 * heartbeat (HEARTBEAT is anything but `off`; blank is `auto`) gets `tracked`, so a tick waits until it is idle and
 * is followed; an agent without one is typed at once, as before.
 */
export const deliveryOf = (raw: Readonly<Record<string, string | undefined>>): Delivery => {
  const chosen = chosenDelivery(raw)
  if (chosen) return chosen
  return (raw.HEARTBEAT ?? '').trim().toLowerCase() === 'off' ? 'type' : 'tracked'
}

/**
 *   queued      waits until the bot is idle
 *   delivered   handed to the channel, or typed; not seen in the session
 *   in-session  the transcript shows that the session has it
 *   processed   … and that the turn after it finished without an error
 *   typed       typed into the pane, where no transcript can be read: nothing is proven
 *   missed      never handed over: the bot was not idle in time, or the file is gone
 *   lost        handed over, and never seen
 *   failed      read, but the turn ended early
 *   unknown     the transcript does not say, or not in a way we know
 */
export type RunState = 'queued' | 'delivered' | 'in-session' | 'processed' | 'typed' | 'missed' | 'lost' | 'failed' | 'unknown'

export interface ScheduleRun {
  /** Also inside the message, so it can be found in the transcript. */
  id: string
  schedule: string
  queuedAt: number
  state: RunState
  way?: 'channel' | 'type'
  /** Why it is typed. */
  why?: string
  attempts: number
  /** Of the first copy, and of the last one. */
  deliveredAt?: number
  lastSentAt?: number
  /** Sizes of the transcripts in use when it was handed over, by file name. */
  offsets?: Record<string, number>
  inSessionAt?: number
  how?: 'idle' | 'mid-turn'
  processedAt?: number
  ackRequired?: boolean
  ackAt?: number
  ackLine?: string
  ackAlerted?: boolean
  note?: string
  /** The launch of the bot it was handed to. Another one now: that session is gone. */
  session?: string
  /** Due again while it waited, last at. */
  dueAt?: number
  /** Due again while it was still pending: no second copy was queued, this many times. */
  skipped?: number
  /** The operator was told that it waits, last at. */
  told?: number
  /** The text that was typed, or refused, until it is seen in the session. */
  prompt?: string
  /** The due file brought this text (a window wrap-up). A plain due file is the schedule again. */
  prepared?: boolean
  /** The bot was first found stopped after it reached the session. */
  goneAt?: number
  /** Nothing of it was ever seen in a transcript. */
  unseen?: boolean
}

/** What the operator is to be told, until it is sent. */
export interface PendingAlert {
  schedule: string
  id: string
  text: string
}

export interface Store {
  runs: ScheduleRun[]
  alerts: PendingAlert[]
  alertedAt?: number
  /** Sent since, without success. */
  tries?: number
}

export const schedulerRoot = (seeyouraiHome: string) => join(seeyouraiHome, 'scheduler')
export const schedulerDir = (seeyouraiHome: string, bot: string) => join(schedulerRoot(seeyouraiHome), bot)

export const isOpen = (r: ScheduleRun) => r.state === 'queued' || r.state === 'delivered' || r.state === 'in-session'

const isRun = (r: unknown): r is ScheduleRun => {
  const x = r as ScheduleRun | null
  return !!x && typeof x === 'object' && typeof x.id === 'string' && typeof x.schedule === 'string' && Number.isFinite(x.queuedAt) && Number.isFinite(x.attempts) && x.state in WORDS
}

/** Not there = none. Not readable as runs: it throws, and nothing is delivered. */
export function readStore(dir: string): Store {
  const file = join(dir, 'runs.json')
  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { runs: [], alerts: [] }
    throw e
  }
  const s = JSON.parse(text) as Store | null
  if (!Array.isArray(s?.runs) || !s.runs.every(isRun)) throw new Error(`${file} holds no runs`)
  const alerts = Array.isArray(s.alerts) ? s.alerts.filter(a => typeof a?.text === 'string') : []
  return { runs: s.runs, alerts, ...(Number.isFinite(s.alertedAt) ? { alertedAt: s.alertedAt } : {}), ...(Number.isFinite(s.tries) ? { tries: s.tries } : {}) }
}

export const readRuns = (dir: string): ScheduleRun[] => readStore(dir).runs

export function writePrivate(path: string, text: string): void {
  writeFileAtomicSync(path, text, { mode: 0o600 })
}

export function writeStore(dir: string, store: Store): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  writePrivate(join(dir, 'runs.json'), JSON.stringify(store, null, 1) + '\n')
}

// --- what is shown ---------------------------------------------------------------

export interface LastRun {
  id: string
  state: RunState
  /** The state in words. */
  text: string
  way: 'channel' | 'type' | null
  why?: string
  at: string
  processedAt?: string
  ackLine?: string
}

const WORDS: Record<RunState, string> = {
  queued: 'waits for the agent to be idle',
  delivered: 'sent, not seen in the session yet',
  'in-session': 'in the session, not finished',
  processed: 'done: its turn finished',
  typed: 'typed, not proven',
  missed: 'NOT delivered',
  lost: 'LOST: never seen in the session',
  failed: 'FAILED: its turn ended early',
  unknown: 'UNKNOWN',
}

export function describeRun(r: ScheduleRun): LastRun {
  const ack = !r.ackRequired ? '' : r.way === 'type' ? '; typed, so it cannot say it is done' : r.ackAt ? '; said it is done' : r.ackAlerted ? '; has NOT said it is done' : '; has not said it is done yet'
  return {
    id: r.id,
    state: r.state,
    text: WORDS[r.state] + (r.note && r.state !== 'processed' ? ` (${r.note})` : '') + (r.inSessionAt ? ack : ''),
    way: r.way ?? null,
    ...(r.why ? { why: r.why } : {}),
    at: new Date(r.queuedAt).toISOString(),
    ...(r.processedAt ? { processedAt: new Date(r.processedAt).toISOString() } : {}),
    ...(r.ackLine ? { ackLine: r.ackLine } : {}),
  }
}

/** The newest run of each schedule. */
export function lastRuns(dir: string): Map<string, ScheduleRun> {
  const out = new Map<string, ScheduleRun>()
  let runs: ScheduleRun[] = []
  try {
    runs = readRuns(dir)
  } catch {
    // shown as none; the tick says why
  }
  for (const r of runs) {
    const had = out.get(r.schedule)
    if (!had || had.queuedAt <= r.queuedAt) out.set(r.schedule, r)
  }
  return out
}

// --- the transcript --------------------------------------------------------------

export interface Proof {
  /** It is, or was, in Claude Code's own queue: it can still reach the session. */
  enqueued: boolean
  /** It was taken out of that queue, into a turn. */
  absorbed?: boolean
  arrival?: { how: 'idle' | 'mid-turn'; at: number }
  arrivals: number
  end?: { ok: boolean; at: number; reason?: string }
  /** The last thing in its turn is an error or an interruption: over, if the bot is idle. */
  bad?: string
  /** A record that carries this run in a shape we do not know. */
  odd?: string
}

const jsonl = (dir: string) => readdirSync(dir).filter(f => f.endsWith('.jsonl'))

/** Undefined = gone meanwhile. Any other error is thrown: it says nothing about a run. */
function ifThere<T>(fn: () => T): T | undefined {
  try {
    return fn()
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw e
  }
}

/** Where to read on from: the sizes of the transcripts now. Others are new, and read whole. */
export function transcriptOffsets(dir: string): Record<string, number> {
  const out: Record<string, number> = {}
  for (const f of jsonl(dir)) {
    const st = ifThere(() => statSync(join(dir, f)))
    if (st) out[f] = st.size
  }
  return out
}

const textOf = (c: unknown): string => {
  if (typeof c === 'string') return c
  if (!Array.isArray(c)) return ''
  const t = c.find(x => x && typeof x === 'object' && (x as { type?: unknown }).type === 'text')
  return typeof t?.text === 'string' ? t.text : ''
}

/** In the header of a typed run (commands/run-schedule.ts). */
export const runTag = (id: string) => `run ${id}`

/** Does this text start as that run, and which way was it sent? A quote of one does not count. */
function runMessage(text: string, id: string): 'channel' | 'type' | null {
  const t = text.trimStart()
  const tag = /^<channel source="scheduler"[^>]*>/.exec(t)?.[0]
  if (tag) return tag.includes(` id="${id}"`) ? 'channel' : null
  // Claude Code wraps what was pasted.
  const head = /^(?:<pasted_content\b[^>]*>\s*)?\[scheduled-tick [^\]\n]*\]/.exec(t)?.[0]
  return head?.endsWith(` ${runTag(id)}]`) ? 'type' : null
}

function readFrom(path: string, offset: number): string {
  const len = statSync(path).size - offset
  if (len <= 0) return ''
  const buf = Buffer.alloc(len)
  const fd = openSync(path, 'r')
  try {
    return buf.toString('utf8', 0, readSync(fd, buf, 0, len, offset))
  } finally {
    closeSync(fd)
  }
}

type Rec = Record<string, any>
const time = (r: Rec) => Date.parse(r.timestamp) || 0
const hasToolResult = (c: unknown) => Array.isArray(c) && c.some(x => x?.type === 'tool_result')
const isInterruption = (r: Rec) => /^\[Request interrupted/.test(textOf(r.message?.content))
/** A user record that begins a turn: not a tool's result, a summary, or what Claude Code adds itself. */
const beginsTurn = (r: Rec) => r.type === 'user' && !hasToolResult(r.message?.content) && !isInterruption(r) && !r.isCompactSummary && !!(r.origin || r.promptSource)

function parse(line: string): Rec | null {
  try {
    const r = JSON.parse(line)
    return r && typeof r === 'object' && !r.isSidechain ? r : null
  } catch {
    return null // the last line, still being written
  }
}

/** Messages that waited together are put into one turn, a moment apart. */
const TOGETHER_MS = 5000

/**
 * What the transcripts in `dir` say about a run. The format is Claude Code's own and
 * unofficial, so only the known shapes count. `sent` is a channel message or typed text:
 *   idle      a `user` record; of a channel: isMeta, origin.kind channel; typed: human
 *   mid-turn  enqueue, remove (absorbed_mid_turn), and an attachment: queued_command
 *   finished  the first assistant record after it with stop_reason end_turn, if nothing
 *             ended its turn before: an error, an interruption, or the next turn
 */
export function scanRun(dir: string, id: string, offsets: Record<string, number> = {}): Proof {
  const p: Proof = { enqueued: false, arrivals: 0 }
  for (const f of jsonl(dir)) {
    const text = ifThere(() => readFrom(join(dir, f), offsets[f] ?? 0))
    if (!text?.includes(id)) continue
    let here: number | undefined // when it arrived in this file
    let answered = false
    let bad: string | undefined
    for (const line of text.split('\n')) {
      if (!line || (here === undefined && !line.includes(id))) continue
      const r = parse(line)
      if (!r) continue

      if (line.includes(id)) {
        if (r.type === 'queue-operation' && runMessage(textOf(r.content), id)) {
          if (r.operation === 'enqueue') p.enqueued = true
          else if (r.operation === 'remove' && r.reason === 'absorbed_mid_turn') p.enqueued = p.absorbed = true
          else if (r.operation !== 'dequeue') p.odd = `queue-operation ${r.operation} ${r.reason ?? ''}`.trim()
          continue
        }
        const att = r.type === 'attachment' ? r.attachment : undefined
        const user = r.type === 'user' ? runMessage(textOf(r.message?.content), id) : null
        const queued = att ? runMessage(textOf(att.prompt), id) : null
        const way = user ?? queued
        if (way) {
          const origin = (user ? r : att).origin?.kind
          const known =
            origin === (way === 'channel' ? 'channel' : 'human') &&
            (user ? (r.isMeta === true) === (way === 'channel') : att.type === 'queued_command')
          if (!known) p.odd = user ? `a user record from ${origin ?? 'nobody known'}` : `attachment ${att.type}`
          else {
            p.arrivals++
            p.arrival ??= { how: user ? 'idle' : 'mid-turn', at: time(r) }
            here ??= time(r)
          }
          continue
        }
      }
      if (here === undefined || p.end) continue
      if (r.type === 'assistant') {
        const turn = assistantTurnFromRecord(r)
        const stop = r.message?.stop_reason
        if (turn?.error) bad = turn.error
        else if (stop === 'end_turn') p.end = { ok: true, at: time(r) }
        else if (turn) bad = !stop || stop === 'tool_use' || stop === 'pause_turn' ? undefined : `the answer stopped: ${stop}`
        answered = true
      } else if (r.type === 'user' && isInterruption(r)) bad = 'interrupted'
      // Its turn is over, however it looked.
      else if (r.type === 'system' && r.subtype === 'turn_duration' && answered) p.end = { ok: false, at: time(r), reason: bad ?? 'the turn stopped early' }
      else if (beginsTurn(r) && (answered || bad || time(r) - here > TOGETHER_MS)) p.end = { ok: false, at: time(r), reason: bad ?? 'the session went on to something else before the turn finished' }
    }
    if (here !== undefined && bad && !p.end) p.bad = bad
  }
  return p
}

const TAIL = 512 * 1024

/** Does the newest transcript end inside a turn, and when was its last record? Null = it does not say. */
export function lastTurn(dir: string): { open: boolean; at: number } | null {
  let newest: { path: string; m: number; size: number } | undefined
  for (const f of ifThere(() => jsonl(dir)) ?? []) {
    const path = join(dir, f)
    const st = ifThere(() => statSync(path))
    if (st && (!newest || st.mtimeMs > newest.m)) newest = { path, m: st.mtimeMs, size: st.size }
  }
  if (!newest) return null
  const path = newest.path
  const lines = readFrom(path, Math.max(0, newest.size - TAIL)).split('\n')
  for (let i = lines.length - 1; i >= 0; i--) {
    const r = lines[i] ? parse(lines[i]!) : null
    if (!r) continue
    const is = (open: boolean) => ({ open, at: time(r) })
    if (r.type === 'assistant') {
      const stop = r.message?.stop_reason
      return is(!assistantTurnFromRecord(r)?.error && (!stop || stop === 'tool_use' || stop === 'pause_turn'))
    }
    if (r.type === 'system' && r.subtype === 'turn_duration') return is(false)
    if (r.type !== 'user') continue
    if (isInterruption(r)) return is(false)
    if (hasToolResult(r.message?.content) || beginsTurn(r)) return is(true)
  }
  return null
}
