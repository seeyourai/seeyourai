// The Unread view's query (ui/unread-glance.ts): which agent messages are unread, newest first across
// agents, what a row previews, and Mark all read, all over the per-device marks of chat-seen.ts.

import { describe, expect, test } from 'bun:test'
import { memoryKV } from '../packages/talk-sdk/src/browser/prefs.ts'
import { agentUnread, cloneKey, markSeen, readSeen, totalUnread, unreadByBot, unreadByClone } from '../src/ui/chat-seen.ts'
import { ago, botsWithRecent, markAllRead, previewOf, readUnreadOnly, recentRows, unreadRows, writeUnreadOnly, type GlanceLine as ChatLine } from '../src/ui/unread-glance.ts'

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

describe('recentRows', () => {
  test('keeps read messages, newest first, marked unread or read', () => {
    const rows = recentRows(chats, seen)
    expect(rows.map(r => `${r.bot}/${r.id}:${r.unread ? 'u' : 'r'}`)).toEqual(['researchbot/b2:u', 'helperbot/a3:u', 'researchbot/b1:u', 'helperbot/a1:r', 'quietbot/c1:r'])
  })
  test('Unread only matches unreadRows', () => {
    expect(recentRows(chats, seen, { unreadOnly: true })).toEqual(unreadRows(chats, seen))
  })
  test('read messages older than the window drop off; unread ones stay', () => {
    const since = Date.parse('2026-12-02T10:05:00Z')
    const rows = recentRows(chats, seen, { since })
    expect(rows.map(r => r.id)).toEqual(['b2', 'a3', 'b1'])
    expect(recentRows(chats, {}, { since }).length).toBe(5)
  })
  test('after Mark all read the messages stay listed, all read', () => {
    const kv = memoryKV()
    markAllRead(kv, [{ bot: 'helperbot', lastChat: { ts: '2026-12-02T10:10:00Z' } }, { bot: 'researchbot', lastChat: { ts: '2026-12-02T10:12:00Z' } }, { bot: 'quietbot', lastChat: { ts: '2026-12-02T09:00:00Z' } }])
    const rows = recentRows(chats, readSeen(kv))
    expect(rows.length).toBe(5)
    expect(rows.some(r => r.unread)).toBe(false)
  })
  test('the badge counts unread only, unchanged by read rows', () => {
    const bots = [{ bot: 'helperbot', lastChat: { direction: 'out' as const, ts: '2026-12-02T10:10:00Z', replies: 1 } }]
    expect(totalUnread(unreadByBot(bots, { helperbot: '2026-12-02T10:10:00Z' }))).toBe(0)
  })
  test('botsWithRecent picks agents with a message in the last 7 days', () => {
    const now = Date.parse('2026-12-10T00:00:00Z')
    const bots = [{ bot: 'a', lastChat: { ts: '2026-12-09T00:00:00Z' } }, { bot: 'b', lastChat: { ts: '2026-11-01T00:00:00Z' } }, { bot: 'c' }]
    expect(botsWithRecent(bots, now)).toEqual(['a'])
  })
  test('the Unread only choice is remembered, off by default', () => {
    const kv = memoryKV()
    expect(readUnreadOnly(kv)).toBe(false)
    writeUnreadOnly(kv, true)
    expect(readUnreadOnly(kv)).toBe(true)
    writeUnreadOnly(kv, false)
    expect(readUnreadOnly(kv)).toBe(false)
  })
})

describe('clone threads are conversations too', () => {
  const clone = { id: 'i-063dabcd', agent: 'helperbot', lastChat: { direction: 'out' as const, ts: '2026-12-02T10:20:00Z', replies: 2 } }
  const key = cloneKey('helperbot', 'i-063dabcd')

  test('a clone is marked seen under agent/clone id, apart from its agent', () => {
    const kv = memoryKV()
    markSeen(kv, key, '2026-12-02T10:20:00Z')
    expect(readSeen(kv)).toEqual({ 'helperbot/i-063dabcd': '2026-12-02T10:20:00Z' })
  })
  test('a clone with no mark yet is unread; once seen it is not; a person line last is not', () => {
    expect(unreadByClone([clone], {})).toEqual({ [key]: 2 })
    expect(unreadByClone([clone], { [key]: clone.lastChat.ts })).toEqual({})
    expect(unreadByClone([{ ...clone, lastChat: { ...clone.lastChat, direction: 'in' } }], {})).toEqual({})
    expect(unreadByClone([{ id: 'i-1', agent: 'helperbot' }], {})).toEqual({})
  })
  test('the agent row counts its own and its clones\' unread (and no other agent\'s)', () => {
    const own = { direction: 'out' as const, ts: '2026-12-02T10:00:00Z', replies: 1 }
    const by = unreadByClone([clone, { id: 'i-0aaaaaaa', agent: 'researchbot', lastChat: clone.lastChat }], {})
    expect(agentUnread(own, undefined, 'helperbot', by)).toBe(3)
    expect(agentUnread(undefined, undefined, 'helperbot', by)).toBe(2)
    expect(totalUnread(by)).toBe(4)
  })
  test('Recent lists a clone\'s messages by its mark, unread until Mark all read clears them', () => {
    const lines = { [key]: [line('c1', 'out', '2026-12-02T10:20:00Z', 'Plan is ready for review')], ...chats }
    expect(recentRows(lines, { ...seen }, { unreadOnly: true }).map(r => r.bot)).toContain(key)
    const kv = memoryKV()
    for (const [b, ts] of Object.entries(seen)) markSeen(kv, b, ts)
    const n = markAllRead(kv, [{ bot: 'helperbot', lastChat: { ts: '2026-12-02T10:10:00Z' } }], [clone])
    expect(n).toBe(2)
    const rows = recentRows(lines, readSeen(kv))
    expect(rows.find(r => r.bot === key)?.unread).toBe(false)
    expect(unreadByClone([clone], readSeen(kv))).toEqual({})
  })
})
