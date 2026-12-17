// Slash-command autocomplete for the chat box: `/` as the first character opens a list of what the agent can run.
// Pure helpers, like chat-mentions.ts.

import type { ChatCommand } from '../lib/bot/chat-commands.ts'

/** The `/query` being typed: only at the very start of the message, with the cursor still inside that first word. */
export function slashQueryAt(text: string, cursor: number): { query: string; end: number } | null {
  if (!text.startsWith('/')) return null
  const end = Math.max(1, Math.min(cursor, text.length))
  const word = text.slice(1, end)
  if (/\s/.test(word)) return null
  return { query: word, end }
}

/** Names that start with the query first, then names that contain it, then descriptions that contain it. */
export function filterSlashCommands(query: string, commands: readonly ChatCommand[], limit = 8): ChatCommand[] {
  const q = query.trim().toLowerCase()
  if (!q) return commands.slice(0, limit)
  const scored: { c: ChatCommand; rank: number }[] = []
  for (const c of commands) {
    const name = c.name.toLowerCase()
    const rank = name === q ? 0 : name.startsWith(q) ? 1 : name.includes(q) ? 2 : c.description.toLowerCase().includes(q) ? 3 : -1
    if (rank >= 0) scored.push({ c, rank })
  }
  scored.sort((a, b) => a.rank - b.rank || a.c.name.localeCompare(b.c.name))
  return scored.slice(0, limit).map(s => s.c)
}

/** Put `/name ` in place of the typed `/query` (the rest of the text stays). It does not send. */
export function applySlash(text: string, range: { end: number }, name: string): { text: string; cursor: number } {
  const after = text.slice(range.end)
  const pad = after && /^\s/.test(after) ? '' : ' '
  const inserted = `/${name}${pad}`
  return { text: inserted + after, cursor: inserted.length }
}

export type SlashKey =
  | { action: 'move'; nextIdx: number }
  | { action: 'pick'; name: string }
  | { action: 'dismiss' }

/** What a key does while the list is open; null = the key is the box's own. Enter and Tab pick, as the @mention list does. */
export function resolveSlashKey(key: string, o: { shiftKey?: boolean; isComposing?: boolean; open: boolean; query?: string; candidates: readonly ChatCommand[]; activeIdx: number }): SlashKey | null {
  if (!o.open || o.isComposing) return null
  const n = o.candidates.length
  if (key === 'Escape') return { action: 'dismiss' }
  if (n === 0) return null
  if (key === 'ArrowDown') return { action: 'move', nextIdx: (o.activeIdx + 1) % n }
  if (key === 'ArrowUp') return { action: 'move', nextIdx: (o.activeIdx - 1 + n) % n }
  const chosen = o.candidates[Math.min(o.activeIdx, n - 1)]!
  if (key === 'Tab') return { action: 'pick', name: chosen.name }
  // Enter on a name that is already complete is the box's own (send it).
  if (key === 'Enter' && !o.shiftKey && (o.query ?? '').trim().toLowerCase() !== chosen.name.toLowerCase()) return { action: 'pick', name: chosen.name }
  return null
}
