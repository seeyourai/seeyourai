// Per-bot notification settings and message priority (commands/notify-settings.ts, chat-feed.ts,
// notify-routes.ts, the web channel's `reply { priority }`): a muted bot or a bot set to urgent
// only is skipped by the feed for every reader; a priority is stored on the chat line and carried
// to the feed; the settings can be read by any device with full access but written only by the
// owner's own signed-in session; older lines and files (no priority, no settings) mean normal / on.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createChatFeed, feedItemOf, type ChatFeed } from '../src/commands/chat-feed.ts'
import { notifyRoutes, NOTIFY_SETTINGS_PATH } from '../src/commands/notify-routes.ts'
import { notifySettingsPath, passesMode, priorityOf, readNotifyModes, writeNotifyMode } from '../src/commands/notify-settings.ts'
import { appendMessage, readThread } from '../src/commands/chat.ts'
import type { RouteCtx } from '../src/commands/route-kit.ts'
import { startChannelServer } from './channel-server.ts'
import { mkdtempSync } from './tmp'

let home = ''
beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'syai-notify-bot-')) })
afterEach(() => rmSync(home, { recursive: true, force: true }))

const dirOf = (bot: string) => join(home, 'channels', bot, 'web', 'threads')
let n = 0
function say(bot: string, text: string, extra: object = {}) {
  mkdirSync(dirOf(bot), { recursive: true })
  appendFileSync(join(dirOf(bot), 'voice.jsonl'), JSON.stringify({ direction: 'out', text, ts: new Date(Date.UTC(2026, 0, 1, 12, 0, n)).toISOString(), id: `m${++n}`, ...extra }) + '\n')
}

let feeds: ChatFeed[] = []
afterEach(() => { for (const f of feeds) f.stop(); feeds = [] })
/** A feed over three bots that reads the settings file the way the daemon's does; no watcher, `scan` by hand. */
function feedOf() {
  const feed = createChatFeed({
    bots: async () => ['helperbot', 'notesbot', 'gardenbot'], dirOf, epoch: 'e1',
    watch: () => null, setTimer: () => 0, clearTimer: () => {},
    modes: () => readNotifyModes(home),
  })
  feeds.push(feed)
  return feed
}
async function newOnes(feed: ChatFeed, cursor: string) {
  await feed.scan()
  return feed.read({ cursor })
}

describe('priority on a message', () => {
  test('priorityOf keeps low and urgent; anything else is normal', () => {
    expect([priorityOf('low'), priorityOf('urgent'), priorityOf('normal'), priorityOf(3), priorityOf(undefined)]).toEqual(['low', 'urgent', undefined, undefined, undefined])
  })
  test('the feed item carries it; a line without one has none (an older bot)', () => {
    const rec = { direction: 'out', text: 'now', ts: '2026-01-01T12:00:00.000Z', id: 'a1' }
    expect(feedItemOf('helperbot', 'voice', { ...rec, priority: 'urgent' })!.priority).toBe('urgent')
    expect(feedItemOf('helperbot', 'voice', { ...rec, priority: 'low' })!.priority).toBe('low')
    expect('priority' in feedItemOf('helperbot', 'voice', rec)!).toBe(false)
    expect('priority' in feedItemOf('helperbot', 'voice', { ...rec, priority: 'shouting' })!).toBe(false)
  })
  test('the web channel stores `priority` from reply and offers it in its tool', async () => {
    const BOT = 'helperbot'
    await appendMessage(home, BOT, 'voice', 'in', 'hello')
    const s = startChannelServer('channels/web/server.ts', { BOT_NAME: BOT, SEEYOURAI_HOME: home })
    try {
      await s.handshake()
      const tools = (await s.call('tools/list')) as { tools: { name: string; inputSchema: { properties: Record<string, unknown> } }[] }
      expect(Object.keys(tools.tools.find(t => t.name === 'reply')!.inputSchema.properties)).toContain('priority')
      const tool = (args: object) => s.call('tools/call', { name: 'reply', arguments: args }) as Promise<{ isError?: boolean }>
      expect((await tool({ thread: 'voice', text: 'the oven is on fire', priority: 'urgent' })).isError).toBeUndefined()
      await tool({ thread: 'voice', text: 'whenever', priority: 'low' })
      await tool({ thread: 'voice', text: 'fine', priority: 'normal' })
      await tool({ thread: 'voice', text: 'plain' })
      await tool({ thread: 'voice', text: 'odd', priority: 'LOUD' })
      const lines = await readThread(home, BOT, 'voice')
      const of = (t: string) => lines.find(m => m.text === t) as { priority?: string }
      expect(of('the oven is on fire').priority).toBe('urgent')
      expect(of('whenever').priority).toBe('low')
      for (const t of ['fine', 'plain', 'odd']) expect('priority' in of(t)).toBe(false)
    } finally {
      await s.stop()
    }
  })
})

describe('the settings file', () => {
  test('on is the default and is not stored; urgent and off are; a damaged file means all on', () => {
    expect(readNotifyModes(home)).toEqual({})
    writeNotifyMode(home, 'helperbot', 'off')
    writeNotifyMode(home, 'notesbot', 'urgent')
    writeNotifyMode(home, 'gardenbot', 'on')
    expect(readNotifyModes(home)).toEqual({ helperbot: 'off', notesbot: 'urgent' })
    writeNotifyMode(home, 'helperbot', 'on')
    expect(readNotifyModes(home)).toEqual({ notesbot: 'urgent' })
    writeFileSync(notifySettingsPath(home), '{ not json')
    expect(readNotifyModes(home)).toEqual({})
    writeFileSync(notifySettingsPath(home), JSON.stringify({ bots: { helperbot: 'loud', notesbot: 'off' } }))
    expect(readNotifyModes(home)).toEqual({ notesbot: 'off' })
  })
  test('what each mode lets through', () => {
    expect([passesMode('on', undefined), passesMode('on', 'low'), passesMode('on', 'urgent')]).toEqual([true, true, true])
    expect([passesMode('urgent', undefined), passesMode('urgent', 'low'), passesMode('urgent', 'urgent')]).toEqual([false, false, true])
    expect([passesMode('off', undefined), passesMode('off', 'urgent')]).toEqual([false, false])
  })
})

describe('the feed applies the settings', () => {
  test('a muted bot is skipped, urgent-only lets only urgent through, and a change is at once', async () => {
    const feed = feedOf()
    const { cursor } = await feed.read({})
    writeNotifyMode(home, 'notesbot', 'off')
    writeNotifyMode(home, 'gardenbot', 'urgent')
    say('helperbot', 'hi from helper')
    say('notesbot', 'hi from notes')
    say('gardenbot', 'plain from garden')
    say('gardenbot', 'frost tonight', { priority: 'urgent' })
    const page = await newOnes(feed, cursor)
    expect(page.items.map(i => [i.bot, i.text])).toEqual([['helperbot', 'hi from helper'], ['gardenbot', 'frost tonight']])
    // the cursor moved past what was hidden: a read after it brings nothing, and unmuting brings only what is new
    writeNotifyMode(home, 'notesbot', 'on')
    expect((await newOnes(feed, page.cursor)).items).toEqual([])
    say('notesbot', 'back on')
    expect((await newOnes(feed, page.cursor)).items.map(i => i.text)).toEqual(['back on'])
  })
  test('low priority still arrives (the app makes it silent); no settings file = everything', async () => {
    const feed = feedOf()
    const { cursor } = await feed.read({})
    say('helperbot', 'later is fine', { priority: 'low' })
    say('helperbot', 'older style line')
    const items = (await newOnes(feed, cursor)).items
    expect(items.map(i => [i.text, i.priority])).toEqual([['later is fine', 'low'], ['older style line', undefined]])
  })
  test('after a restart the backfill is filtered too', async () => {
    say('helperbot', 'earlier one')
    say('notesbot', 'earlier two')
    writeNotifyMode(home, 'notesbot', 'off')
    const feed = feedOf()
    const page = await feed.read({ cursor: 'old.1', since: '2025-12-31T00:00:00.000Z' })
    expect(page.items.map(i => i.bot)).toEqual(['helperbot'])
  })
})

describe(`GET and POST ${NOTIFY_SETTINGS_PATH}`, () => {
  const bots = async () => ['helperbot', 'notesbot', 'gardenbot']
  const call = (ctx: RouteCtx, method = 'GET', body?: unknown) => {
    const url = new URL(`http://127.0.0.1${NOTIFY_SETTINGS_PATH}`)
    return notifyRoutes(
      new Request(url.href, { method, ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body), headers: { 'content-type': 'application/json' } }) }),
      url, ctx, { feed: feedOf(), settings: { home, bots } },
    )
  }
  const owner: RouteCtx = { access: 'full', via: 'session', signIn: true }

  test('lists this computer’s bots, on by default; the owner changes one and it is kept', async () => {
    const first = (await (await call(owner))!.json()) as { bots: { bot: string; mode: string }[]; modes: string[] }
    expect(first.bots).toEqual([{ bot: 'helperbot', mode: 'on' }, { bot: 'notesbot', mode: 'on' }, { bot: 'gardenbot', mode: 'on' }])
    expect(first.modes).toEqual(['on', 'urgent', 'off'])
    const r = (await call(owner, 'POST', { bot: 'notesbot', mode: 'urgent' }))!
    expect(r.status).toBe(200)
    expect(((await r.json()) as { bots: { bot: string; mode: string }[] }).bots.find(b => b.bot === 'notesbot')!.mode).toBe('urgent')
    expect(JSON.parse(readFileSync(notifySettingsPath(home), 'utf8'))).toEqual({ bots: { notesbot: 'urgent' } })
  })
  test('a fresh install and a newly created bot start on All messages (on); a file with an explicit on reads the same', async () => {
    expect(existsSync(notifySettingsPath(home))).toBe(false)
    const fresh = (await (await call(owner))!.json()) as { bots: { mode: string }[] }
    expect(fresh.bots.every(b => b.mode === 'on')).toBe(true)
    writeFileSync(notifySettingsPath(home), JSON.stringify({ bots: { helperbot: 'on', notesbot: 'off' } }))
    expect(readNotifyModes(home)).toEqual({ notesbot: 'off' })
  })
  test('reading needs full access; writing needs the owner’s own signed-in session', async () => {
    expect((await call({ access: 'login' }))!.status).toBe(403)
    expect((await call({ access: 'host' }))!.status).toBe(403)
    const notOwner: Record<string, RouteCtx> = {
      perimeter: { access: 'full', via: 'perimeter', signIn: false },
      'session, sign-in off': { access: 'full', via: 'session', signIn: false },
      loopback: { access: 'full', via: 'loopback', signIn: true },
      host: { access: 'host', via: 'host', signIn: true },
      login: { access: 'login', via: 'login', signIn: true },
      ungated: {},
    }
    for (const [why, ctx] of Object.entries(notOwner)) {
      const r = (await call(ctx, 'POST', { bot: 'helperbot', mode: 'off' }))!
      expect([why, r.status]).toEqual([why, 403])
    }
    expect(readNotifyModes(home)).toEqual({})
    // a device with full access that is not the owner can still read
    expect((await call(notOwner.perimeter!))!.status).toBe(200)
  })
  test('refuses a bot that is not here, a mode that is not one, bad JSON, and other methods', async () => {
    expect((await call(owner, 'POST', { bot: '../etc', mode: 'off' }))!.status).toBe(404)
    expect((await call(owner, 'POST', { bot: 'strangerbot', mode: 'off' }))!.status).toBe(404)
    expect((await call(owner, 'POST', { bot: 'helperbot', mode: 'loud' }))!.status).toBe(400)
    expect((await call(owner, 'POST', 'nope'))!.status).toBe(400)
    expect((await call(owner, 'DELETE'))!.status).toBe(405)
    expect(readNotifyModes(home)).toEqual({})
  })
})
