// The Unread view (`/unread`): what the agents said that this device has not seen yet, newest first,
// one row per message, across every agent in the list. It adds no read state of its own: "unread" is
// chat-seen.ts's mark (when this device last saw each agent's chat), so a message is unread here exactly
// when Home and the menu count it. Pure over injected data and a KV; the page fetches the lines.

import { markSeen, readSeen } from './chat-seen.ts'
import type { KV } from '../../packages/talk-sdk/src/browser/prefs.ts'
import { splitMarkers } from '../lib/channels/chat-markers.ts'

/** How many recent lines of an agent's chat are read to find its unread ones. */
export const GLANCE_READ = 20
/** The most rows the view lists. */
export const GLANCE_MAX = 60
/** The longest preview kept (the page clamps it to three lines). */
export const PREVIEW_MAX = 240

const ms = (iso: string): number => { const t = Date.parse(iso); return Number.isFinite(t) ? t : 0 }

/** What is read of a chat line (api.ts ChatLine has more). */
export interface GlanceLine { id: string; direction: 'in' | 'out'; text: string; ts: string; decision?: unknown }

/** One unread message, as a row. */
export interface GlanceRow { bot: string; id: string; ts: string; preview: string }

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
  text = text.replace(/\s+/g, ' ').trim()
  if (text) bits.push(text)
  if (pictures) bits.push(pictures > 1 ? `📷 ${pictures} pictures` : '📷 picture')
  if (files) bits.push(files > 1 ? `📎 ${files} files` : '📎 file')
  return clip(bits.join(' '))
}

const clip = (s: string): string => (s.length > PREVIEW_MAX ? `${s.slice(0, PREVIEW_MAX - 1).trimEnd()}…` : s)

/** The unread messages: the agents' own lines after `seenTs`, newest first, across `byBot`; at most `max`. */
export function unreadRows(byBot: Readonly<Record<string, readonly GlanceLine[]>>, seen: Readonly<Record<string, string>>, max = GLANCE_MAX): GlanceRow[] {
  const rows: GlanceRow[] = []
  for (const [bot, lines] of Object.entries(byBot)) {
    for (const l of lines) {
      if (l.direction !== 'out' || ms(l.ts) <= ms(seen[bot] ?? '')) continue
      const preview = previewOf(l, bot)
      if (preview) rows.push({ bot, id: l.id, ts: l.ts, preview })
    }
  }
  return rows.sort((a, b) => ms(b.ts) - ms(a.ts) || (a.id < b.id ? 1 : -1)).slice(0, max)
}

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

/** Mark all read: each agent's chat is seen up to its newest message. Returns how many agents were marked. */
export function markAllRead(kv: KV, bots: readonly { bot: string; lastChat?: { ts: string } }[]): number {
  const seen = readSeen(kv)
  let n = 0
  for (const b of bots) {
    const ts = b.lastChat?.ts
    if (ts && ms(ts) > ms(seen[b.bot] ?? '')) { markSeen(kv, b.bot, ts); n++ }
  }
  return n
}
