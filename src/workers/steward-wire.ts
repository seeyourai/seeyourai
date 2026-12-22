// What goes over a worker's connection for its Steward's chat (docs/STEWARD.md#from-your-primary), checked on both ends.
//
//   GET  /api/worker/steward/next?wait=   { primary, trusted, have, ask? }: what the owner did, one at a time, and what the primary holds
//   POST /api/worker/steward/asks/<id>    what came of it (StewardAnswer)
//   POST /api/worker/steward/look         the thread's newest messages and the Steward's state, when they changed
//
// Everything a worker sends is rebuilt here from a fixed set of fields before the primary keeps or shows it.

import { createHash } from 'node:crypto'
import { parseSender } from '../access/view.ts'
import { type ChatReceipt, cleanReceipt, type Decision, isMessageId, parseDecision } from '../chat/view.ts'
import type { StewardAnswer, StewardAsk, StewardLook } from '../host/view.ts'

/** The longest message the owner may send this way. */
export const MAX_TEXT = 20_000
/** Messages in one look or page, and the most text in them all: older ones are left for the next page. */
export const MAX_LINES = 100
const MAX_LINE_TEXT = 64_000
export const MAX_LOOK_CHARS = 1_000_000
export const ASK_ID_RE = /^a-[a-f0-9]{16}$/

/** One message as the primary keeps it. */
export interface StewardLine {
  direction: 'in' | 'out'
  text: string
  ts: string
  id: string
  device?: string
  via?: string
  auth?: string
  replyTo?: string
  receipt?: ChatReceipt
  undelivered?: string
  decision?: Decision
  choice?: number
  edited?: string
}

const ISO_RE = /^(\d{4}-\d\d-\d\d)T\d\d:\d\d:\d\d(\.\d{1,9})?(Z|[+-]\d\d:\d\d)$/
/**
 * A full ISO time (date, time and zone), written one way; anything looser is none. One ahead of `now` is `now`: a wrong clock
 * there must not put a message above everything here, or keep it unread for good.
 */
function iso(v: unknown, now: number): string | undefined {
  const day = typeof v === 'string' ? ISO_RE.exec(v)?.[1] : undefined
  // Date.parse rolls a day that does not exist (Feb 30) into the next month.
  if (!day || !Number.isFinite(Date.parse(day)) || new Date(day).toISOString().slice(0, 10) !== day) return undefined
  const ms = Date.parse(v as string)
  return Number.isFinite(ms) ? new Date(Math.min(ms, now)).toISOString() : undefined
}

/** The times of a receipt, held to the same rule. */
const receiptOf = (v: unknown, now: number): ChatReceipt | undefined => {
  const r = v && typeof v === 'object' ? v as Record<string, unknown> : null
  return r ? cleanReceipt({ ...r, reached: iso(r.reached, now), started: iso(r.started, now), ended: iso(r.ended, now) }) : undefined
}

export function parseLine(v: unknown, now: number = Date.now()): StewardLine | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null
  const m = v as Record<string, unknown>
  const ts = iso(m.ts, now)
  if ((m.direction !== 'in' && m.direction !== 'out') || typeof m.text !== 'string' || !ts || !isMessageId(m.id)) return null
  const s = parseSender({ device: m.device, via: m.via, auth: m.auth })
  const receipt = receiptOf(m.receipt, now)
  const edited = iso(m.edited, now)
  const decision = m.direction === 'out' ? parseDecision(m.decision) : null
  return {
    direction: m.direction, ts, id: m.id,
    text: m.text.length > MAX_LINE_TEXT ? `${m.text.slice(0, MAX_LINE_TEXT)}\n(cut here: the whole message is on that computer)` : m.text,
    ...(m.direction === 'in' ? s : {}),
    ...(isMessageId(m.replyTo) ? { replyTo: m.replyTo } : {}),
    ...(receipt ? { receipt } : {}),
    ...(isMessageId(m.undelivered) ? { undelivered: m.undelivered } : {}),
    ...(decision ? { decision } : {}),
    ...(typeof m.choice === 'number' && Number.isInteger(m.choice) && m.choice >= 0 && m.choice < 10 ? { choice: m.choice } : {}),
    ...(edited ? { edited } : {}),
  }
}

/** The newest messages that fit, oldest first; `cut` when older ones were left out. */
export function parseLines(v: unknown, now: number = Date.now()): { messages: StewardLine[]; cut: boolean } {
  const all = Array.isArray(v) ? v.slice(-MAX_LINES).flatMap(x => parseLine(x, now) ?? []) : []
  let chars = 0
  let from = all.length
  while (from > 0 && chars + all[from - 1]!.text.length <= MAX_LOOK_CHARS) chars += all[--from]!.text.length
  return { messages: all.slice(from), cut: from > 0 || (Array.isArray(v) && v.length > MAX_LINES) }
}

/** A look, rebuilt; null when it is not one. A Steward that lets nobody in says nothing else. `now`: the reader's clock, which no time in it may be ahead of. */
export function parseLook(v: unknown, now: number = Date.now()): (Omit<StewardLook, 'messages'> & { messages: StewardLine[] }) | null {
  const o = v as { state?: Record<string, unknown>; messages?: unknown; more?: unknown } | null
  if (!o || typeof o !== 'object' || !o.state || typeof o.state !== 'object') return null
  if (o.state.allowed !== true) return { state: { allowed: false, made: false, running: false }, messages: [], more: false }
  const { messages, cut } = parseLines(o.messages, now)
  const asking = o.state.asking
  return {
    state: { allowed: true, made: o.state.made === true, running: o.state.running === true, ...(typeof asking === 'number' && Number.isInteger(asking) && asking > 0 ? { asking: Math.min(asking, 99) } : {}) },
    messages, more: o.more === true || cut,
  }
}

/** What the owner did, from the page or from the primary; null (or the reason) when it is not one. */
export function parseAsk(v: unknown): StewardAsk | { error: string } {
  const o = (v ?? {}) as Record<string, unknown>
  if (o.kind === 'send') {
    if (typeof o.text !== 'string' || !o.text.trim()) return { error: 'text required' }
    if (o.text.length > MAX_TEXT) return { error: `that message is ${o.text.length} characters; the most is ${MAX_TEXT}` }
    return { kind: 'send', text: o.text, ...(isMessageId(o.replyTo) ? { replyTo: o.replyTo } : {}) }
  }
  if (o.kind === 'answer') {
    if (!isMessageId(o.card)) return { error: 'card must be the id of a decision card' }
    if (typeof o.choice !== 'number' || !Number.isInteger(o.choice) || o.choice < 0 || o.choice > 9) return { error: 'choice must be the number of a choice' }
    return { kind: 'answer', card: o.card, choice: o.choice }
  }
  if (o.kind === 'page') {
    if (!isMessageId(o.before)) return { error: 'before must be the id of a message' }
    const limit = Number(o.limit)
    return { kind: 'page', before: o.before, limit: Number.isFinite(limit) ? Math.max(1, Math.min(MAX_LINES, Math.floor(limit))) : MAX_LINES }
  }
  return { error: 'unknown request' }
}

export function parseAnswer(v: unknown, now: number = Date.now()): StewardAnswer | null {
  const o = v as Record<string, unknown> | null
  if (!o || typeof o !== 'object') return null
  if (o.ok === true) {
    const page = Array.isArray(o.messages) ? parseLines(o.messages, now) : null
    return { ok: true, ...(isMessageId(o.id) ? { id: o.id } : {}), ...(page ? { messages: page.messages, hasMore: o.hasMore === true || page.cut } : {}) }
  }
  if (o.ok !== false || typeof o.error !== 'string') return null
  const status = Number(o.status)
  return { ok: false, error: o.error.slice(0, 500), status: Number.isInteger(status) && status >= 400 && status < 600 ? status : 502 }
}

/** The primary's name as this computer says it, cleaned like any name from outside. */
export const primaryNameOf = (v: unknown): string => parseSender({ via: v })?.via ?? 'your primary'

/** Names a look, so neither side sends or keeps the same one twice. */
export const lookSig = (l: unknown): string => createHash('sha256').update(JSON.stringify(l)).digest('hex').slice(0, 16)
export const LOOK_SIG_RE = /^[a-f0-9]{16}$/
