// Pure @mention parsing and composer autocomplete helpers for web chat.
// Resolution delegates to resolveBotFromList (lib/bot/bot-resolve.ts), the same lookup used by mail.

import { resolveBotFromList, type BotNames } from '../lib/bot/bot-resolve.ts'

export type MentionPart =
  | { kind: 'text'; text: string }
  | { kind: 'mention'; text: string; bot: string; username: string; displayName?: string }

export interface MentionRange {
  start: number
  end: number
  query: string
}

const MENTION_RE = /(^|[^a-z0-9_.-])@([a-z0-9][a-z0-9_-]{0,63})(?![a-z0-9_-]|\.[a-z0-9]|@)/gi
const QUERY_RE = /(?:^|[\s([{"'])@([a-z0-9_-]*)$/i

/**
 * Split plain text into plain text runs and resolved `@mention` chips.
 * Unknown names and dropped/bounced usernames stay plain text.
 */
export function splitMentions(text: string, bots: readonly BotNames[]): MentionPart[] {
  if (!text) return []
  if (bots.length === 0 || !text.includes('@')) return [{ kind: 'text', text }]
  const out: MentionPart[] = []
  const pushText = (t: string) => {
    if (!t) return
    const last = out[out.length - 1]
    if (last?.kind === 'text') last.text += t
    else out.push({ kind: 'text', text: t })
  }
  let pos = 0
  MENTION_RE.lastIndex = 0
  for (let m: RegExpExecArray | null; (m = MENTION_RE.exec(text)) !== null;) {
    const prefix = m[1] ?? ''
    const ref = m[2] ?? ''
    const atIndex = m.index + prefix.length
    if (atIndex > pos) pushText(text.slice(pos, atIndex))
    const resolved = resolveBotFromList(ref, bots)
    const raw = `@${ref}`
    if (resolved) {
      out.push({
        kind: 'mention',
        text: raw,
        bot: resolved.bot ?? resolved.name,
        username: resolved.username,
        ...(resolved.displayName ? { displayName: resolved.displayName } : {}),
      })
    } else {
      pushText(raw)
    }
    pos = atIndex + raw.length
  }
  if (pos < text.length) pushText(text.slice(pos))
  return out
}

/** Find an active `@query` before `cursor` in the composer, or null. */
export function mentionQueryAt(text: string, cursor: number): MentionRange | null {
  const end = Math.max(0, Math.min(cursor, text.length))
  const before = text.slice(0, end)
  const m = QUERY_RE.exec(before)
  if (!m) return null
  const query = m[1] ?? ''
  return { start: end - query.length - 1, end, query }
}

/** Filter and rank agents for `@mention` autocomplete by username and display name. */
export function filterMentionCandidates<T extends BotNames>(query: string, bots: readonly T[], limit = 8): T[] {
  const seen = new Set<string>()
  const unique: T[] = []
  for (const b of bots) {
    const key = b.bot ?? b.name
    if (seen.has(key)) continue
    seen.add(key)
    unique.push(b)
  }
  const q = query.trim().toLowerCase()
  if (!q) {
    return [...unique].sort((a, b) => a.username.toLowerCase().localeCompare(b.username.toLowerCase())).slice(0, limit)
  }
  const scored: { bot: T; rank: number }[] = []
  for (const b of unique) {
    const user = b.username.toLowerCase()
    const name = b.name.toLowerCase()
    const disp = (b.displayName ?? '').toLowerCase()
    let rank = -1
    if (user === q || name === q) rank = 0
    else if (user.startsWith(q) || name.startsWith(q)) rank = 1
    else if (disp.startsWith(q)) rank = 2
    else if (user.includes(q) || name.includes(q)) rank = 3
    else if (disp.includes(q)) rank = 4
    if (rank >= 0) scored.push({ bot: b, rank })
  }
  scored.sort((a, b) => a.rank - b.rank || a.bot.username.toLowerCase().localeCompare(b.bot.username.toLowerCase()))
  return scored.slice(0, limit).map(s => s.bot)
}

/** Replace the active `@query` range with `@username ` and return the updated text and cursor. */
export function applyMention(text: string, range: { start: number; end: number }, username: string): { text: string; cursor: number } {
  const after = text.slice(range.end)
  const pad = after && /^\s/.test(after) ? '' : ' '
  const inserted = `@${username}${pad}`
  return {
    text: text.slice(0, range.start) + inserted + after,
    cursor: range.start + inserted.length,
  }
}

export type MentionKeyAction =
  | { action: 'move'; nextIdx: number }
  | { action: 'pick'; username: string }
  | { action: 'dismiss' }
  | null

/**
 * Decide how a composer keydown interacts with an open `@mention` menu.
 * When the typed query already equals the selected candidate's username, Enter sends instead of completing.
 */
export function resolveMentionKey(
  key: string,
  opts: { shiftKey?: boolean; isComposing?: boolean; query: string; candidates: readonly BotNames[]; activeIdx: number },
): MentionKeyAction {
  const { candidates, activeIdx, query } = opts
  if (candidates.length === 0) return null
  const idx = Math.max(0, Math.min(activeIdx, candidates.length - 1))
  const chosen = candidates[idx]
  if (key === 'ArrowDown') return { action: 'move', nextIdx: (idx + 1) % candidates.length }
  if (key === 'ArrowUp') return { action: 'move', nextIdx: (idx - 1 + candidates.length) % candidates.length }
  if (key === 'Escape') return { action: 'dismiss' }
  if (key === 'Tab' && chosen) return { action: 'pick', username: chosen.username }
  if (key === 'Enter' && !opts.shiftKey && !opts.isComposing && chosen) {
    if (query.trim().toLowerCase() === chosen.username.toLowerCase()) return null
    return { action: 'pick', username: chosen.username }
  }
  return null
}
