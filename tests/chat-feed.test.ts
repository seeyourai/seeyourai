// The phone's message feed (commands/chat-feed.ts, commands/notify-routes.ts): only new bot→human
// lines, after a cursor, read from where the file was last read (never the whole thread), a held
// read that answers the moment a bot writes, a backfill after a restart, and only for a device
// with full access. Thread files in a throwaway home; fs.watch and the timers are the test's own,
// so nothing sleeps. The last test runs it through a real daemon, signed in with a PIN.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import { appendFileSync, mkdirSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cloneLabel, createChatFeed, FEED_HELD_SCAN_MS, FEED_RING, FEED_TEXT_CHARS, feedItemOf, parseCursor, type ChatFeed } from '../src/commands/chat-feed.ts'
import { NOTIFY_FEED_PATH, notifyRoutes } from '../src/commands/notify-routes.ts'
import { threadPath } from '../src/commands/chat.ts'
import type { RouteCtx } from '../src/commands/route-kit.ts'
import { get, signIn, withDaemon } from './fixtures/live-daemon.ts'
import { mkdtempSync } from './tmp'

let home = ''
beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'syai-feed-')) })
afterEach(() => rmSync(home, { recursive: true, force: true }))

const dirOf = (bot: string) => join(home, 'channels', bot, 'web', 'threads')
let n = 0
const line = (direction: 'in' | 'out', text: string, extra: object = {}) =>
  JSON.stringify({ direction, text, ts: new Date(Date.UTC(2026, 0, 1, 12, 0, n)).toISOString(), id: `m${++n}`, ...extra }) + '\n'
function write(bot: string, thread: string, text: string) {
  mkdirSync(dirOf(bot), { recursive: true })
  appendFileSync(join(dirOf(bot), `${thread}.jsonl`), text)
}

/** A feed with hand-driven watches and timers. */
function harness(bots = ['helperbot', 'notesbot'], modes?: () => Record<string, 'on' | 'urgent' | 'off'>) {
  const watchers = new Map<string, (name: string | null) => void>()
  const timers = new Set<{ fn: () => void; ms: number }>()
  const feed = createChatFeed({
    bots: async () => bots,
    dirOf,
    epoch: 'e1',
    watch: (dir, on) => { watchers.set(dir, on); return { close: () => watchers.delete(dir) } },
    setTimer: (fn, ms) => { const t = { fn, ms }; timers.add(t); return t },
    clearTimer: t => { timers.delete(t as { fn: () => void; ms: number }) },
    ...(modes ? { modes } : {}),
  })
  /** The file changed: what fs.watch would say. */
  const changed = (bot: string, thread: string) => watchers.get(dirOf(bot))?.(`${thread}.jsonl`)
  /** Fire the timers of exactly this length (a held read's deadline). */
  const fire = (ms: number) => { for (const t of [...timers]) if (t.ms === ms) { timers.delete(t); t.fn() } }
  return { feed, changed, fire, watchers }
}
let feeds: ChatFeed[] = []
afterEach(() => { for (const f of feeds) f.stop(); feeds = [] })
const track = <T extends { feed: ChatFeed }>(h: T) => (feeds.push(h.feed), h)

describe('feedItemOf: what is a message for the phone', () => {
  test('a bot line, its words and when', () => {
    expect(feedItemOf('helperbot', 'voice', { direction: 'out', text: 'Done: the report is ready.', id: 'a1', ts: '2026-01-01T00:00:00.000Z' }))
      .toEqual({ bot: 'helperbot', botLabel: 'helperbot', thread: 'voice', id: 'a1', ts: '2026-01-01T00:00:00.000Z', text: 'Done: the report is ready.' })
  })
  test('a clone\'s line says where its own chat is', () => {
    expect(feedItemOf('notes bot', 'i-0a1b2c3d', { direction: 'out', text: 'hi', id: 'a1', ts: '' })!.href).toBe('/bot/notes%20bot/clone/i-0a1b2c3d')
    expect('href' in feedItemOf('helperbot', 'main', { direction: 'out', text: 'hi', id: 'a1', ts: '' })!).toBe(false)
  })
  test('a clone\'s title comes from its record, only for its own agent', () => {
    mkdirSync(join(home, 'instances'), { recursive: true })
    writeFileSync(join(home, 'instances', 'i-0a1b2c3d.json'), JSON.stringify({ agent: 'helperbot', title: 'Plan the trip', task: 'Plan it.' }))
    expect(cloneLabel(home, 'helperbot', 'i-0a1b2c3d')).toBe('Plan the trip')
    expect(cloneLabel(home, 'otherbot', 'i-0a1b2c3d')).toBeUndefined()
    expect(cloneLabel(home, 'helperbot', 'i-ffffffff')).toBeUndefined()
    expect(cloneLabel(home, 'helperbot', '../i-0a1b2c3d')).toBeUndefined()
  })
  test('never the person’s own line, a reaction, an empty or undelivered line, or the app talk API’s thread', () => {
    expect(feedItemOf('helperbot', 'voice', { direction: 'in', text: 'hi', id: 'a', ts: '' })).toBeNull()
    expect(feedItemOf('helperbot', 'voice', { kind: 'reaction', direction: 'out', target: 'a', emoji: '👍', text: '', id: 'b' })).toBeNull()
    expect(feedItemOf('helperbot', 'voice', { direction: 'out', text: '   ', id: 'c' })).toBeNull()
    expect(feedItemOf('helperbot', 'voice', { direction: 'out', text: 'x', id: 'd', undelivered: true })).toBeNull()
    expect(feedItemOf('helperbot', 'app', { direction: 'out', text: 'for an app user', id: 'e' })).toBeNull()
    expect(feedItemOf('helperbot', 'voice', { direction: 'out', text: 'no id' })).toBeNull()
  })
  test('a picture: its kind, and only the caption as words', () => {
    const path = `/srv/demo/.seeyourai/channels/helperbot/web/attachments/voice-1a2b3c4d.png`
    const pic = feedItemOf('helperbot', 'voice', { direction: 'out', text: `Here it is\n[attached image: ${path}]`, id: 'p', ts: '' })
    expect(pic?.attachment).toBe('image')
    expect(pic?.text).toBe('Here it is')
    const alone = feedItemOf('helperbot', 'voice', { direction: 'out', text: `[attached image: ${path}]`, id: 'q', ts: '' })
    expect([alone?.attachment, alone?.text]).toEqual(['image', ''])
    const file = feedItemOf('helperbot', 'voice', { direction: 'out', text: `[attached file: ${path.replace('.png', '.pdf')} | notes.pdf | 20480 bytes]`, id: 'r', ts: '' })
    expect(file?.attachment).toBe('file')
  })
  test('long words are cut', () => {
    const t = feedItemOf('helperbot', 'voice', { direction: 'out', text: 'w'.repeat(5000), id: 'l', ts: '' })!.text
    expect(t.length).toBe(FEED_TEXT_CHARS)
    expect(t.endsWith('…')).toBe(true)
  })
  test('cursors', () => {
    expect(parseCursor('e1.42')).toEqual({ epoch: 'e1', seq: 42 })
    for (const bad of [null, '', 'e1', 'e1.-1', 'e 1.2', 'e1.2.3', `${'a'.repeat(40)}.1`]) expect(parseCursor(bad)).toBeNull()
  })
})

describe('the feed', () => {
  test('first read: a cursor and no history; then only new bot lines, of every bot', async () => {
    write('helperbot', 'voice', line('out', 'old reply, already seen'))
    const { feed, changed } = track(harness())
    const first = await feed.read({})
    expect(first).toEqual({ cursor: 'e1.0', items: [], reset: true })

    write('helperbot', 'voice', line('in', 'the person typed this') + line('out', 'new reply'))
    changed('helperbot', 'voice')
    write('notesbot', 'main', line('out', 'from the other bot')) // a folder made after the start: picked up by the sweep or a rescan
    await feed.scan()
    const next = await feed.read({ cursor: first.cursor })
    expect(next.items.map(i => [i.bot, i.thread, i.text])).toEqual([['helperbot', 'voice', 'new reply'], ['notesbot', 'main', 'from the other bot']])
    expect(next.cursor).toBe('e1.2')
    expect(await feed.read({ cursor: next.cursor })).toEqual({ cursor: 'e1.2', items: [] })
  })

  test('a held read answers when a bot writes, and gives up quietly at its deadline', async () => {
    write('helperbot', 'voice', '')
    const { feed, changed, fire } = track(harness())
    const { cursor } = await feed.read({})
    const held = feed.read({ cursor, waitMs: 60_000 })
    await new Promise(r => setImmediate(r))
    expect(feed.stats().waiting).toBe(1)
    write('helperbot', 'voice', line('out', 'answer'))
    changed('helperbot', 'voice')
    const r = await held
    expect(r.items.map(i => i.text)).toEqual(['answer'])

    const idle = feed.read({ cursor: r.cursor, waitMs: 45_000 })
    await new Promise(r => setImmediate(r))
    fire(45_000)
    expect(await idle).toEqual({ cursor: r.cursor, items: [] })
    expect(feed.stats().waiting).toBe(0)
  })

  test('a held read is not answered by a line its reader would not see (a muted bot): it holds on', async () => {
    write('helperbot', 'voice', '')
    write('notesbot', 'voice', '')
    const { feed, changed, fire } = track(harness(undefined, () => ({ notesbot: 'off' })))
    const { cursor } = await feed.read({})
    let answered = false
    const held = feed.read({ cursor, waitMs: 60_000 }).then(r => { answered = true; return r })
    await new Promise(r => setImmediate(r))
    write('notesbot', 'voice', line('out', 'muted, so no early answer'))
    changed('notesbot', 'voice')
    await new Promise(r => setImmediate(r))
    expect(answered).toBe(false)
    expect(feed.stats().waiting).toBe(1)
    write('helperbot', 'voice', line('out', 'this one counts'))
    changed('helperbot', 'voice')
    const r = await held
    expect(r.items.map(i => i.text)).toEqual(['this one counts'])
    expect(r.cursor).toBe('e1.2') // past the muted line too

    // Only muted lines until the deadline: one quiet empty answer at the end, the cursor past them.
    const idle = feed.read({ cursor: r.cursor, waitMs: 45_000 }).then(x => { answered = false; return x })
    await new Promise(r => setImmediate(r))
    write('notesbot', 'voice', line('out', 'still muted'))
    changed('notesbot', 'voice')
    await new Promise(r => setImmediate(r))
    expect(feed.stats().waiting).toBe(1)
    fire(45_000)
    expect(await idle).toEqual({ cursor: 'e1.3', items: [] })
    expect(feed.stats().waiting).toBe(0)
  })

  test('a held read finds a message whose file event never came, at its next look', async () => {
    write('helperbot', 'voice', '')
    const { feed, fire } = track(harness())
    const { cursor } = await feed.read({})
    const held = feed.read({ cursor, waitMs: 60_000 })
    await new Promise(r => setImmediate(r))
    write('helperbot', 'voice', line('out', 'no event for this one')) // the watch said nothing
    fire(FEED_HELD_SCAN_MS)
    expect((await held).items.map(i => i.text)).toEqual(['no event for this one'])
    expect(feed.stats().waiting).toBe(0)
  })

  test('a reader that hangs up stops waiting', async () => {
    write('helperbot', 'voice', '')
    const { feed } = track(harness())
    const { cursor } = await feed.read({})
    const ac = new AbortController()
    const held = feed.read({ cursor, waitMs: 60_000, signal: ac.signal })
    ac.abort()
    expect((await held).items).toEqual([])
    expect(feed.stats().waiting).toBe(0)
  })

  test('reads only what was appended: a long thread before the start is never read again', async () => {
    // A megabyte of bot lines from before: if the feed read the whole file, each would be an item.
    let old = ''
    while (old.length < 1024 * 1024) old += line('out', `old ${'x'.repeat(200)}`)
    write('helperbot', 'voice', old)
    const { feed, changed } = track(harness())
    const { cursor } = await feed.read({})
    write('helperbot', 'voice', line('out', 'only this'))
    changed('helperbot', 'voice')
    const r = await feed.read({ cursor })
    expect(r.items.map(i => i.text)).toEqual(['only this'])
    expect(feed.stats().items).toBe(1)
  })

  test('a line still being written waits for its end', async () => {
    write('helperbot', 'voice', '')
    const { feed, changed } = track(harness())
    const { cursor } = await feed.read({})
    const whole = line('out', 'split in two')
    write('helperbot', 'voice', whole.slice(0, 10))
    changed('helperbot', 'voice')
    expect((await feed.read({ cursor })).items).toEqual([])
    write('helperbot', 'voice', whole.slice(10))
    changed('helperbot', 'voice')
    expect((await feed.read({ cursor })).items.map(i => i.text)).toEqual(['split in two'])
  })

  test('keeps at most FEED_RING items; a reader left behind is told of the gap', async () => {
    write('helperbot', 'voice', '')
    const { feed, changed } = track(harness())
    const { cursor } = await feed.read({})
    let burst = ''
    for (let i = 0; i < FEED_RING + 50; i++) burst += line('out', `r${i}`)
    write('helperbot', 'voice', burst)
    changed('helperbot', 'voice')
    const r = await feed.read({ cursor })
    expect(feed.stats().items).toBe(FEED_RING)
    expect(r.items.length).toBe(FEED_RING)
    expect(r.gap).toBe(true)
    expect(r.items.at(-1)!.text).toBe(`r${FEED_RING + 49}`)
  })

  test('after a restart (a cursor of another epoch): the bot lines since the reader’s newest, from the end of each changed thread', async () => {
    const before = line('out', 'before')
    const since = (JSON.parse(before) as { ts: string }).ts
    write('helperbot', 'voice', before + line('out', 'missed one') + line('in', 'mine') + line('out', 'missed two'))
    write('helperbot', 'app', line('out', 'never: an app user’s thread'))
    write('notesbot', 'voice', line('out', 'old, not changed since'))
    utimesSync(join(dirOf('notesbot'), 'voice.jsonl'), new Date('2020-01-01'), new Date('2020-01-01'))
    const { feed } = track(harness())
    const r = await feed.read({ cursor: 'old.7', since })
    expect(r.reset).toBe(true)
    expect(r.items.map(i => i.text)).toEqual(['missed one', 'missed two'])
    expect(r.cursor).toBe('e1.0')
    expect((await feed.read({ cursor: 'old.7' })).items).toEqual([]) // no since: no history
  })

  test('a bot that is gone is no longer watched; the feed stops when nobody reads', async () => {
    write('helperbot', 'voice', '')
    write('notesbot', 'voice', '')
    const bots = ['helperbot', 'notesbot']
    const h = track(harness(bots))
    await h.feed.read({})
    expect(h.watchers.size).toBe(2)
    bots.pop()
    await h.feed.scan()
    h.feed.stop()
    expect(h.watchers.size).toBe(0)
    expect(h.feed.stats().running).toBe(false)
  })
})

describe('the feed with archives (a thread file that rolled into <id>.archive/)', () => {
  /** What a roll does: the live file is renamed into the archive folder, and a fresh live file takes the next line. */
  function roll(bot: string, thread: string, month: string, next: string) {
    const live = join(dirOf(bot), `${thread}.jsonl`)
    mkdirSync(join(dirOf(bot), `${thread}.archive`), { recursive: true })
    renameSync(live, join(dirOf(bot), `${thread}.archive`, `${month}.jsonl`))
    writeFileSync(live, next)
  }

  test('the archive folder is not a thread, and an old archive is never read', async () => {
    mkdirSync(join(dirOf('helperbot'), 'voice.archive'), { recursive: true })
    writeFileSync(join(dirOf('helperbot'), 'voice.archive', '2026-10.jsonl'), line('out', 'ancient'))
    write('helperbot', 'voice', line('out', 'before'))
    const { feed, changed } = track(harness())
    const { cursor } = await feed.read({})
    write('helperbot', 'voice', line('out', 'new'))
    changed('helperbot', 'voice')
    expect((await feed.read({ cursor })).items.map(i => i.text)).toEqual(['new'])
  })

  test('a roll loses nothing and repeats nothing: the rest of the old file, then the new file from its start', async () => {
    write('helperbot', 'voice', line('out', 'read before'))
    const { feed, changed } = track(harness())
    const { cursor } = await feed.read({})
    // Written to the old file, not yet seen by the feed, then the roll, then the first line of the new month.
    write('helperbot', 'voice', line('out', 'last of the old month'))
    roll('helperbot', 'voice', '2026-12', line('out', 'first of the new month'))
    changed('helperbot', 'voice')
    expect((await feed.read({ cursor })).items.map(i => i.text)).toEqual(['last of the old month', 'first of the new month'])
    const again = await feed.read({ cursor: 'e1.2' })
    expect(again.items).toEqual([])
    write('helperbot', 'voice', line('out', 'later'))
    changed('helperbot', 'voice')
    expect((await feed.read({ cursor: 'e1.2' })).items.map(i => i.text)).toEqual(['later'])
  })

  test('a replaced file with no matching archive pushes no old items', async () => {
    write('helperbot', 'voice', line('out', 'one') + line('out', 'two'))
    const { feed, changed } = track(harness())
    const { cursor } = await feed.read({})
    // Replaced by a different, shorter file: no archive holds the old inode, so it is not a roll.
    const live = join(dirOf('helperbot'), 'voice.jsonl')
    rmSync(live)
    writeFileSync(live, line('out', 'x'))
    changed('helperbot', 'voice')
    expect((await feed.read({ cursor })).items).toEqual([])
    write('helperbot', 'voice', line('out', 'after'))
    changed('helperbot', 'voice')
    expect((await feed.read({ cursor })).items.map(i => i.text)).toEqual(['after'])
  })

  test('the moment with no live file loses nothing: the rest of the old file comes from the archive once the new file appears', async () => {
    write('helperbot', 'voice', line('out', 'read before'))
    const { feed, changed } = track(harness())
    const { cursor } = await feed.read({})
    write('helperbot', 'voice', line('out', 'unread tail'))
    const live = join(dirOf('helperbot'), 'voice.jsonl')
    mkdirSync(join(dirOf('helperbot'), 'voice.archive'), { recursive: true })
    renameSync(live, join(dirOf('helperbot'), 'voice.archive', '2026-12.jsonl'))
    changed('helperbot', 'voice') // the feed looks while the live file is missing
    writeFileSync(live, line('out', 'new month'))
    changed('helperbot', 'voice')
    expect((await feed.read({ cursor })).items.map(i => i.text)).toEqual(['unread tail', 'new month'])
  })

  test('a backfill after a restart reaches into the newest archive when the live file is short', async () => {
    const old = line('out', 'in the archive')
    const since = (JSON.parse(old) as { ts: string }).ts
    write('helperbot', 'voice', old + line('out', 'also in the archive'))
    roll('helperbot', 'voice', '2026-12', line('out', 'in the live file'))
    const { feed } = track(harness())
    const r = await feed.read({ cursor: 'old.7', since })
    expect(r.items.map(i => i.text)).toEqual(['also in the archive', 'in the live file'])
  })
})

describe('GET /api/notify/feed', () => {
  const route = (feed: ChatFeed, path: string, ctx: RouteCtx = { access: 'full' }, method = 'GET') =>
    notifyRoutes(new Request(`http://127.0.0.1${path}`, { method }), new URL(`http://127.0.0.1${path}`), ctx, { feed })

  test('answers with the page; only a device with full access; GET only; other paths are not its own', async () => {
    write('helperbot', 'voice', '')
    const { feed } = track(harness())
    const r = (await route(feed, NOTIFY_FEED_PATH))!
    expect(r.status).toBe(200)
    expect(r.headers.get('cache-control')).toBe('no-store')
    expect(await r.json()).toEqual({ cursor: 'e1.0', items: [], reset: true })
    for (const access of ['login', 'host'] as const) expect((await route(feed, NOTIFY_FEED_PATH, { access }))!.status).toBe(403)
    expect((await route(feed, NOTIFY_FEED_PATH, { access: 'full' }, 'POST'))!.status).toBe(405)
    expect(await route(feed, '/api/notify/other')).toBeNull()
  })

  needs('listen').test('a real daemon: refused without a session; signed in, a held read brings the bot’s reply', async () => {
    await withDaemon({ mode: 'on', peerAccess: { allowAny: true, trustLoopback: false } }, async h => {
      expect((await get(`${h.http}${NOTIFY_FEED_PATH}`)).status).toBe(401)
      const file = threadPath(h.home, 'alphabot', 'voice')
      mkdirSync(join(file, '..'), { recursive: true })
      writeFileSync(file, line('out', 'from before: not news'))
      const c = await signIn(h.http)
      const first = (await (await get(`${h.http}${NOTIFY_FEED_PATH}`, { headers: c })).json()) as { cursor: string }
      const held = get(`${h.http}${NOTIFY_FEED_PATH}?cursor=${first.cursor}&waitMs=15000`, { headers: c })
      appendFileSync(file, line('out', 'hello from alphabot'))
      const r = (await (await held).json()) as { items: { bot: string; text: string }[] }
      expect(r.items.map(i => [i.bot, i.text])).toEqual([['alphabot', 'hello from alphabot']])
    })
  }, 30_000)
})
