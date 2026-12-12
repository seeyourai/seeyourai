// The Unread view's query (ui/unread-glance.ts): which agent messages are unread, newest first across
// agents, what a row previews, and Mark all read, all over the per-device marks of chat-seen.ts.

import { describe, expect, test } from 'bun:test'
import { memoryKV } from '../packages/talk-sdk/src/browser/prefs.ts'
import { markSeen, readSeen, totalUnread, unreadByBot } from '../src/ui/chat-seen.ts'
import { ago, markAllRead, previewOf, unreadRows, type GlanceLine as ChatLine } from '../src/ui/unread-glance.ts'

const line = (id: string, direction: 'in' | 'out', ts: string, text: string, extra: object = {}): ChatLine => ({ id, direction, ts, text, ...extra })
const att = (bot: string, kind: 'image' | 'file', name: string) => `[attached ${kind}: /home/demo/.seeyourai/channels/${bot}/web/attachments/${name}]`

const chats: Record<string, ChatLine[]> = {
  helperbot: [
    line('a1', 'out', '2026-12-02T10:00:00Z', 'Old reply, already read'),
    line('a2', 'in', '2026-12-02T10:05:00Z', 'thanks'),
    line('a3', 'out', '2026-12-02T10:10:00Z', 'The newsletter draft is ready'),
  ],
  researchbot: [
    line('b1', 'out', '2026-12-02T10:07:00Z', 'Found three sources'),
    line('b2', 'out', '2026-12-02T10:12:00Z', `Here is the chart\n${att('researchbot', 'image', 'abc123.png')}`),
  ],
  quietbot: [line('c1', 'out', '2026-12-02T09:00:00Z', 'Nothing new')],
}
const seen = { helperbot: '2026-12-02T10:00:00Z', researchbot: '2026-12-02T10:00:00Z', quietbot: '2026-12-02T09:00:00Z' }

describe('unreadRows', () => {
  test('agents lines after the mark, newest first across agents; your own messages never', () => {
    const rows = unreadRows(chats, seen)
    expect(rows.map(r => `${r.bot}/${r.id}`)).toEqual(['researchbot/b2', 'helperbot/a3', 'researchbot/b1'])
  })
  test('nothing unread when every mark is current, and a never-seen agent shows all its lines', () => {
    expect(unreadRows(chats, { helperbot: '2026-12-02T10:10:00Z', researchbot: '2026-12-02T10:12:00Z', quietbot: '2026-12-02T09:00:00Z' })).toEqual([])
    expect(unreadRows({ quietbot: chats.quietbot! }, {}).length).toBe(1)
  })
  test('the cap keeps the newest', () => {
    expect(unreadRows(chats, seen, 2).map(r => r.id)).toEqual(['b2', 'a3'])
  })
})

describe('previewOf', () => {
  test('text, pictures, files and question cards', () => {
    expect(previewOf(line('x', 'out', '', 'hello\n  there'))).toBe('hello there')
    expect(previewOf(line('x', 'out', '', att('helperbot', 'image', 'p.png')), 'helperbot')).toBe('📷 picture')
    expect(previewOf(line('x', 'out', '', `Report\n${att('helperbot', 'file', 'r.pdf')}`), 'helperbot')).toBe('Report 📎 file')
    expect(previewOf(line('x', 'out', '', 'Q?\nA. yes', { decision: { question: 'Post it now?', choices: ['yes'] } }))).toBe('❓ Post it now?')
    expect(previewOf(line('x', 'out', '', 'y'.repeat(500))).length).toBe(240)
  })
})

describe('ago', () => {
  test('now, minutes, hours, days', () => {
    const t = Date.parse('2026-12-02T10:00:00Z')
    expect(['2026-12-02T09:59:50Z', '2026-12-02T09:58:00Z', '2026-12-02T07:00:00Z', '2026-11-30T10:00:00Z'].map(i => ago(i, t))).toEqual(['now', '2m', '3h', '2d'])
  })
})

describe('mark all read', () => {
  test('moves every agent mark to its newest message, so the count and rows drop to zero', () => {
    const kv = memoryKV({})
    for (const [b, ts] of Object.entries(seen)) markSeen(kv, b, ts)
    const bots = [
      { bot: 'helperbot', lastChat: { direction: 'out' as const, ts: '2026-12-02T10:10:00Z', replies: 1 } },
      { bot: 'researchbot', lastChat: { direction: 'out' as const, ts: '2026-12-02T10:12:00Z', replies: 2 } },
      { bot: 'quietbot', lastChat: { direction: 'out' as const, ts: '2026-12-02T09:00:00Z', replies: 1 } },
    ]
    expect(totalUnread(unreadByBot(bots, readSeen(kv)))).toBe(3)
    expect(markAllRead(kv, bots)).toBe(2)
    expect(totalUnread(unreadByBot(bots, readSeen(kv)))).toBe(0)
    expect(unreadRows(chats, readSeen(kv))).toEqual([])
  })
})
