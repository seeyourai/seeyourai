// The Recent view (`/unread`): the agents' latest messages, read ones included, newest first, unread marked,
// one row per message, across every agent in the list. It adds no read state of its own: "unread" is
// chat-seen.ts's mark (when this device last saw each agent's chat), so a message is unread here exactly
// when Home and the menu count it. Pure over injected data and a KV; the page fetches the lines.

import { stripMarkdown } from '../lib/core/plain-words.ts'
import { cloneKey, markSeen, readSeen } from './chat-seen.ts'
import { THREAD } from '../../packages/talk-sdk/src/browser/conversation.ts'
import type { ReadMark } from '../notifications/view.ts'
import type { KV } from '../../packages/talk-sdk/src/browser/prefs.ts'
import { splitMarkers } from '../chat/view.ts'

/** How many recent lines of an agent's chat are read to find its unread ones. */
export const GLANCE_READ = 20
/** The most rows the view lists. */
export const GLANCE_MAX = 100
/** How many rows show before "Show more". */
export const GLANCE_PAGE = 30
/** Read messages older than this many days drop off the list (unread ones stay). */
export const RECENT_DAYS = 7
/** The longest preview kept (the page clamps it to three lines). */
export const PREVIEW_MAX = 240

const ms = (iso: string): number => { const t = Date.parse(iso); return Number.isFinite(t) ? t : 0 }

/** What is read of a chat line (api.ts ChatLine has more). */
export interface GlanceLine { id: string; direction: 'in' | 'out'; text: string; ts: string; decision?: unknown }

/** One message, as a row; `unread` is whether this device has not seen it yet. */
export interface GlanceRow { bot: string; id: string; ts: string; preview: string; unread: boolean }

/** What a message says in a line or three: its text; "📷 picture" / "📎 file" for attachments; a question card shows its question. */
export function previewOf(line: Pick<GlanceLine, 'text' | 'decision'>, bot = ''): string {
  const q = (line.decision as { question?: unknown } | undefined)?.question
  if (typeof q === 'string' && q.trim()) return clip(`❓ ${q}`)
  const bits: string[] = []
  let text = ''
  let pictures = 0, files = 0
  for (const p of splitMarkers(bot, line.text ?? '')) {
    if (p.kind === 'text') text += (text ? ' ' : '') + p.text
    else if (p.kind === 'image') pictures++
    else files++
  }
  text = stripMarkdown(text).replace(/\s+/g, ' ').trim()
  if (text) bits.push(text)
  if (pictures) bits.push(pictures > 1 ? `📷 ${pictures} pictures` : '📷 picture')
  if (files) bits.push(files > 1 ? `📎 ${files} files` : '📎 file')
  return clip(bits.join(' '))
}

const clip = (s: string): string => (s.length > PREVIEW_MAX ? `${s.slice(0, PREVIEW_MAX - 1).trimEnd()}…` : s)

/** The agents' own lines across `byBot`, newest first, each marked unread or read by `seen`; `unreadOnly` keeps just the unread; at most `max`. */
export function recentRows(byBot: Readonly<Record<string, readonly GlanceLine[]>>, seen: Readonly<Record<string, string>>, opts: { unreadOnly?: boolean; max?: number; since?: number } = {}): GlanceRow[] {
  const { unreadOnly = false, max = GLANCE_MAX, since = 0 } = opts
  const rows: GlanceRow[] = []
  for (const [bot, lines] of Object.entries(byBot)) {
    for (const l of lines) {
      if (l.direction !== 'out') continue
      const unread = ms(l.ts) > ms(seen[bot] ?? '')
      if (unreadOnly && !unread) continue
      if (!unread && ms(l.ts) < since) continue
      const preview = previewOf(l, bot)
      if (preview) rows.push({ bot, id: l.id, ts: l.ts, preview, unread })
    }
  }
  return rows.sort((a, b) => ms(b.ts) - ms(a.ts) || (a.id < b.id ? 1 : -1)).slice(0, max)
}

/** The unread messages: the agents' own lines after `seenTs`, newest first, across `byBot`; at most `max`. */
export function unreadRows(byBot: Readonly<Record<string, readonly GlanceLine[]>>, seen: Readonly<Record<string, string>>, max = GLANCE_MAX): GlanceRow[] {
  return recentRows(byBot, seen, { unreadOnly: true, max })
}

/** The agents whose newest message is within the recent window (their chats are what the page reads). */
export function botsWithRecent(bots: readonly { bot: string; lastChat?: { ts: string } }[], now: number): string[] {
  return bots.filter(b => b.lastChat?.ts && ms(b.lastChat.ts) >= now - RECENT_DAYS * 86_400_000).map(b => b.bot).sort()
}

const ONLY_KEY = 'sya:recent-unread-only'
interface KVLike { get(key: string): string | null; set(key: string, value: string): void }
/** The remembered "Unread only" choice (off unless saved on). */
export const readUnreadOnly = (kv: KVLike): boolean => kv.get(ONLY_KEY) === '1'
export const writeUnreadOnly = (kv: KVLike, on: boolean): void => kv.set(ONLY_KEY, on ? '1' : '0')

/** The age beside a row: "now", "2m", "3h", "2d". */
export function ago(iso: string, now: number): string {
  const s = Math.max(0, Math.round((now - ms(iso)) / 1000))
  if (s < 60) return 'now'
  if (s < 3600) return `${Math.floor(s / 60)}m`
  if (s < 86_400) return `${Math.floor(s / 3600)}h`
  return `${Math.floor(s / 86_400)}d`
}

/** The agents with something unread, from the same marks as everywhere (chat-seen.ts), so the page reads only their chats. */
export function botsWithUnread(by: Readonly<Record<string, number>>): string[] { return Object.keys(by).sort() }

/** The newest messages "Mark all read" covers, for the server (read-report.ts): this computer's chats, those whose newest message is named. */
export function allReadMarks(bots: readonly { bot: string; lastChat?: { ts: string; id?: string }; remote?: unknown }[], clones: readonly { agent: string; thread: string; lastChat?: { ts: string; id?: string } }[]): ReadMark[] {
  return [...bots.filter(b => !b.remote).map(b => ({ bot: b.bot, thread: THREAD, last: b.lastChat })), ...clones.map(c => ({ bot: c.agent, thread: c.thread, last: c.lastChat }))]
    .flatMap(({ bot, thread, last }) => (last?.id ? [{ bot, thread, id: last.id, ts: last.ts }] : []))
}

/** Mark all read: each agent's chat (and each running clone's) is seen up to its newest message. Returns how many agents were marked. */
export function markAllRead(kv: KV, bots: readonly { bot: string; lastChat?: { ts: string } }[], clones: readonly { id: string; agent: string; lastChat?: { ts: string } }[] = []): number {
  const seen = readSeen(kv)
  let n = 0
  for (const b of [...bots, ...clones.map(c => ({ bot: cloneKey(c.agent, c.id), lastChat: c.lastChat }))]) {
    const ts = b.lastChat?.ts
    if (ts && ms(ts) > ms(seen[b.bot] ?? '')) { markSeen(kv, b.bot, ts); n++ }
  }
  return n
}
