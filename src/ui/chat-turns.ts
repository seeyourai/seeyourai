// One block per turn: each answer of the agent's in a chat carries its state and what it made.
//
// A turn is your message (or a few in a row) and what the agent says back, up to your next message.
// Its block, on the agent's side of the chat, updates in place:
//   Working for 3 min   the agent is on it now, with the latest action under the header
//   Done in 6 min       it answered and is idle: the answer as drawn today, then what it made
//   Stopped after 4 min it ended without an answer (the harness said why), or you pressed Stop
//   Last active 4 min ago   no answer and not working: only what is known, never a false "Done"
// A quick reply (a minute or less, nothing made) stays a plain bubble with no header.
//
// Where each fact comes from, so a reload and a second device draw the same block:
//   start    your message's pickup time (its receipt `started` from the transcript, else `reached`),
//            else the time it was sent. All of these are stored with the thread (chat-receipts.ts).
//   answers  the agent's lines after it in the thread, in order.
//   end      what the agent's computer noted (the receipt's `ended` and `how`, or `open` while the turn
//            runs: chat-receipts.ts, from its transcript), the same on every device. Not noted (an
//            older computer, another tool): the last answer's time, and Done needs the agent idle now too.
//            Noted or not, a question answered over NEXT_ANSWER_GAP_MS before the end is done at its last answer.
//   working  the chat's one live word: the bot list's `working` (useBotWorking), or a clone's own
//            liveness, plus the grace after a send (chat-status.ts showsWorking). No second detector.
//   stopped  the computer noted it stopped (a person pressed Stop or Esc), failed or lost its session;
//            or a harness line in the thread that the turn failed (chat/reply-fallback.ts); or a
//            Stop pressed on this device, for the few seconds before the computer notes it (or for
//            good, on a computer that notes nothing). A Stop the computer does not see stop the turn
//            is dropped once those seconds are over.
//   made     attachments of the turn's answers that map to this agent's attachments folder
//            (chat-markers.ts: anything else stays text, so no private path is ever listed), and
//            pull request links in the answers. Nothing else: no changed files, no paths.
// No model is asked anything.
//
// Pure (no DOM, no clock of its own: the time is passed in), so the tests compile it.

import { splitMarkers, type TurnEnd } from '../chat/view.ts'
import { HARNESS_PREFIX } from '../lib/core/harness-line.ts'

/** The least of a line this module reads. */
export interface TurnLine {
  id: string
  direction: 'in' | 'out'
  text: string
  ts: string
  receipt?: { reached?: string; started?: string; via?: string; ended?: string; how?: TurnEnd; open?: true }
  /** A clone's side message, between it and its original: not part of a turn. */
  side?: unknown
  /** A clone's "started" announcement: not part of a turn. */
  cloneSystem?: unknown
}

/** A later message of yours with no answer in between joins the turn when it comes within this of the one before. */
export const ASK_JOIN_MS = 30 * 60_000
/** The agent's first line counts as the turn's answer when it comes within this of the turn's start. */
export const FIRST_ANSWER_MAX_MS = 4 * 3_600_000
/** A further line of the agent's is part of the same turn when it comes within this of its line before. */
export const NEXT_ANSWER_GAP_MS = 30 * 60_000
/** A turn longer than this gets a header even when it made nothing (a reply in about a minute stays a plain bubble). */
export const QUICK_MS = 60_000

/** How long after a Stop press the agent's live word may still say it works. */
export const STOP_LAG_MS = 15_000
/** A turn the computer notes as running, with the live word idle, still reads Working this long after its last sign of life. */
export const OPEN_GRACE_MS = 60_000

/** A turn of the thread, as the lines say. */
export interface Turn {
  /** Its first message's id: the turn's name. */
  key: string
  /** Your messages in it. */
  asks: string[]
  /** The agent's lines in it (answers and harness notes). */
  answers: string[]
  /** Of those, the real answers (not a harness note). */
  replies: number
  /** When the agent picked it up (or, not known, when it was sent), ms. */
  start: number
  /** When it was sent, ms. */
  sent: number
  /** When it reached the agent's session and when the agent picked it up, ms (absent: not known). */
  reached?: number
  pickedUp?: number
  /** The last line of the agent's in it, ms. */
  lastAnswer?: number
  /** The harness said the turn failed: why, in plain words, and when. */
  failure?: { reason: string; at: number; id: string }
  /**
   * What the agent's computer noted about the turn, from its newest message that has a note: it
   * runs (`open`), or it ended at `ended`, `how`. Absent: not noted (fall back to the lines and the live word).
   */
  server?: { open: true } | { open?: undefined; ended: number; how: TurnEnd }
}

/** What the computer noted for a turn, from its messages' receipts (see Turn.server). */
function serverOf(asks: readonly { sent: number; receipt?: TurnLine['receipt'] }[]): Turn['server'] {
  for (let i = asks.length - 1; i >= 0; i--) {
    const r = asks[i]!.receipt
    if (r?.open) return { open: true }
    const ended = r?.ended ? ms(r.ended) : null
    if (ended !== null && r?.how) {
      // An end from before a later message of yours in the turn says nothing about that one: not known.
      if (i < asks.length - 1 && ended < asks[asks.length - 1]!.sent) return undefined
      return { ended, how: r.how }
    }
  }
  return undefined
}

const ms = (iso: string | undefined): number | null => {
  if (!iso) return null
  const t = Date.parse(iso)
  return Number.isFinite(t) ? t : null
}

// What chat/reply-fallback.ts writes in a thread when a turn ended without an answer (a test keeps them the same).
const HARNESS = HARNESS_PREFIX
const FAILURES: readonly { text: string; reason: string }[] = [
  { text: HARNESS + 'The model failed on this. Please send it again.', reason: 'The model failed on this message. Please send it again.' },
  { text: HARNESS + 'No answer came back for this. Please send it again.', reason: 'No answer came back for this message. Please send it again.' },
  { text: HARNESS + "I couldn't match an answer to this. Please send it again.", reason: 'Its answer could not be matched to this message. Please send it again.' },
]

/** Why a harness line says a turn ended without an answer, or null for any other line. */
export function failureOf(text: string): string | null {
  const t = text.trim()
  return FAILURES.find(f => f.text === t)?.reason ?? null
}

/** A line the harness wrote, not the agent. */
export const isHarnessLine = (text: string): boolean => text.trimStart().startsWith(HARNESS)

const partOfTurns = (l: TurnLine): boolean => !l.side && !l.cloneSystem

/**
 * The thread's turns, oldest first, and which turn each line is in. A line in no turn (the agent
 * speaking first: a schedule, a heartbeat, a line long after the turn before) is in none, and is
 * drawn as it is today.
 */
export function turnsOf(lines: readonly TurnLine[]): { turns: Turn[]; of: Map<string, Turn>; trailing: boolean } {
  const turns: Turn[] = []
  const of = new Map<string, Turn>()
  let cur: Turn | null = null
  // The agent spoke after the newest turn, outside it: that turn is over, whatever the agent does now.
  let trailing = false
  let lastAsk = 0
  const asksOf = new Map<Turn, { sent: number; receipt?: TurnLine['receipt'] }[]>()
  const ask = (t: Turn, l: TurnLine, at: number) => { const a = asksOf.get(t) ?? []; a.push({ sent: at, ...(l.receipt ? { receipt: l.receipt } : {}) }); asksOf.set(t, a) }
  for (const l of lines) {
    if (!partOfTurns(l)) continue
    const at = ms(l.ts)
    if (l.direction === 'in') {
      if (cur && !cur.answers.length && at !== null && at - lastAsk <= ASK_JOIN_MS) {
        cur.asks.push(l.id)
        of.set(l.id, cur)
        ask(cur, l, at)
        lastAsk = at
        continue
      }
      if (at === null) { cur = null; continue }
      const reached = ms(l.receipt?.reached) ?? undefined
      // Picked up by its transcript; a `started` inferred from a reply or a reaction is not a start.
      const pickedUp = l.receipt?.started && !l.receipt.via ? ms(l.receipt.started) ?? undefined : undefined
      const start = Math.max(at, pickedUp ?? reached ?? at)
      cur = { key: l.id, asks: [l.id], answers: [], replies: 0, start, sent: at, ...(reached !== undefined ? { reached } : {}), ...(pickedUp !== undefined ? { pickedUp } : {}) }
      turns.push(cur)
      of.set(l.id, cur)
      ask(cur, l, at)
      lastAsk = at
      trailing = false
      continue
    }
    // The agent's line.
    const fits = cur && at !== null && (cur.lastAnswer === undefined
      ? at - cur.sent <= FIRST_ANSWER_MAX_MS
      : at - cur.lastAnswer <= NEXT_ANSWER_GAP_MS)
    if (!cur || !fits || at === null) { cur = null; trailing = true; continue }
    cur.answers.push(l.id)
    of.set(l.id, cur)
    const why = failureOf(l.text)
    // A harness line that is not a failure (a clone "is waiting" note) is no answer: it never moves the turn's end.
    if (why || !isHarnessLine(l.text)) cur.lastAnswer = at
    if (why) cur.failure = { reason: why, at, id: l.id }
    else if (!isHarnessLine(l.text)) { cur.replies++; delete cur.failure }
  }
  for (const [t, a] of asksOf) {
    const s = serverOf(a)
    if (s) t.server = s
  }
  return { turns, of, trailing }
}

/**
 * May the chat draw turn blocks for this agent (an entry of GET /api/bots)? Only for Claude Code on a
 * host that says when it works: another tool or a model provider (a busy word that means something
 * else), a bot not in the list, or a bot on a computer too old to send `startedVersion` (it came
 * after `working`) keep today's working row.
 */
export function canDrawTurns(b: { harness?: string; provider?: unknown; remote?: unknown; startedVersion?: string } | undefined): boolean {
  return !!b && !b.harness && !b.provider && (!b.remote || typeof b.startedVersion === 'string')
}

// ---- what a turn made --------------------------------------------------------------------------

export type MadeKind = 'image' | 'video' | 'audio' | 'file' | 'pr'

export interface Made {
  kind: MadeKind
  /** What to call it: the file's own name, or "owner/repo #12". */
  name: string
  /** Where it opens: the chat's attachment route, or the pull request's address. */
  url: string
  /** The stored name of an attachment (for its download name). */
  stored?: string
  /** What the sender called the file, when the marker says. */
  label?: string
}

export const KIND_WORD: Record<MadeKind, string> = { image: 'Picture', video: 'Video', audio: 'Audio', file: 'File', pr: 'Pull request' }

const PR_RE = /\bhttps:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/pull\/(\d+)\b/g

/** What the answers in `texts` made: their attachments of this agent's, and the pull requests they link, each once, in order. */
export function madeOf(bot: string, texts: readonly string[]): Made[] {
  const out: Made[] = []
  const seen = new Set<string>()
  const add = (m: Made) => { if (!seen.has(m.url)) { seen.add(m.url); out.push(m) } }
  for (const text of texts) {
    if (isHarnessLine(text)) continue
    for (const p of splitMarkers(bot, text)) {
      if (p.kind === 'text') {
        for (const m of p.text.matchAll(PR_RE)) add({ kind: 'pr', name: `${m[1]}/${m[2]} #${m[3]}`, url: `https://github.com/${m[1]}/${m[2]}/pull/${m[3]}` })
        continue
      }
      add({ kind: p.kind, name: p.label ?? p.name, url: p.url, stored: p.name, ...(p.label ? { label: p.label } : {}) })
    }
  }
  return out
}

/**
 * The rows under "Made in this turn": not what the turn's last answer already shows in full right above them (its
 * pictures and files). A pull request is only a link in the text, so it always gets its row.
 */
export function madeRows(made: readonly Made[], bot: string, lastAnswer: string | undefined): Made[] {
  const above = new Set(lastAnswer === undefined ? [] : madeOf(bot, [lastAnswer]).filter(m => m.kind !== 'pr').map(m => m.url))
  return made.filter(m => !above.has(m.url))
}

/** "2 files", "1 picture, 1 pull request": the short count on the right of the header. '' for nothing. */
export function madeCount(made: readonly Made[]): string {
  const n = (k: (m: Made) => boolean) => made.filter(k).length
  const pics = n(m => m.kind === 'image'), files = n(m => m.kind !== 'image' && m.kind !== 'pr'), prs = n(m => m.kind === 'pr')
  const say = (c: number, one: string, many: string) => (c ? `${c} ${c === 1 ? one : many}` : '')
  return [say(pics, 'picture', 'pictures'), say(files, 'file', 'files'), say(prs, 'pull request', 'pull requests')].filter(Boolean).join(', ')
}

// ---- how a turn is drawn ------------------------------------------------------------------------

export type TurnState = 'working' | 'done' | 'stopped' | 'last-active'

/** What is known live about the chat's agent. */
export interface TurnLive {
  /** On a turn now (the one live word, with the send's grace). Only read for the newest turn. */
  working: boolean
  /** Is the turn the newest one, with nothing of the agent's after it outside it. */
  latest: boolean
  /** You pressed Stop on this turn (this device): when. */
  stoppedAt?: number
  /** The agent is known not to be running (offline): a turn noted as running is not working. */
  down?: boolean
  /** When the turn after it started, if there is one: an end noted after that is the later turn's too. */
  nextStart?: number
  now: number
}

export interface TurnView {
  state: TurnState
  /** "Working for 3 min", "Done in 6 min", "Stopped after 4 min", "Last active 4 min ago". */
  header: string
  /** Said once to a screen reader when the state changes (never the ticking clock). */
  spoken: string
  /** The plain reason a turn stopped. */
  reason?: string
  /** False: a quick reply, drawn as plain bubbles. */
  showHeader: boolean
  made: Made[]
  count: string
}

/** "42 s", "3 min", "1 h 5 min". */
export function duration(d: number): string {
  const s = Math.max(0, Math.floor(d / 1000))
  if (s < 60) return `${s} s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m} min`
  const h = Math.floor(m / 60), r = m % 60
  return r ? `${h} h ${r} min` : `${h} h`
}

/**
 * How a turn is drawn, or null for as today (plain bubbles and the working row). Never claims
 * more than is known: the newest turn is Done only once the agent is idle; with no answer and not
 * working it is "Last active", from the last time the agent was seen on it.
 */
export function turnView(t: Turn, live: TurnLive, made: readonly Made[] = []): TurnView | null {
  const count = madeCount(made)
  const base = { made: [...made], count }
  const s = t.server
  // Answered, and nothing more for it since: your question is done, though the agent went on with other work in the same
  // turn (for hours, at times). Neither that work nor how it ended is about this question.
  if (s && t.replies > 0 && !t.failure && t.lastAnswer !== undefined && (s.open ? live.now : s.ended) - t.lastAnswer > NEXT_ANSWER_GAP_MS) return doneView(t, t.lastAnswer, base)
  if (s && !s.open) return endedView(t, s, live, base)
  // Noted as running: the live word says if it works now; never Done. A Stop on this device counts for its few seconds only.
  if (s?.open) {
    const justStopped = live.stoppedAt !== undefined && live.now - live.stoppedAt < STOP_LAG_MS
    if (justStopped) return stoppedByYou(t, live.stoppedAt!, base)
    const fresh = live.now - (t.lastAnswer ?? t.start) <= FIRST_ANSWER_MAX_MS
    // The live word lags the note by a few seconds either way: just after an answer, the note that the turn ended is still on its way.
    const lastSign = Math.max(t.lastAnswer ?? 0, t.pickedUp ?? 0, t.start)
    const busy = live.working || (!live.down && live.now - lastSign < OPEN_GRACE_MS)
    if (live.latest && busy && fresh) return workingView(t, live, base)
    if (!live.latest) return null
    const seen = Math.max(t.lastAnswer ?? 0, t.pickedUp ?? 0, t.start)
    return { ...base, state: 'last-active', header: `Last active ${duration(live.now - seen)} ago`, spoken: 'Not done yet', showHeader: true }
  }
  // The live word is about the agent, not this turn: it counts for the turn only while an answer could still be part of it
  // (the same limits as turnsOf). An agent busy on a schedule the day after keeps today's row, not a "Working for 20 h" here.
  const open = t.lastAnswer === undefined ? live.now - t.sent <= FIRST_ANSWER_MAX_MS : live.now - t.lastAnswer <= NEXT_ANSWER_GAP_MS
  // Stop was just pressed: the live word lags a few seconds behind it.
  const justStopped = live.stoppedAt !== undefined && live.now - live.stoppedAt < STOP_LAG_MS
  if (live.latest && live.working && open && !justStopped) return workingView(t, live, base)
  if (t.failure) {
    const header = `Stopped after ${duration(t.failure.at - t.start)}`
    return { ...base, state: 'stopped', header, spoken: `Stopped. ${t.failure.reason}`, reason: t.failure.reason, showHeader: true }
  }
  if (live.stoppedAt !== undefined && (t.lastAnswer === undefined || live.stoppedAt >= t.lastAnswer)) return stoppedByYou(t, live.stoppedAt, base)
  if (t.replies > 0 && t.lastAnswer !== undefined) return doneView(t, t.lastAnswer, base)
  if (!live.latest) return null
  // No answer, not working: when the agent was last seen on it, if ever.
  const seen = Math.max(t.lastAnswer ?? 0, t.pickedUp ?? 0)
  if (!seen) return null
  return { ...base, state: 'last-active', header: `Last active ${duration(live.now - seen)} ago`, spoken: 'No answer yet', showHeader: true }
}

type Base = Pick<TurnView, 'made' | 'count'>

function workingView(t: Turn, live: TurnLive, base: Base): TurnView {
  const d = live.now - t.start
  return { ...base, state: 'working', header: d < 1000 ? 'Working…' : `Working for ${duration(d)}`, spoken: 'Working', showHeader: true }
}

function doneView(t: Turn, at: number, base: Base): TurnView {
  const took = at - t.start
  return { ...base, state: 'done', header: `Done in ${duration(took)}`, spoken: 'Done', showHeader: took > QUICK_MS || base.made.length > 0 || !t.replies }
}

function stoppedByYou(t: Turn, at: number, base: Base): TurnView {
  return { ...base, state: 'stopped', header: at - t.start < 1000 ? 'Stopped by you' : `Stopped by you after ${duration(at - t.start)}`, spoken: 'Stopped by you', showHeader: true }
}

/** Why a turn the computer noted as ended without finishing stopped, in plain words. */
export const END_REASON: Record<Exclude<TurnEnd, 'finished' | 'stopped'>, string> = {
  failed: 'It ended on an error before it finished.',
  lost: 'Its session ended before it finished.',
}

/** A turn the computer noted as ended: how it ended is that note, on every device. */
function endedView(t: Turn, s: { ended: number; how: TurnEnd }, live: TurnLive, base: Base): TurnView {
  // An end noted after the next turn began is that turn's end too (one turn of the agent's took both): this one's is its last answer.
  const end = live.nextStart !== undefined && s.ended > live.nextStart && t.lastAnswer !== undefined ? t.lastAnswer : Math.max(s.ended, t.start)
  if (s.how === 'stopped') return stoppedByYou(t, end, base)
  if (s.how === 'finished') {
    if (t.failure && !t.replies) return { ...base, state: 'stopped', header: `Stopped after ${duration(t.failure.at - t.start)}`, spoken: `Stopped. ${t.failure.reason}`, reason: t.failure.reason, showHeader: true }
    // Timed to its answer, as everywhere: an agent often goes on with other work before its turn ends.
    return doneView(t, t.replies > 0 && t.lastAnswer !== undefined ? t.lastAnswer : end, base)
  }
  // Failed or lost: a harness line's reason is the plainer one when there is one.
  const at = Math.max(end, s.how === 'lost' ? t.lastAnswer ?? 0 : 0)
  const reason = t.failure?.reason ?? END_REASON[s.how]
  return { ...base, state: 'stopped', header: `Stopped after ${duration(at - t.start)}`, spoken: `Stopped. ${reason}`, reason, showHeader: true }
}

// ---- Stop, remembered on this device ---------------------------------------------------------------

interface KV { get(key: string): string | null; set(key: string, value: string): void }

export const stoppedKey = (bot: string, thread: string): string => `sya:chat-stopped:${encodeURIComponent(bot)}:${encodeURIComponent(thread)}`
const KEEP = 20

/** The turns you stopped in this thread on this device: turn key → when. */
export function readStopped(kv: KV, bot: string, thread: string): Record<string, number> {
  try {
    const v = JSON.parse(kv.get(stoppedKey(bot, thread)) ?? '{}') as unknown
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {}
    return Object.fromEntries(Object.entries(v).filter(([, t]) => typeof t === 'number' && Number.isFinite(t))) as Record<string, number>
  } catch {
    return {}
  }
}

/** Note that you stopped turn `key` at `at`; only the newest few are kept. */
export function noteStopped(kv: KV, bot: string, thread: string, key: string, at: number): Record<string, number> {
  const all = { ...readStopped(kv, bot, thread), [key]: at }
  const kept = Object.fromEntries(Object.entries(all).sort((a, b) => b[1] - a[1]).slice(0, KEEP))
  try { kv.set(stoppedKey(bot, thread), JSON.stringify(kept)) } catch { /* private window: this page only */ }
  return kept
}
