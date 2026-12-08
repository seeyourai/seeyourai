// Notifications are only for what is ADDRESSED TO THE PERSON (commands/chat-feed.ts): a bot's own
// message in one of their chat threads. The Android app and web push (commands/push.ts) both read
// the same feed, so this checks the feed and then web push end to end over a real feed on a
// temporary home: a bot's reply is pushed (one sent while it handles a schedule too); a schedule's
// injection and run record, mail between bots, the person's own line, a reaction and the harness's
// own notices are not; the owner's per-bot setting (on by default, urgent only, off) is applied.
// No network, no watcher, no sleeping: the sender is a stand-in and the test scans by hand.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { appendFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as webpush from 'web-push'
import { createChatFeed, feedItemOf, isHarnessNotice, type ChatFeed } from '../src/commands/chat-feed.ts'
import { readNotifyModes, writeNotifyMode } from '../src/commands/notify-settings.ts'
import { createPush, type PushSender, type PushSubscription } from '../src/commands/push.ts'
import { mkdtempSync } from './tmp'

let home = ''
beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'syai-addressed-')) })
afterEach(() => rmSync(home, { recursive: true, force: true }))

const BOTS = ['helperbot', 'notesbot']
const dirOf = (bot: string) => join(home, 'channels', bot, 'web', 'threads')
let n = 0
const ts = () => new Date(Date.UTC(2026, 0, 1, 12, 0, ++n)).toISOString()
function line(bot: string, thread: string, rec: object) {
  mkdirSync(dirOf(bot), { recursive: true })
  appendFileSync(join(dirOf(bot), `${thread}.jsonl`), JSON.stringify({ ts: ts(), id: `m${n}`, ...rec }) + '\n')
}
const botSays = (bot: string, text: string, extra: object = {}) => line(bot, 'main', { direction: 'out', text, ...extra })

/** What else happens on a bot's computer that is NOT addressed to the person. */
function notAddressedToMe(bot: string) {
  // A schedule fires: its run record goes to the tick log, its words are injected into the session.
  mkdirSync(join(home, '.watchdog'), { recursive: true })
  appendFileSync(join(home, '.watchdog', 'tick.log'), `[2026-01-01 12:00:00] firing: morning-check (0 7 * * *) for ${bot}\n`)
  // Mail from another bot lands in its inbox.
  mkdirSync(join(home, 'mail', bot, 'inbox'), { recursive: true })
  writeFileSync(join(home, 'mail', bot, 'inbox', '1-x1.json'), JSON.stringify({ from: 'notesbot', to: bot, subject: 'hi', body: 'bot to bot', id: 'x1' }))
  // In the chat thread: the person's own line, a reaction, and the harness's own notices.
  line(bot, 'main', { direction: 'in', text: 'what is on today?' })
  line(bot, 'main', { kind: 'reaction', target: 'm1', emoji: '👍', by: 'human', text: '' })
  line(bot, 'main', { direction: 'out', text: '[See Your AI] Not delivered yet.', undelivered: 'm1' })
  line(bot, 'main', { direction: 'out', text: "[See Your AI] I couldn't match an answer to this.", unmatched: ['m1'] })
  line(bot, 'main', { direction: 'out', text: "[See Your AI] I can't tell whether this reached the bot.", unsure: ['m1'] })
  // An application's thread (the app talk API) is not this person's.
  line(bot, 'app', { direction: 'out', text: 'for the app user' })
  // An empty line.
  line(bot, 'main', { direction: 'out', text: '   ' })
}

let feeds: ChatFeed[] = []
afterEach(() => { for (const f of feeds) f.stop(); feeds = [] })
function feedOf() {
  const feed = createChatFeed({ bots: async () => BOTS, dirOf, epoch: 'e1', watch: () => null, setTimer: () => 0, clearTimer: () => {}, modes: () => readNotifyModes(home) })
  feeds.push(feed)
  return feed
}

describe('the feed: only what is addressed to the person', () => {
  test('a bot reply is an item; a schedule run, mail, the person\'s own line, a reaction and notices are not', async () => {
    const feed = feedOf()
    const { cursor } = await feed.read({})
    notAddressedToMe('helperbot')
    await feed.scan()
    expect((await feed.read({ cursor })).items).toEqual([])
    botSays('helperbot', 'Your day: two meetings.')
    await feed.scan()
    expect((await feed.read({ cursor })).items.map(i => i.text)).toEqual(['Your day: two meetings.'])
  })

  test('a reply posted while the bot handles a schedule is addressed to the person, so it notifies', async () => {
    const feed = feedOf()
    const { cursor } = await feed.read({})
    notAddressedToMe('helperbot') // the schedule fired (tick log) ...
    botSays('helperbot', 'Morning check: all fine.') // ... and the bot wrote to the person in their thread
    await feed.scan()
    expect((await feed.read({ cursor })).items.map(i => i.text)).toEqual(['Morning check: all fine.'])
  })

  test('the bot\'s words posted for it by the harness (fallback_for) are the bot talking', () => {
    expect(feedItemOf('helperbot', 'main', { direction: 'out', text: 'Here it is.', id: 'f1', ts: ts(), fallback_for: ['m1'] })?.text).toBe('Here it is.')
  })

  test('isHarnessNotice names the three notices and nothing else', () => {
    expect([isHarnessNotice({ undelivered: 'm1' }), isHarnessNotice({ unmatched: ['m1'] }), isHarnessNotice({ unsure: ['m1'] }), isHarnessNotice({})]).toEqual([true, true, true, false])
  })

  test('a backfill after a restart follows the same rule', async () => {
    const feed = feedOf()
    await feed.read({})
    notAddressedToMe('helperbot')
    botSays('helperbot', 'kept')
    const page = await feed.read({ cursor: 'old.1', since: '2026-01-01T00:00:00.000Z' })
    expect(page.reset).toBe(true)
    expect(page.items.map(i => i.text)).toEqual(['kept'])
  })
})

describe('web push over the real feed', () => {
  const sub: PushSubscription = { endpoint: 'https://push.example.com/send/a', keys: { p256dh: 'p', auth: 'a' } }
  const settle = async () => { for (let i = 0; i < 20; i++) await new Promise<void>(r => queueMicrotask(r)) }

  async function pushed(arrange: () => void) {
    const sent: { msg: { body: string; bot: string; priority?: string }; urgency?: string }[] = []
    const send: PushSender = async (_s, payload, o) => { sent.push({ msg: JSON.parse(payload), urgency: o?.urgency }); return { status: 201 } }
    const feed = feedOf()
    const push = createPush({ dir: join(home, 'push'), feed, send, makeKeys: () => webpush.generateVAPIDKeys() })
    push.subscribe(sub)
    await settle() // the pump's first read: a cursor, no history
    arrange()
    await feed.scan() // wakes the pump's held read
    await settle()
    push.stop()
    return sent
  }

  test('every bot is on by default: a reply is pushed, nothing else is', async () => {
    expect(readNotifyModes(home)).toEqual({})
    const sent = await pushed(() => { notAddressedToMe('helperbot'); botSays('helperbot', 'Done.'); botSays('notesbot', 'Saved.') })
    expect(sent.map(s => `${s.msg.bot}: ${s.msg.body}`)).toEqual(['helperbot: Done.', 'notesbot: Saved.'])
  })

  test('the per-bot setting: urgent only lets only an urgent message through, off lets none', async () => {
    writeNotifyMode(home, 'helperbot', 'urgent')
    writeNotifyMode(home, 'notesbot', 'off')
    const sent = await pushed(() => {
      botSays('helperbot', 'routine')
      botSays('helperbot', 'the door is open', { priority: 'urgent' })
      botSays('notesbot', 'anything', { priority: 'urgent' })
    })
    expect(sent.map(s => s.msg.body)).toEqual(['the door is open'])
    expect(sent[0]!.urgency).toBe('high')
    expect(sent[0]!.msg.priority).toBe('urgent')
  })

  test('a low message is still pushed (the device shows it silently), at normal urgency', async () => {
    const sent = await pushed(() => botSays('helperbot', 'fyi', { priority: 'low' }))
    expect(sent).toEqual([{ msg: expect.objectContaining({ body: 'fyi', priority: 'low' }), urgency: 'normal' }])
  })
})
