// CHAT REACTIONS on a web-chat message. Pure: the dashboard, the remote proxy and the React
// app all fold a thread with THIS code.
//
// Thread files are append-only JSONL, so a reaction is one more line:
//   { kind: "reaction", target: "<message id>", emoji: "👍", by: "human"|"bot", ts, text: "" }
// and taking it back is another with `remove: true`. On read each is FOLDED into its target as
// `message.reactions`. Last line wins per (target, emoji, by).
//
// A reader that does not know reactions skips such a line: no `direction` (every "in"/"out"
// filter passes over it), no `id` (no blank bubble), and `text: ""` (so .trim() works).
// channels/web/reactions.ts re-implements what it needs: keep REACTION_KIND and the emoji rule
// in sync.

import { isDeleteLine, isEditLine, type DeleteLine, type EditLine } from './chat-edits.ts'

export const REACTION_KIND = 'reaction'

/** The picker, in order. Double-tapping a message gives the first one. */
export const REACTION_PICKER = ['👍', '❤️', '😂', '😮', '🙏', '✅'] as const
export const DEFAULT_REACTION = REACTION_PICKER[0]

export type ReactionBy = 'human' | 'bot'

/** One emoji on one message, aggregated: who has it on right now. */
export interface ReactionSummary {
  emoji: string
  by: ReactionBy[]
}

/** A reaction line as stored in the thread file. */
export interface ReactionLine {
  kind: typeof REACTION_KIND
  target: string
  emoji: string
  by: ReactionBy
  ts: string
  text: ''
  remove?: true
}

/** A message line, as commands/chat.ts ChatMessage (kept structural so this module imports nothing). */
export interface FoldableMessage {
  direction: 'in' | 'out'
  text: string
  ts: string
  id: string
  reactions?: ReactionSummary[]
  edited?: string
}

const MAX_EMOJI_CHARS = 16
const MESSAGE_ID_RE = /^[A-Za-z0-9_-]{1,64}$/
// One emoji "word": pictographs, flags, keycaps, skin tones, ZWJ sequences and
// variation selectors — and nothing else (no letters, no spaces, no markup).
const EMOJI_RE = /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator}|\p{Emoji_Modifier}|[‍️⃣#*0-9])+$/u
const HAS_PICTO_RE = /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u // a keycap (1️⃣) has no pictograph

/** Is this a single, short emoji we are willing to store? */
export function isReactionEmoji(e: unknown): e is string {
  return typeof e === 'string' && e.length > 0 && e.length <= MAX_EMOJI_CHARS && EMOJI_RE.test(e) && HAS_PICTO_RE.test(e)
}

export function isMessageId(id: unknown): id is string {
  return typeof id === 'string' && MESSAGE_ID_RE.test(id)
}

/** Is this parsed thread line a reaction (well-formed enough to fold)? */
export function isReactionLine(rec: unknown): rec is ReactionLine {
  if (!rec || typeof rec !== 'object') return false
  const r = rec as Record<string, unknown>
  return r.kind === REACTION_KIND && isMessageId(r.target) && isReactionEmoji(r.emoji) && (r.by === 'human' || r.by === 'bot')
}

/**
 * Is this parsed thread line a chat MESSAGE? A line with any other `kind` —
 * a reaction, or a kind a later version invents — is not, whatever else it has.
 */
export function isMessageLine(rec: unknown): rec is FoldableMessage {
  if (!rec || typeof rec !== 'object' || Array.isArray(rec)) return false
  const r = rec as Record<string, unknown>
  if (r.kind !== undefined && r.kind !== 'message') return false
  return r.direction === 'in' || r.direction === 'out'
}

/** Build the line to append. `remove` = take the reaction back. */
export function reactionLine(target: string, emoji: string, by: ReactionBy, remove = false, ts = new Date().toISOString()): ReactionLine {
  const rec: ReactionLine = { kind: REACTION_KIND, target, emoji, by, ts, text: '' }
  if (remove) rec.remove = true
  return rec
}

/** Thread lines in file order → the messages with the reactions that are on now. Anything that
 *  is not a message is dropped, and so is a reaction whose target is not in `records`. */
export function foldThread<M extends FoldableMessage = FoldableMessage>(records: readonly unknown[]): M[] {
  const messages: M[] = []
  const reactions: ReactionLine[] = []
  const edits: EditLine[] = []
  const deletes: DeleteLine[] = []
  for (const rec of records) {
    if (isReactionLine(rec)) reactions.push(rec)
    else if (isEditLine(rec)) edits.push(rec)
    else if (isDeleteLine(rec)) deletes.push(rec)
    else if (isMessageLine(rec)) {
      const m = { ...(rec as unknown as M) }
      // A line from a newer writer (or a proxied, already-folded one) may carry
      // its own `reactions`; the lines in this file are the truth here.
      delete m.reactions
      if (typeof m.text !== 'string') m.text = String(m.text ?? '')
      messages.push(m)
    }
  }
  const byId = new Map<string, M>()
  for (const m of messages) if (typeof m.id === 'string') byId.set(m.id, m)
  for (const e of edits) {
    const m = byId.get(e.target)
    if (!m || m.direction !== 'in') continue
    m.text = e.text
    m.edited = typeof e.ts === 'string' && e.ts ? e.ts : '1'
  }
  const deletedIds = new Set<string>()
  for (const d of deletes) {
    const m = byId.get(d.target)
    if (m && m.direction === 'in') deletedIds.add(d.target)
  }
  const kept = deletedIds.size ? messages.filter(m => !deletedIds.has(m.id)) : messages
  if (!reactions.length) return kept
  // target → emoji (first-seen order) → who has it on
  const state = new Map<string, Map<string, Set<ReactionBy>>>()
  for (const r of reactions) {
    if (!byId.has(r.target) || deletedIds.has(r.target)) continue
    let per = state.get(r.target)
    if (!per) state.set(r.target, (per = new Map()))
    let who = per.get(r.emoji)
    if (!who) per.set(r.emoji, (who = new Set()))
    if (r.remove) who.delete(r.by)
    else who.add(r.by)
  }
  for (const [target, per] of state) {
    const summary: ReactionSummary[] = []
    for (const [emoji, who] of per) if (who.size) summary.push({ emoji, by: (['human', 'bot'] as const).filter(b => who.has(b)) })
    if (summary.length) byId.get(target)!.reactions = summary
  }
  return kept
}

/** foldThread for lines that an older peer may hand back raw, or that are folded already. */
export function foldMessages<M extends FoldableMessage = FoldableMessage>(lines: readonly unknown[]): M[] {
  const hasRaw = lines.some(l => isReactionLine(l) || isEditLine(l) || isDeleteLine(l))
  if (hasRaw) return foldThread<M>(lines)
  // Already folded (or no reactions/edits/deletes at all): keep each message's own summary.
  return lines.filter(isMessageLine).map(l => l as unknown as M)
}

/** A double-tap: the second tap lands within this long of the first… */
export const DOUBLE_TAP_MS = 300
/** …and this close to it (a finger lands a little off; a scroll moves further). */
const DOUBLE_TAP_SLOP_PX = 24

/** One tap (or click) on a bubble: when, and where. */
export interface Tap { t: number; x: number; y: number }

/** Is `now` the second tap of a double-tap whose first was `prev`? Pure, for the UI and its tests. */
export function isDoubleTap(prev: Tap | null | undefined, now: Tap, ms = DOUBLE_TAP_MS, slop = DOUBLE_TAP_SLOP_PX): boolean {
  if (!prev) return false
  const dt = now.t - prev.t
  return dt >= 0 && dt <= ms && Math.hypot(now.x - prev.x, now.y - prev.y) <= slop
}

/** Does `by` have `emoji` on this message right now? */
export function hasReaction(m: Pick<FoldableMessage, 'reactions'> | undefined, emoji: string, by: ReactionBy): boolean {
  return !!m?.reactions?.some(r => r.emoji === emoji && r.by.includes(by))
}

/** A stable string for comparing two messages' reactions (the live socket pushes on change). */
export function reactionsSig(m: Pick<FoldableMessage, 'reactions'> | undefined): string {
  const rs = m?.reactions
  if (!rs || !rs.length) return ''
  return rs.map(r => `${r.emoji}:${[...r.by].sort().join('+')}`).join(',')
}

/** `rs` with `by`'s `emoji` switched on or off — the optimistic view of a tap. Never mutates `rs`. */
export function toggledReactions(
  rs: readonly ReactionSummary[] | undefined,
  emoji: string,
  on: boolean,
  by: ReactionBy = 'human',
): ReactionSummary[] {
  const out = (rs ?? []).map(r => ({ emoji: r.emoji, by: [...r.by] }))
  const at = out.findIndex(r => r.emoji === emoji)
  if (on) {
    if (at < 0) out.push({ emoji, by: [by] })
    else if (!out[at]!.by.includes(by)) out[at]!.by = (['human', 'bot'] as const).filter(b => b === by || out[at]!.by.includes(b))
  } else if (at >= 0) {
    out[at]!.by = out[at]!.by.filter(b => b !== by)
    if (!out[at]!.by.length) out.splice(at, 1)
  }
  return out
}

/** `prev` with the reactions named in `updates` (id → reactions) replaced, or `prev` itself when
 *  nothing changed, so a React state update is a no-op. */
export function withReactions<M extends { id: string; reactions?: ReactionSummary[] }>(
  prev: M[],
  updates: ReadonlyMap<string, ReactionSummary[] | undefined>,
): M[] {
  let changed = false
  const next = prev.map(l => {
    if (!updates.has(l.id)) return l
    const r = updates.get(l.id)
    if (reactionsSig(l) === reactionsSig({ reactions: r })) return l
    changed = true
    const copy: M = { ...l }
    if (r && r.length) copy.reactions = r
    else delete copy.reactions
    return copy
  })
  return changed ? next : prev
}
