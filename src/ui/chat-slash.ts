// Slash-command autocomplete for the chat box: `/` at the start of a line or after a space opens a list of what the agent can run.
// Pure helpers, like chat-mentions.ts.

import type { ChatCommand } from '../lib/bot/chat-commands.ts'

const SLASH_RE = /(?:^|\s)\/([^\s/`]*)$/

/** True when `pos` sits inside a fenced code block (an odd number of ``` or ~~~ lines above its line). */
function inFence(text: string, lineStart: number): boolean {
  let open = false
  for (const line of text.slice(0, lineStart).split('\n')) if (/^\s*(```|~~~)/.test(line)) open = !open
  return open
}

/**
 * The `/query` being typed, found the way the @mention list finds its `@query`: the `/` starts a line or follows
 * whitespace, and the caret is still inside that word. Not in `//`, URLs or paths (`a/b`, `~/x`), inline code or a fenced block.
 */
export function slashQueryAt(text: string, cursor: number): { query: string; start: number; end: number } | null {
  const end = Math.max(0, Math.min(cursor, text.length))
  const lineStart = text.lastIndexOf('\n', end - 1) + 1
  const line = text.slice(lineStart, end)
  const m = SLASH_RE.exec(line)
  if (!m) return null
  const query = m[1] ?? ''
  const start = end - query.length - 1
  const ticks = (text.slice(lineStart, start).match(/`/g) ?? []).length
  if (ticks % 2 === 1 || inFence(text, lineStart)) return null
  return { query, start, end }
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
export function applySlash(text: string, range: { start?: number; end: number }, name: string): { text: string; cursor: number } {
  const start = range.start ?? 0
  const after = text.slice(range.end)
  const pad = after && /^\s/.test(after) ? '' : ' '
  const inserted = `/${name}${pad}`
  return { text: text.slice(0, start) + inserted + after, cursor: start + inserted.length }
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
