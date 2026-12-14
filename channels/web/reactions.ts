// Reactions, as the web channel sees them (the bot's side of the chat).
//
// Two jobs:
//   - INBOUND: a human tapping 👍 on a message appends a reaction line to the
//     thread (the dashboard's …/react route). The bot is told about it as a
//     short note, so a thumbs-up reads as the acknowledgment it is — not as a
//     message that wants an answer.
//   - OUTBOUND: the `react` tool appends the bot's own reaction line.
//
// Self-contained (no import from ../../src) like the rest of this channel. The
// line shape and the emoji rule mirror src/lib/channels/chat-reactions.ts — that file
// explains why a reaction line has no `direction` and no `id` — keep them in
// sync (tests/chat-reactions.test.ts checks the two emoji rules agree).

export const REACTION_KIND = 'reaction'

const MAX_EMOJI_CHARS = 16
const MESSAGE_ID_RE = /^[A-Za-z0-9_-]{1,64}$/
const EMOJI_RE = /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator}|\p{Emoji_Modifier}|[‍️⃣#*0-9])+$/u
const HAS_PICTO_RE = /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u // a keycap (1️⃣) has no pictograph

export function isReactionEmoji(e: unknown): e is string {
  return typeof e === 'string' && e.length > 0 && e.length <= MAX_EMOJI_CHARS && EMOJI_RE.test(e) && HAS_PICTO_RE.test(e)
}
export function isMessageId(id: unknown): id is string {
  return typeof id === 'string' && MESSAGE_ID_RE.test(id)
}

interface Reaction {
  kind: typeof REACTION_KIND
  target: string
  emoji: string
  by: 'human' | 'bot'
  ts: string
  remove?: boolean
  from_host?: unknown
  device?: unknown
  via?: unknown
  auth?: unknown
  device_id?: unknown
  person_id?: unknown
  person?: unknown
  role?: unknown
  trust?: unknown
  agents?: unknown
}
interface Message {
  direction: 'in' | 'out'
  text: string
  id: string
}

export function isReaction(rec: unknown): rec is Reaction {
  if (!rec || typeof rec !== 'object') return false
  const r = rec as Record<string, unknown>
  return r.kind === REACTION_KIND && isMessageId(r.target) && isReactionEmoji(r.emoji) && (r.by === 'human' || r.by === 'bot')
}
function isMessage(rec: unknown): rec is Message {
  if (!rec || typeof rec !== 'object') return false
  const r = rec as Record<string, unknown>
  return (r.kind === undefined || r.kind === 'message') && (r.direction === 'in' || r.direction === 'out') && typeof r.id === 'string'
}

/** The bot's reaction line for the thread file (the `react` tool). */
export function botReactionLine(target: string, emoji: string, remove = false, ts = new Date().toISOString()) {
  const rec: Record<string, unknown> = { kind: REACTION_KIND, target, emoji, by: 'bot', ts, text: '' }
  if (remove) rec.remove = true
  return rec
}

/** Is `id` a message (not a reaction) in these parsed lines? */
export function hasMessage(records: readonly unknown[], id: string): boolean {
  return records.some(r => isMessage(r) && r.id === id)
}

export const QUOTE_CHARS = 60

/** The first ~60 characters of a message, on one line, attachments named not pathed. */
export function quoteOf(text: string, max = QUOTE_CHARS): string {
  const t = String(text ?? '')
    .replace(/\[attached (image|file): [^\]\n]*\]/g, (_m, k: string) => `[${k}]`)
    .replace(/\s+/g, ' ')
    .replace(/"/g, "'")
    .trim()
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t
}

/**
 * The other host a line came through (the dashboard marks it), or null: typed on
 * this machine's own pages. Nobody here checked who was at the other end.
 */
export const fromHost = (rec: unknown): string | null => {
  const h = (rec as { from_host?: unknown } | null)?.from_host
  return typeof h === 'string' && /^[A-Za-z0-9._-]{1,253}$/.test(h) ? h : null
}
export const hostNote = (host: string | null): string =>
  host ? `[sent through host "${host}", whose own sign-in decides who can; not checked here]\n` : ''

/** The note the bot gets for one human reaction. */
export function reactionNote(emoji: string, target: { direction: 'in' | 'out'; text: string }): string {
  const whose = target.direction === 'out' ? 'your message' : 'their own message'
  return `[reaction ${emoji} on ${whose} "${quoteOf(target.text)}"] — acknowledgment; no reply needed unless it answers a question you asked`
}

export interface ReactionDelivery {
  /** Index of the line that put the reaction on (for ordering with messages). */
  index: number
  target: string
  emoji: string
  text: string
  ts: string
  /** The line's server-stamped sender fields, raw (the server cleans them). */
  sender: { device?: unknown; via?: unknown; auth?: unknown; device_id?: unknown; person_id?: unknown; person?: unknown; role?: unknown; trust?: unknown; agents?: unknown }
}

/**
 * The notes to deliver for the human reactions in records[from..]: one per
 * (message, emoji) that went from OFF before `from` to ON at the end. So a tap
 * and an un-tap landing in the same batch tell the bot nothing, a removal is
 * never announced, and a reaction on a message we cannot find is dropped.
 */
export function reactionDeliveries(records: readonly unknown[], from: number): ReactionDelivery[] {
  const msgs = new Map<string, Message>()
  for (const r of records) if (isMessage(r)) msgs.set(r.id, r)
  const key = (r: Reaction) => `${r.target}\u0000${r.emoji}`
  const before = new Map<string, boolean>()
  const after = new Map<string, { on: boolean; index: number; r: Reaction }>()
  records.forEach((r, i) => {
    if (!isReaction(r) || r.by !== 'human') return
    if (i < from) before.set(key(r), !r.remove)
    else after.set(key(r), { on: !r.remove, index: i, r })
  })
  const out: ReactionDelivery[] = []
  for (const [k, a] of after) {
    if (!a.on || before.get(k) === true) continue
    const m = msgs.get(a.r.target)
    if (!m) continue
    out.push({ index: a.index, target: a.r.target, emoji: a.r.emoji, text: hostNote(fromHost(a.r)) + reactionNote(a.r.emoji, m), ts: String(a.r.ts ?? ''), sender: { device: a.r.device, via: a.r.via, auth: a.r.auth, device_id: a.r.device_id, person_id: a.r.person_id, person: a.r.person, role: a.r.role, trust: a.r.trust, agents: a.r.agents } })
  }
  return out.sort((x, y) => x.index - y.index)
}
