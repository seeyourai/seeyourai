// Read on one device, gone on all (notifications/read-marks.ts and what uses it): the marks, the phone's feed, web push, the
// route, and what the page tells (ui/read-report.ts). The promise under test: a message nobody has read never loses its
// notification. Clocks and timers are the test's own; nothing sleeps, nothing is sent over a network.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { appendFileSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { RouteCtx } from '../src/access/require.ts'
import { createChatFeed, FEED_RING, splitCursor, type ChatFeed, type FeedItem, type FeedPage } from '../src/chat/feed.ts'
import { createPush, type PushSender } from '../src/notifications/push.ts'
import { NOTIFY_READ_PATH, notifyRoutes } from '../src/notifications/notify-routes.ts'
import { createReadMarks, LATE_MS, MARKS_KEPT, OWNER_READER, readMarksOf, type ReadMark, type ReadMarks } from '../src/notifications/read-marks.ts'
import { cloneKey, seedSeen, unreadByBot, unreadByClone } from '../src/ui/chat-seen.ts'
import { AT_HAND_MS, createReadReporter, isRead, RETRY_MS } from '../src/ui/read-report.ts'
import { allReadMarks } from '../src/ui/unread-glance.ts'
import { mkdtempSync } from './tmp'

let home = ''
let clock = 0
beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'syai-read-')); clock = 1_000_000 })
const feeds: ChatFeed[] = []
afterEach(() => { for (const f of feeds.splice(0)) f.stop(); rmSync(home, { recursive: true, force: true }) })

const at = (s: number) => new Date(Date.UTC(2026, 0, 1, 12, 0, s)).toISOString()
const mark = (s: number, o: Partial<ReadMark> = {}): ReadMark => ({ bot: 'helperbot', thread: 'voice', id: `m${s}`, ts: at(s), ...o })
const marksIn = (file = 'read.json') => createReadMarks(join(home, file), () => clock)
const turn = async () => { for (let i = 0; i < 5; i++) await new Promise(r => setImmediate(r)) }

describe('the marks', () => {
  test('forward only: an older one that arrives late changes nothing', () => {
    const m = marksIn()
    expect(m.move(OWNER_READER, [mark(5)])).toEqual([mark(5)])
    expect(m.move(OWNER_READER, [mark(3), mark(5)])).toEqual([])
    expect(m.of(OWNER_READER, 'helperbot', 'voice')).toEqual(mark(5))
    // Known to come later in the thread, though its time is earlier: the computer's clock was set back.
    expect(m.move(OWNER_READER, [{ ...mark(4, { id: 'later' }), after: 'm5' }])).toEqual([mark(4, { id: 'later' })])
  })
  test('covers the message and those before it in its thread; not a newer one, another thread, another agent, the same moment, an unknown time', () => {
    const m = marksIn()
    m.move(OWNER_READER, [mark(5)])
    const c = (s: number, o: Partial<ReadMark> = {}) => m.covers(OWNER_READER, mark(s, o))
    expect([c(5), c(4)]).toEqual([true, true])
    expect([c(6), c(4, { thread: 'main' }), c(4, { bot: 'notesbot' }), c(5, { id: 'other' }), c(4, { ts: '' }), m.covers('per_x', mark(4))]).toEqual([false, false, false, false, false, false])
  })
  test('a message heard well after the mark was set was not what was read, whatever time it carries', () => {
    const m = marksIn()
    m.move(OWNER_READER, [mark(5)])
    expect(m.covers(OWNER_READER, mark(4), clock + LATE_MS)).toBe(true) // the page was quicker than the feed
    expect(m.covers(OWNER_READER, mark(4), clock + LATE_MS + 1)).toBe(false)
    expect(m.covers(OWNER_READER, mark(5), clock + 60_000)).toBe(true) // the very message
  })
  test('each person\'s own, kept private over a restart, and small', () => {
    const m = marksIn()
    m.move(OWNER_READER, [mark(1)])
    m.move('per_a', [mark(9)])
    for (let i = 0; i < MARKS_KEPT + 5; i++) m.move(OWNER_READER, [mark(1, { thread: `t${i}` })])
    expect(statSync(join(home, 'read.json')).mode & 0o777).toBe(0o600)
    const again = marksIn()
    expect(again.since('per_a', -1)).toEqual([mark(9)])
    expect(again.since(OWNER_READER, -1)).toHaveLength(MARKS_KEPT)
    expect(again.of(OWNER_READER, 'helperbot', `t${MARKS_KEPT + 4}`)).toBeDefined()
    expect(again.since(OWNER_READER, again.rev())).toEqual([])
  })
  test('an unreadable file means nothing is read', () => {
    appendFileSync(join(home, 'read.json'), '{"readers":{"owner":[{"bot":1},')
    expect(marksIn().since(OWNER_READER, -1)).toEqual([])
  })
})

// ---- the feed

const dirOf = (bot: string) => join(home, 'channels', bot, 'web', 'threads')
const say = (s: number, o: { bot?: string; thread?: string; direction?: 'in' | 'out'; id?: string; ts?: string } = {}) => {
  const bot = o.bot ?? 'helperbot'
  mkdirSync(dirOf(bot), { recursive: true })
  appendFileSync(join(dirOf(bot), `${o.thread ?? 'voice'}.jsonl`), JSON.stringify({ direction: o.direction ?? 'out', text: `text ${s}`, ts: o.ts ?? at(s), id: o.id ?? `m${s}` }) + '\n')
}
function feedWith(reads: ReadMarks, epoch = 'e1') {
  const timers = new Set<{ fn: () => void; ms: number }>()
  const feed = createChatFeed({
    bots: async () => ['helperbot', 'notesbot'], dirOf, epoch, reads, watch: () => null,
    setTimer: (fn, ms) => { const t = { fn, ms }; timers.add(t); return t }, clearTimer: t => { timers.delete(t as never) },
  })
  feeds.push(feed)
  const fire = (ms: number) => { for (const t of [...timers]) if (t.ms === ms) { timers.delete(t); t.fn() } }
  return { feed, fire }
}
const ids = (p: FeedPage) => p.items.map(i => i.id)
const HOLD = 60_000

describe('the phone\'s feed', () => {
  test('a held read answers when its person reads a message elsewhere, with how far; nobody else hears of it', async () => {
    const reads = marksIn()
    const { feed, fire } = feedWith(reads)
    say(0)
    const owner = await feed.read({ reader: OWNER_READER })
    const alex = await feed.read({ reader: 'per_a' })
    say(1)
    await feed.scan()
    const got = await feed.read({ cursor: owner.cursor, reader: OWNER_READER })
    expect(ids(got)).toEqual(['m1'])
    const next = feed.read({ cursor: got.cursor, reader: OWNER_READER, waitMs: HOLD })
    let alexs: FeedPage | null = null
    const hers = feed.read({ cursor: (await feed.read({ cursor: alex.cursor, reader: 'per_a' })).cursor, reader: 'per_a', waitMs: HOLD }).then(p => { alexs = p })
    await turn()
    reads.move(OWNER_READER, [mark(1)])
    expect(await next).toEqual({ cursor: 'e1.1.1', items: [], reads: [mark(1)] })
    await turn()
    expect(alexs).toBeNull()
    fire(HOLD)
    await hers
    expect(alexs!).toEqual({ cursor: 'e1.1.1', items: [] })
  })

  test('a message that arrives while the mark is on its way, and one in another thread, are still delivered', async () => {
    const reads = marksIn()
    const { feed } = feedWith(reads)
    const { cursor } = await feed.read({ reader: OWNER_READER })
    say(1); say(2); say(1, { thread: 'main', id: 'other' }); say(1, { bot: 'notesbot', id: 'notes' })
    reads.move(OWNER_READER, [mark(1)]) // the page had only the first when it said so
    await feed.scan()
    const p = await feed.read({ cursor, reader: OWNER_READER, waitMs: HOLD })
    expect(ids(p).sort()).toEqual(['m2', 'notes', 'other'])
    expect(p.reads).toEqual([mark(1)])
  })

  test('a mark on the person\'s own line does not wake the phone; it comes with the next answer', async () => {
    const reads = marksIn()
    const { feed, fire } = feedWith(reads)
    let { cursor } = await feed.read({ reader: OWNER_READER })
    say(1); await feed.scan()
    ;({ cursor } = await feed.read({ cursor, reader: OWNER_READER }))
    reads.move(OWNER_READER, [mark(1)])
    ;({ cursor } = await feed.read({ cursor, reader: OWNER_READER, waitMs: HOLD }))
    let answered: FeedPage | null = null
    const held = feed.read({ cursor, reader: OWNER_READER, waitMs: HOLD }).then(p => { answered = p })
    await turn()
    say(2, { direction: 'in' }); await feed.scan()
    reads.move(OWNER_READER, [mark(2)])
    await turn()
    expect(answered).toBeNull()
    fire(HOLD)
    await held
    expect(answered!.reads).toEqual([mark(2)])
  })

  test('back after a time offline: what was read meanwhile is said at once, and is not delivered as new', async () => {
    const reads = marksIn()
    const { feed } = feedWith(reads)
    const { cursor } = await feed.read({ reader: OWNER_READER })
    say(1); say(2); say(3); await feed.scan()
    reads.move(OWNER_READER, [mark(2)])
    const p = await feed.read({ cursor, reader: OWNER_READER, waitMs: HOLD })
    expect([ids(p), p.reads]).toEqual([['m3'], [mark(2)]])
  })

  test('after a restart: every mark, and the messages after the mark by the order of the thread, not by the clock', async () => {
    marksIn().move(OWNER_READER, [mark(5)])
    say(4); say(5); say(3, { id: 'late' }) // written after, dated before: the clock was set back
    const { feed } = feedWith(marksIn(), 'e2')
    const p = await feed.read({ cursor: 'e1.9.9', since: at(1), reader: OWNER_READER })
    expect(p).toMatchObject({ reset: true, reads: [mark(5)] })
    expect(ids(p)).toEqual(['late'])
    expect(splitCursor(p.cursor)).toEqual({ base: 'e2.0', rev: 1 })
  })

  test('an app that does not ask gets what it always got, and an updated app starts from its old cursor', async () => {
    const reads = marksIn()
    const { feed } = feedWith(reads)
    const { cursor } = await feed.read({})
    expect(cursor).toBe('e1.0')
    say(1); await feed.scan()
    reads.move(OWNER_READER, [mark(1)])
    expect(await feed.read({ cursor })).toMatchObject({ cursor: 'e1.1', items: [{ id: 'm1' }] })
    expect((await feed.read({ cursor })).reads).toBeUndefined()
    expect(await feed.read({ cursor: 'e1.1', reader: OWNER_READER, waitMs: HOLD })).toEqual({ cursor: 'e1.1.1', items: [], reads: [mark(1)] })
  })

  test('a message dated before the mark but written later is delivered', async () => {
    const reads = marksIn()
    const { feed } = feedWith(reads)
    const { cursor } = await feed.read({ reader: OWNER_READER })
    reads.move(OWNER_READER, [mark(30)])
    clock += 60_000
    say(10); await feed.scan()
    expect(ids(await feed.read({ cursor, reader: OWNER_READER }))).toEqual(['m10'])
  })

  test('a wait costs the same however many threads there are: nothing is read of the marks that did not move', async () => {
    const reads = marksIn()
    for (let i = 0; i < MARKS_KEPT; i++) reads.move(OWNER_READER, [mark(1, { thread: `t${i}` })])
    const { feed } = feedWith(reads)
    const { cursor } = await feed.read({ reader: OWNER_READER })
    say(1); await feed.scan()
    const p = await feed.read({ cursor, reader: OWNER_READER })
    expect([p.items.length, p.reads]).toEqual([1, undefined])
    for (let i = 0; i < FEED_RING + 20; i++) say(2, { id: `x${i}` })
    await feed.scan()
    expect(feed.stats().items).toBe(FEED_RING)
  })
})

// ---- web push

function pushRig() {
  const reads = marksIn()
  const sent: { to: string; id: string; read?: { id: string } }[] = []
  let during: (() => void) | null = null
  const send: PushSender = async (sub, payload) => {
    const p = JSON.parse(payload) as { id: string; read?: { id: string } }
    sent.push({ to: sub.endpoint.split('/').at(-1)!, id: p.id, ...(p.read ? { read: { id: p.read.id } } : {}) })
    during?.(); during = null
    return { status: 201 }
  }
  const idle: ChatFeed = { read: q => new Promise(r => q.signal?.addEventListener('abort', () => r({ cursor: 'x.0', items: [] }))), scan: async () => {}, stats: () => ({ running: true, bots: 0, files: 0, items: 0, waiting: 0 }), stop() {} }
  const push = createPush({ dir: join(home, 'push'), feed: idle, send, reads, sessions: async () => ({ live: true, answers: true }), people: async () => ({ agents: ['helperbot'] }) })
  const add = (name: string, session: string, person?: string) => push.subscribe({ endpoint: `https://push.example.com/${name}`, keys: { p256dh: 'p', auth: 'a' } }, null, session, person)
  const item = (s: number, o: Partial<FeedItem> = {}): FeedItem => ({ seq: s, bot: 'helperbot', botLabel: 'helperbot', thread: 'voice', id: `m${s}`, ts: at(s), text: 'hi', ...o })
  return { reads, sent, push, add, item, whileSending: (f: () => void) => { during = f } }
}

describe('web push', () => {
  test('read elsewhere: each browser it was sent to is told once; the one that read it is not', async () => {
    const r = pushRig()
    r.add('desk', 's1'); r.add('laptop', 's2')
    await r.push.deliver(r.item(1))
    r.sent.length = 0
    r.reads.move(OWNER_READER, [mark(1)], 's1')
    await turn()
    expect(r.sent).toEqual([{ to: 'laptop', id: 'm1', read: { id: 'm1' } }])
    r.reads.move(OWNER_READER, [mark(2)])
    await turn()
    expect(r.sent).toHaveLength(1)
    r.push.stop()
  })
  test('a newer message, another thread and another person keep theirs', async () => {
    const r = pushRig()
    const per = `per_${'a'.repeat(26)}`
    r.add('desk', 's1'); r.add('phone', 's2', per)
    await r.push.deliver(r.item(1)); await r.push.deliver(r.item(2))
    await r.push.deliver(r.item(1, { thread: per, id: 'hers' }))
    r.sent.length = 0
    r.reads.move(OWNER_READER, [mark(1), mark(9, { thread: 'main' }), mark(9, { bot: 'notesbot' })])
    await turn()
    expect(r.sent).toEqual([]) // m2 is what shows
    r.reads.move(OWNER_READER, [mark(1, { thread: per, id: 'hers' })]) // the owner read the member's thread
    await turn()
    expect(r.sent.map(s => s.to)).toEqual(['desk'])
    r.push.stop()
  })
  test('already read: not sent; read while it is being sent: taken away after', async () => {
    const r = pushRig()
    r.add('desk', 's1')
    r.reads.move(OWNER_READER, [mark(1)])
    await r.push.deliver(r.item(1))
    expect(r.sent).toEqual([])
    r.whileSending(() => r.reads.move(OWNER_READER, [mark(2)]))
    await r.push.deliver(r.item(2))
    expect(r.sent).toEqual([{ to: 'desk', id: 'm2' }, { to: 'desk', id: 'm2', read: { id: 'm2' } }])
    r.push.stop()
  })
})

// ---- the route

describe('POST /api/notify/read', () => {
  const post = (marks: unknown, ctx: RouteCtx = { access: 'full', via: 'session', signIn: true, scope: 'owner' }, init: RequestInit = {}) => notifyRoutes(
    new Request(`http://127.0.0.1${NOTIFY_READ_PATH}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ marks }), ...init }),
    new URL(`http://127.0.0.1${NOTIFY_READ_PATH}`), ctx, { feed: {} as ChatFeed, settings: { home, bots: async () => ['helperbot', 'notesbot'] } }) as Promise<Response>
  const got = async (r: Promise<Response>) => ((await (await r).json()) as { marks: ReadMark[] }).marks

  test('the time is the thread\'s, whatever the device says; an unknown message, thread or agent moves nothing', async () => {
    say(1); say(2)
    expect(await got(post([{ bot: 'helperbot', thread: 'voice', id: 'm1', ts: '2099-01-01T00:00:00.000Z' }]))).toEqual([mark(1)])
    expect(await got(post([{ bot: 'helperbot', thread: 'voice', id: 'gone' }, { bot: 'nobody', thread: 'voice', id: 'm1' }, { bot: 'helperbot', thread: '../voice', id: 'm1' }, null, { bot: 'helperbot' }]))).toEqual([])
    expect(readMarksOf(home).covers(OWNER_READER, mark(2))).toBe(false)
    expect(await got(post([{ bot: 'helperbot', thread: 'voice', id: 'm2' }]))).toEqual([mark(2)])
    expect(await got(post([{ bot: 'helperbot', thread: 'voice', id: 'm1' }]))).toEqual([mark(2)]) // late: the answer has the one that stands
    expect(JSON.parse(readFileSync(join(home, 'notify-read.json'), 'utf8')).readers.owner).toEqual([mark(2)])
  })
  test('the computer\'s clock was set back: a message after the mark still moves it', async () => {
    say(30); say(10)
    await post([{ bot: 'helperbot', thread: 'voice', id: 'm30' }])
    expect(await got(post([{ bot: 'helperbot', thread: 'voice', id: 'm10' }]))).toEqual([mark(10)])
  })
  test('who may: not another computer, not a program here where sign-in is on, not a member the gate named nobody for', async () => {
    say(1)
    const one = [{ bot: 'helperbot', thread: 'voice', id: 'm1' }]
    for (const ctx of [{ access: 'host', via: 'host' }, { access: 'full', via: 'loopback', signIn: true }, { access: 'full', via: 'session', signIn: true, scope: 'member' }] as RouteCtx[]) expect((await post(one, ctx)).status).toBe(403)
    expect(readMarksOf(home).since(OWNER_READER, -1)).toEqual([])
    expect((await post(one, { access: 'full', via: 'perimeter', signIn: false })).status).toBe(200) // sign-in off: the page has no session
    expect((await post(one, undefined, { headers: { 'content-type': 'text/plain' } })).status).toBe(415)
    expect((await post('all')).status).toBe(400)
    expect((await post(Array(MARKS_KEPT + 1).fill(one[0]))).status).toBe(400)
  })
})

// ---- the page

describe('what the page tells', () => {
  function rig() {
    let now = 100_000
    const posts: string[][] = []
    let ok = true
    const r = createReadReporter({ now: () => now, post: async m => { posts.push(m.map(x => x.id)); return ok } })
    return { r, posts, pass: (ms: number) => { now += ms }, answer: (v: boolean) => { ok = v } }
  }
  test('a chat left open on a screen reads nothing: told once the person is there', async () => {
    const { r, posts, pass } = rig()
    r.used(); r.saw(mark(1)); await turn()
    expect(posts).toEqual([['m1']]) // they are there
    pass(AT_HAND_MS + 1)
    r.saw(mark(2)); r.saw(mark(3)); await turn()
    expect(posts).toHaveLength(1)
    r.used(); await turn()
    expect(posts).toEqual([['m1'], ['m3']])
    r.saw(mark(3)); r.saw(mark(2)); r.used(); await turn()
    expect(posts).toHaveLength(2)
  })
  test('a chat that was closed before anyone came back stays unread', async () => {
    const { r, posts } = rig()
    r.saw(mark(1)); r.saw(mark(1, { bot: 'notesbot', id: 'n1' })); r.left('helperbot', 'voice'); r.used(); await turn()
    expect(posts).toEqual([['n1']])
  })
  test('a send that failed is tried again, not at every move of the mouse, with the newest mark', async () => {
    const { r, posts, pass, answer } = rig()
    answer(false)
    r.used(); r.saw(mark(1)); await turn()
    r.used(); r.used(); await turn()
    expect(posts).toHaveLength(1)
    answer(true); pass(RETRY_MS)
    r.used(); r.saw(mark(2)); await turn()
    expect(posts.at(-1)).toEqual(['m2'])
  })
  test('Mark all read names each chat of this computer by its newest message', () => {
    const last = (s: number) => ({ ts: at(s), id: `m${s}` })
    expect(allReadMarks([{ bot: 'helperbot', lastChat: last(1) }, { bot: 'far@demo-linux', remote: {}, lastChat: last(2) }, { bot: 'quiet' }], [{ agent: 'helperbot', thread: 'i-0a1b2c3d', lastChat: last(3) }]))
      .toEqual([mark(1), mark(3, { thread: 'i-0a1b2c3d' })])
  })
  test('this browser\'s own notification goes only when a mark covers it', () => {
    expect(isRead({ url: '/', ...mark(1) }, [mark(1)])).toBe(true)
    for (const d of [mark(2), mark(1, { bot: 'notesbot' }), mark(0, { thread: 'main' }), { url: '/' }, null]) expect(isRead(d, [mark(1)])).toBe(false)
  })
})

describe('the unread counts use the same marks', () => {
  const kvOf = (seen: Record<string, string>) => { const m = new Map([['sya:chat-seen', JSON.stringify(seen)]]); return { get: (k: string) => m.get(k) ?? null, set: (k: string, v: string) => void m.set(k, v) } }
  const last = (s: number) => ({ direction: 'out' as const, ts: at(s), replies: 2 })
  test('read on another device: no longer unread here; the later of the two marks counts', () => {
    const count = (seen: Record<string, string>, read?: { ts: string }) => { const bots = [{ bot: 'helperbot', lastChat: last(5), ...(read ? { read } : {}) }]; return unreadByBot(bots, seedSeen(kvOf(seen), bots)) }
    expect(count({ helperbot: at(1) })).toEqual({ helperbot: 2 }) // an older server
    expect(count({ helperbot: at(1) }, { ts: at(5) })).toEqual({})
    expect(count({ helperbot: at(5) }, { ts: at(1) })).toEqual({})
    expect(count({}, { ts: at(1) })).toEqual({ helperbot: 2 }) // a new device knows what is unread
  })
  test('a clone\'s too', () => {
    const c = { id: 'i-0a1b2c3d', agent: 'helperbot', lastChat: last(5) }
    expect(unreadByClone([c], {})).toEqual({ [cloneKey('helperbot', c.id)]: 2 })
    expect(unreadByClone([{ ...c, read: { ts: at(5) } }], {})).toEqual({})
  })
})
