// Older history in the chat view: the page read (readThreadPage and GET …/threads/<tid>?before=&limit=),
// what the socket replays on open, and the page's own rules (ui/chat-history.ts): day lines, putting
// an older page in front, the "New messages" line and the jump button's count.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { appendFile, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PAGE_MAX } from '../src/lib/channels/chat-page.ts'
import { readThread, readThreadPage, threadPath, type ChatMessage } from '../src/commands/chat.ts'
import { framesFor } from '../src/commands/chat-ws.ts'
import { webRoute } from '../src/commands/web-routes.ts'
import {
  arrivals, dayKey, dayLabel, firstUnread, jumpCount, moreAfterLook, moreAfterPage, prependPage, showsJump, withDayLines,
} from '../src/ui/chat-history.ts'
import { mkdtemp } from './tmp'

const BOT = 'helperbot'
let home = ''
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'chat-history-'))
  const botDir = join(home, 'checkouts', BOT)
  await mkdir(botDir, { recursive: true })
  await mkdir(join(home, 'bots'), { recursive: true })
  await writeFile(join(home, 'bots', `${BOT}.env`), `BOT_DIR=${botDir}\n`)
})
afterEach(async () => { await rm(home, { recursive: true, force: true }) })

const id = (n: number) => `m${String(n).padStart(4, '0')}`
const line = (n: number, extra = '') => JSON.stringify({ id: id(n), direction: n % 2 ? 'in' : 'out', text: `message ${n}${extra}`, ts: new Date(Date.UTC(2026, 10, 1, 0, n)).toISOString() })
async function write(count: number, pad = ''): Promise<void> {
  await mkdir(join(home, 'channels', BOT, 'web', 'threads'), { recursive: true })
  await writeFile(threadPath(home, BOT, 'main'), Array.from({ length: count }, (_, i) => line(i + 1, pad)).join('\n') + '\n')
}

describe('readThreadPage', () => {
  test('without a cursor: the newest `limit`, oldest first, and more before them', async () => {
    await write(120)
    const p = await readThreadPage(home, BOT, 'main', { limit: 50 })
    expect(p.messages.map(m => m.id)).toEqual(Array.from({ length: 50 }, (_, i) => id(71 + i)))
    expect(p.hasMore).toBe(true)
  })

  test('before=<id>: the page ending just before that message; paging back covers the thread once, with no gap or repeat', async () => {
    await write(120)
    const seen: string[] = []
    let before: string | undefined
    for (let i = 0; i < 10; i++) {
      const p = await readThreadPage(home, BOT, 'main', { before, limit: 50 })
      seen.unshift(...p.messages.map(m => m.id))
      if (!p.hasMore) break
      before = p.messages[0]!.id
    }
    expect(seen).toEqual(Array.from({ length: 120 }, (_, i) => id(i + 1)))
  })

  test('the start of the thread: hasMore is false, and a short thread is one page', async () => {
    await write(3)
    const p = await readThreadPage(home, BOT, 'main', { limit: 50 })
    expect(p.messages.length).toBe(3)
    expect(p.hasMore).toBe(false)
    const q = await readThreadPage(home, BOT, 'main', { before: id(2), limit: 50 })
    expect(q.messages.map(m => m.id)).toEqual([id(1)])
    expect(q.hasMore).toBe(false)
  })

  test('a cursor that is not in the thread gives an empty page; a missing thread too', async () => {
    await write(5)
    expect(await readThreadPage(home, BOT, 'main', { before: 'nope' })).toEqual({ messages: [], hasMore: false })
    expect(await readThreadPage(home, BOT, 'absent', {})).toEqual({ messages: [], hasMore: false })
  })

  test('a long thread is read from the end: a page far from the start still comes whole, reactions folded', async () => {
    // ~330 KB: the first read (64 KB) cannot hold the cursor's page, so it reads further back.
    await write(400, ' ' + 'x'.repeat(700))
    await appendFile(threadPath(home, BOT, 'main'), JSON.stringify({ kind: 'reaction', target: id(395), emoji: '👍', by: 'human', ts: new Date().toISOString() }) + '\n')
    const newest = await readThreadPage(home, BOT, 'main', { limit: 10 })
    expect(newest.messages.map(m => m.id)).toEqual(Array.from({ length: 10 }, (_, i) => id(391 + i)))
    expect(newest.messages.find(m => m.id === id(395))?.reactions?.[0]?.emoji).toBe('👍')
    const deep = await readThreadPage(home, BOT, 'main', { before: id(100), limit: 20 })
    expect(deep.messages.map(m => m.id)).toEqual(Array.from({ length: 20 }, (_, i) => id(80 + i)))
    expect(deep.hasMore).toBe(true)
    const all = await readThread(home, BOT, 'main', 0)
    expect(all.length).toBe(400)
  })

  test('the page size is capped and a silly one falls back', async () => {
    await write(300)
    expect((await readThreadPage(home, BOT, 'main', { limit: 100000 })).messages.length).toBe(PAGE_MAX)
    expect((await readThreadPage(home, BOT, 'main', { limit: -3 })).messages.length).toBeGreaterThan(0)
  })
})

describe('GET /api/chat/<bot>/threads/<tid>', () => {
  const get = async (qs: string) => {
    const web = webRoute({ port: 0, seeyouraiHome: home, hasSession: async () => false })
    const res = (await web(new Request(`http://h/api/chat/${BOT}/threads/main${qs}`)))!
    return (await res.json()) as { messages: ChatMessage[]; hasMore?: boolean }
  }
  test('with no paging asked for, the answer is what it was: the newest 500, no hasMore', async () => {
    await write(520)
    const b = await get('')
    expect(b.messages.length).toBe(500)
    expect(b.messages[0]!.id).toBe(id(21))
    expect('hasMore' in b).toBe(false)
  })
  test('?limit and ?before page it and say whether there is more', async () => {
    await write(120)
    const a = await get('?limit=30')
    expect(a.messages.map(m => m.id)[0]).toBe(id(91))
    expect(a.hasMore).toBe(true)
    const b = await get(`?before=${id(91)}&limit=100`)
    expect(b.messages.length).toBe(90)
    expect(b.hasMore).toBe(false)
  })
})

describe('the socket on open', () => {
  const msgs = (n: number): ChatMessage[] => Array.from({ length: n }, (_, i) => ({ id: id(i + 1), direction: 'out', text: `t${i}`, ts: '2026-11-01T00:00:00Z' }))
  const ids = (frames: string[]) => frames.map(f => (JSON.parse(f) as { message: { id: string } }).message.id)
  test('replays only from the index asked for, and counts all of it as sent', () => {
    const r = framesFor(msgs(10), 0, new Map(), 7)
    expect(ids(r.frames)).toEqual([id(8), id(9), id(10)])
    expect(r.sent).toBe(10)
    // The next read sends only what is new.
    expect(ids(framesFor(msgs(12), r.sent, new Map(), 0).frames)).toEqual([id(11), id(12)])
  })
  test('with no replayFrom it sends everything, as before', () => {
    expect(framesFor(msgs(4), 0, new Map()).frames.length).toBe(4)
  })
})

describe('day lines', () => {
  // Built from local parts, so the test reads the same in every time zone.
  const at = (y: number, mo: number, d: number, h = 12, mi = 0) => new Date(y, mo - 1, d, h, mi)
  const now = at(2026, 12, 6, 15)
  test('Today, Yesterday, then a plain date; the year only when it is not this one', () => {
    expect(dayLabel(at(2026, 12, 6, 0, 5), now)).toBe('Today')
    expect(dayLabel(at(2026, 12, 5, 23, 59), now)).toBe('Yesterday')
    expect(dayLabel(at(2026, 12, 4), now)).toBe('Fri 4 Dec')
    expect(dayLabel(at(2026, 1, 2), now)).toBe('Fri 2 Jan')
    expect(dayLabel(at(2025, 12, 31), now)).toBe('Wed 31 Dec 2025')
  })
  test('Yesterday holds across a month and a year end', () => {
    expect(dayLabel(at(2026, 2, 28), at(2026, 3, 1, 8))).toBe('Yesterday')
    expect(dayLabel(at(2025, 12, 31), at(2026, 1, 1, 8))).toBe('Yesterday')
  })
  test('a time that is not a time has no day', () => {
    expect(dayKey('later')).toBe('')
    expect(dayLabel('later', now)).toBe('')
  })
  test('one line before the first row of each local day, the oldest row included', () => {
    const rows = [
      { ts: at(2026, 12, 4, 9).toISOString() }, { ts: at(2026, 12, 4, 17).toISOString() },
      { ts: at(2026, 12, 5, 8).toISOString() }, { ts: undefined },
      { ts: at(2026, 12, 6, 7).toISOString() },
    ]
    const out = withDayLines(rows, r => r.ts, now)
    expect(out.map(o => (o.kind === 'day' ? o.label : 'row'))).toEqual(['Fri 4 Dec', 'row', 'row', 'Yesterday', 'row', 'row', 'Today', 'row'])
  })
  test('midnight splits days', () => {
    const rows = [{ ts: at(2026, 12, 5, 23, 59).toISOString() }, { ts: at(2026, 12, 6, 0, 1).toISOString() }]
    expect(withDayLines(rows, r => r.ts, now).filter(o => o.kind === 'day').length).toBe(2)
  })
  test('no rows, no lines', () => {
    expect(withDayLines([], () => '', now)).toEqual([])
  })
})

describe('older pages in the page', () => {
  const L = (n: number) => ({ id: id(n), ts: '', direction: 'out' as const })
  test('an older page goes in front, once', () => {
    const r = prependPage([L(5), L(6)], [L(3), L(4), L(5)])
    expect(r.lines.map(l => l.id)).toEqual([id(3), id(4), id(5), id(6)])
    expect(r.fresh).toBe(2)
  })
  test('a page with nothing new changes nothing and says so', () => {
    const r = prependPage([L(5), L(6)], [L(5), L(6)])
    expect(r.lines.map(l => l.id)).toEqual([id(5), id(6)])
    expect(r.fresh).toBe(0)
  })
  test('more or start: after a page and after the first look', () => {
    expect(moreAfterPage(true, 10)).toBe('more')
    expect(moreAfterPage(true, 0)).toBe('start') // an older host that ignores paging
    expect(moreAfterPage(false, 10)).toBe('start')
    expect(moreAfterPage(undefined, 10)).toBe('start')
    expect(moreAfterLook(true, 100, 100)).toBe('more')
    expect(moreAfterLook(false, 100, 100)).toBe('start')
    expect(moreAfterLook(undefined, 100, 100)).toBe('more')
    expect(moreAfterLook(undefined, 40, 100)).toBe('start')
  })
})

describe('the New messages line and the jump count', () => {
  const T = (n: number, direction: 'in' | 'out' = 'out') => ({ id: id(n), direction, ts: new Date(Date.UTC(2026, 11, 6, 10, n)).toISOString() })
  const seen = new Date(Date.UTC(2026, 11, 6, 10, 3)).toISOString()
  test('it goes above the first line from the bot after the last visit', () => {
    expect(firstUnread([T(1), T(2), T(3), T(4, 'in'), T(5), T(6)], seen)).toBe(id(5))
  })
  test('nothing newer, or no last visit on record: no line', () => {
    expect(firstUnread([T(1), T(2), T(3)], seen)).toBeNull()
    expect(firstUnread([T(1), T(9)], undefined)).toBeNull()
    expect(firstUnread([], seen)).toBeNull()
  })
  test('arrivals: the bot\'s lines after the newest held; our own are not missed', () => {
    const lines = [T(1), T(2), T(3, 'in'), T(4), T(5)]
    expect(arrivals(lines, id(2)).map(l => l.id)).toEqual([id(4), id(5)])
    expect(arrivals(lines, id(5))).toEqual([])
    expect(arrivals(lines, null)).toEqual([])
    expect(arrivals(lines, 'gone')).toEqual([])
  })
  test('the jump button shows past one screen, and counts up to 99+', () => {
    expect(showsJump(300, 600)).toBe(false)
    expect(showsJump(601, 600)).toBe(true)
    expect(showsJump(900, 0)).toBe(false)
    expect([0, 1, 12, 99, 100].map(jumpCount)).toEqual(['', '1', '12', '99', '99+'])
  })
})
