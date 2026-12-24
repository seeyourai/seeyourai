// Home (`/`): bots as a list of conversations, grouped by computer, with a "Needs you" strip
// above and a welcome when there is no bot yet. The pure parts (home-list.ts, bot-status.ts,
// chat-seen.ts), the routes they lead to, and the one field the server adds for them: each
// bot's last chat line (chat/store.ts lastChat), read from the end of the file only.

import { afterEach, describe, expect, test } from 'bun:test'
import { appendFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { threadPath } from '../src/chat/store.ts'
import { LAST_CHAT_BYTES, LAST_CHAT_CHARS, LAST_CHAT_MAX_BYTES, lastChat } from '../src/chat/last-chat.ts'
import { webRoute } from '../src/commands/web-routes.ts'
import { memoryKV } from '../packages/talk-sdk/src/browser/prefs.ts'
import { SPOKEN_SUFFIX, THREAD } from '../packages/talk-sdk/src/browser/conversation.ts'
import { BOT_STATUS, needsYouHeadline, needsYouItems, statusOf, type Verdict } from '../src/ui/bot-status.ts'
import { markSeen, NEVER_SEEN, readSeen, seedSeen, SEEN_KEY, unreadCount } from '../src/ui/chat-seen.ts'
import { byConversation, chatWhen, groupWaiting, homeGroups, lastOf, lastTs, isFirstRun, isNewBesideOthers, stewardHere, helloSteward, needsSetup, networkStats, offlineItems, phoneLink, phoneUrl, welcomeSteps, withRemembered, type HomeBot, type HomeCheck, type HomePeer } from '../src/ui/home-list.ts'
import { readOpen, writeOpen } from '../src/ui/open-state.ts'
import { botTabHref } from '../src/lib/core/bot-tabs.ts'
import type { VoiceService } from '../src/voice/voice.ts'
import { mkdtempSync } from './tmp'

// Imported by a computed name: these are browser files, outside the test tsconfig's libs.
const ui = (f: string) => import(`../src/ui/${f}`)
const { parseRoute, tabHref } = (await ui('App.tsx')) as { parseRoute(p: string): { kind: string; tab: string; botTab?: string }; tabHref(id: string): string }
// The page's own types live in api.ts, browser code this program does not load: these are the
// parts the tests use.
type BotBrief = HomeBot & { channels: string[]; emoji?: string; provider?: { name: string; error?: string }; lastChat?: { direction: 'in' | 'out'; text: string; ts: string; replies: number }; remote?: HomeBot['remote'] & { source: string } }
type BotState = Verdict
type MachineCheck = HomeCheck & { state: 'ok' | 'warn' | 'fail' | 'unknown' }
type Peer = HomePeer & { os: string; online: boolean; version: string; rttMs: number | null; hostname: string; bots: { name: string }[]; lastSeen?: string }
type Act = { source: 'web' | 'telegram' | 'mail' | 'schedule'; direction: 'in' | 'out'; text: string; ts: string; who?: string }
type RowProps = { b: BotBrief; state?: BotState | null; seenTs?: string; now: Date }
const { BotRow, rowHref, lastLine, WaitingList } = (await ui('views/HomeView.tsx')) as {
  WaitingList: (p: { items: { bot: string; host?: string; id: string; title: string; status: string; priority: string; blocks: number; updated: string }[]; peers?: { name: string; ip: string; port: number }[]; open?: boolean }) => ReactElement
  BotRow: (p: RowProps) => ReactElement
  rowHref: (b: Pick<BotBrief, 'bot' | 'remote'>) => { href?: string; why?: string }
  lastLine: (b: Pick<BotBrief, 'lastChat' | 'remote'> | (Pick<BotBrief, 'lastChat' | 'remote'> & { lastActivity?: Act })) => string
}

const T0 = Date.parse('2026-12-04T15:00:00.000Z')
const iso = (minAgo: number) => new Date(T0 - minAgo * 60_000).toISOString()

const local = (bot: string, o: Partial<BotBrief> = {}): BotBrief => ({ bot, running: true, channels: [], emoji: '', ...o })
const remote = (bot: string, host: string, reachable: boolean, seenMinAgo = 0, o: Partial<BotBrief> = {}): BotBrief =>
  ({ bot: `${bot}@${host}`, running: true, channels: [], remote: { host, bot, reachable, source: reachable ? 'fleet' : 'last-known', seenAt: iso(seenMinAgo) }, ...o })
const chat = (direction: 'in' | 'out', minAgo: number, text = 'hi', replies = direction === 'out' ? 1 : 0) => ({ direction, text, ts: iso(minAgo), replies })
const peer = (name: string, o: Partial<Peer> = {}): Peer =>
  ({ name, ip: '100.64.0.9', os: 'macOS', online: true, reachable: true, self: false, version: 'x', rttMs: 3, hostname: name, port: 4300, bots: [], ...o })
const state = (bot: string, s: BotState['state'], o: Partial<BotState> = {}): BotState => ({ bot, state: s, detail: `${bot} detail`, channels: [], ...o })

test('the agent row and Home notice show its plan limit', () => {
  const verdict = state('helperbot', 'stuck', { stuck: 'usage-limit', detail: 'Out of its Claude plan until 3:00 PM.' })
  const html = renderToStaticMarkup(createElement(BotRow, { b: local('helperbot'), state: verdict, now: new Date(T0) }))
  expect(html).toContain('Plan limit')
  expect(html).toContain(verdict.detail)
  expect(needsYouItems([verdict], b => botTabHref(b, 'settings'))).toMatchObject([{
    title: 'helperbot reached its Claude plan limit', detail: verdict.detail, tone: 'warn',
    action: { label: 'View usage', href: '/usage' },
  }])
})

// ---------------------------------------------------------------- the server's last line

describe('a bot\'s last chat line (server)', () => {
  let home = ''
  afterEach(() => { if (home) rmSync(home, { recursive: true, force: true }); home = '' })
  const write = (lines: object[]) => {
    home = mkdtempSync(join(tmpdir(), 'home-last-'))
    const f = threadPath(home, 'helperbot', THREAD)
    mkdirSync(join(f, '..'), { recursive: true })
    writeFileSync(f, lines.map(l => JSON.stringify(l)).join('\n') + '\n')
    return f
  }

  test('the newest message, and how many bot messages end the thread; reactions skipped', () => {
    write([
      { id: 'a', direction: 'in', text: 'What is on today?', ts: iso(30) },
      { id: 'b', direction: 'out', text: 'Three things.', ts: iso(29) },
      { id: 'c', direction: 'out', text: 'Also: the parcel.', ts: iso(28) },
      { kind: 'reaction', target: 'c', emoji: '👍', by: 'human', ts: iso(27) },
    ])
    expect(lastChat(home, 'helperbot', THREAD)).toEqual({ direction: 'out', text: 'Also: the parcel.', ts: iso(28), replies: 2, id: 'c' })
  })

  test('the person spoke last: no replies waiting', () => {
    write([{ id: 'a', direction: 'out', text: 'Hello', ts: iso(5) }, { id: 'b', direction: 'in', text: 'Thanks', ts: iso(1) }])
    expect(lastChat(home, 'helperbot', THREAD)).toMatchObject({ direction: 'in', text: 'Thanks', replies: 0 })
  })

  test('one clean line: the spoken suffix gone, a picture named, never a path; long words cut', () => {
    write([{ id: 'a', direction: 'in', text: `Look at this\n[attached image: /srv/x/.seeyourai/channels/helperbot/web/attachments/p1.jpg]${SPOKEN_SUFFIX}`, ts: iso(2) }])
    expect(lastChat(home, 'helperbot', THREAD)!.text).toBe('Look at this (a picture)')
    write([{ id: 'a', direction: 'out', text: 'word '.repeat(100), ts: iso(2) }])
    const t = lastChat(home, 'helperbot', THREAD)!.text
    expect(t.length).toBe(LAST_CHAT_CHARS)
    expect(t.endsWith('…')).toBe(true)
  })

  test('reads only the end of a long thread', () => {
    const f = write([{ id: 'first', direction: 'in', text: 'the very first line', ts: iso(600) }])
    for (let i = 0; i < 400; i++) appendFileSync(f, JSON.stringify({ id: `m${i}`, direction: 'out', text: 'x'.repeat(100), ts: iso(500 - i) }) + '\n')
    const last = lastChat(home, 'helperbot', THREAD)!
    expect(last.ts).toBe(iso(101))
    // Each line is ~170 bytes: the bot lines in the last LAST_CHAT_BYTES are counted, not all 400,
    // and the person's line at the top is out of reach.
    expect(last.replies).toBeLessThan(LAST_CHAT_BYTES / 150)
    expect(last.replies).toBeGreaterThan(LAST_CHAT_BYTES / 200)
  })

  test('a newest message longer than the tail is still shown: it reads further back, but never past a bound', () => {
    write([
      { id: 'a', direction: 'in', text: 'Write it all out', ts: iso(3) },
      { id: 'b', direction: 'out', text: `Here it is. ${'y'.repeat(20_000)}`, ts: iso(2) },
      { kind: 'reaction', target: 'b', emoji: '👍', by: 'human', ts: iso(1) },
    ])
    const last = lastChat(home, 'helperbot', THREAD)!
    expect(last).toMatchObject({ direction: 'out', ts: iso(2), replies: 1 })
    expect(last.text.startsWith('Here it is. yyy')).toBe(true)
    expect(last.text.length).toBe(LAST_CHAT_CHARS)
    // Longer than the bound: nothing, rather than reading the whole file.
    write([{ id: 'a', direction: 'out', text: 'z'.repeat(LAST_CHAT_MAX_BYTES + 10), ts: iso(2) }])
    expect(lastChat(home, 'helperbot', THREAD)).toBeNull()
  })

  test('no thread, an empty one, or only reactions: nothing', () => {
    home = mkdtempSync(join(tmpdir(), 'home-last-'))
    expect(lastChat(home, 'helperbot', THREAD)).toBeNull()
    write([])
    expect(lastChat(home, 'helperbot', THREAD)).toBeNull()
    write([{ kind: 'reaction', target: 'x', emoji: '👍', by: 'bot', ts: iso(1) }])
    expect(lastChat(home, 'helperbot', THREAD)).toBeNull()
  })

  test('GET /api/bots carries it to a full-access device, and never to another computer', async () => {
    write([{ id: 'a', direction: 'out', text: 'Done. I will ping you at 4:00.', ts: iso(3) }])
    const dir = join(home, 'brains', 'helperbot')
    mkdirSync(join(home, 'bots'), { recursive: true })
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${dir}\nBOT_CMD='claude'\n`)
    const voice = { availability: () => ({ transcribe: { ok: false, missing: [] }, speak: { ok: false, voices: [] } }), pending: 0, close: async () => {} } as unknown as VoiceService
    const route = webRoute({ port: 0, seeyouraiHome: home, hasSession: async () => false, voice, remotePeers: async () => [] })
    const read = async (path: string, access?: 'host') =>
      ((await (await route(new Request(`http://h${path}`), access ? { access } : undefined))!.json()) as { bots: BotBrief[] }).bots[0]!
    expect((await read('/api/bots')).lastChat).toMatchObject({ direction: 'out', text: 'Done. I will ping you at 4:00.' })
    expect(await read('/api/fleet?local=1', 'host')).not.toHaveProperty('lastChat')
    expect(await read('/api/bots?local=1', 'host')).not.toHaveProperty('lastChat')
  })
})

// ---------------------------------------------------------------- grouping and order

describe('the list, by computer', () => {
  const bots = [
    local('researchbot', { lastChat: chat('out', 120) }),
    local('homebot', { running: false }),
    local('helperbot', { lastChat: chat('out', 5) }),
    remote('buildbot', 'demo-linux', false, 90),
    remote('codebot', 'demo-mac', true),
    remote('webbot', 'demo-alpha', false, 30),
  ]
  const peers = [peer('demo-host', { self: true }), peer('demo-mac')]

  test('this computer first, then computers that answer, then those that do not, each by name', () => {
    const g = homeGroups({ bots }, peers)
    expect(g.map(x => [x.host, x.self, x.reachable])).toEqual([
      ['demo-host', true, true], ['demo-mac', false, true], ['demo-alpha', false, false], ['demo-linux', false, false],
    ])
  })
  test('inside a group: the newest conversation first, then running bots, then by name', () => {
    expect(homeGroups({ bots }, peers)[0]!.bots.map(b => b.bot)).toEqual(['helperbot', 'researchbot', 'homebot'])
    const tie = homeGroups({ bots: [local('zbot'), local('abot', { running: false }), local('mbot')] }, peers)[0]!.bots.map(b => b.bot)
    expect(tie).toEqual(['mbot', 'zbot', 'abot'])
  })
  test('before discovery answers, this computer is "this computer"; it is listed even with no bots', () => {
    const g = homeGroups({ bots: [remote('codebot', 'demo-mac', true)] }, null)
    expect(g[0]).toMatchObject({ host: 'this computer', self: true, bots: [] })
    expect(g).toHaveLength(2)
  })
  test('a computer that stopped answering keeps its bots, with when it was last seen', () => {
    const linux = homeGroups({ bots }, peers).find(x => x.host === 'demo-linux')!
    expect(linux.bots.map(b => b.bot)).toEqual(['buildbot@demo-linux'])
    expect(linux.seenAt).toBe(iso(90))
    // The host list's own word wins over a bot's.
    const fresh = homeGroups({ bots, remote: { hosts: [{ host: 'demo-linux', reachable: false, seenAt: iso(10) }] } }, peers).find(x => x.host === 'demo-linux')!
    expect(fresh.seenAt).toBe(iso(10))
  })
  test('a computer seen before and not answering stays listed, offline, with its last-known bots', () => {
    const offline = (host: string, bot: string, seenAt: string): BotBrief =>
      ({ bot: `${bot}@${host}`, running: false, channels: [], remote: { host, bot, reachable: false, source: 'last-known', seenAt } })
    const known = [
      ...peers,
      peer('demo-lab', { reachable: false, online: false, rttMs: null, lastSeen: iso(185), bots: [{ name: 'labbot' }, { name: 'testbot' }] }),
      // Already in the list from the fleet's own look: not added twice.
      peer('demo-linux', { reachable: false, online: false, rttMs: null, lastSeen: iso(200), bots: [{ name: 'buildbot' }] }),
    ]
    const g = homeGroups(withRemembered({ bots }, known, offline), known)
    const lab = g.find(x => x.host === 'demo-lab')!
    expect(lab).toMatchObject({ self: false, reachable: false, seenAt: iso(185) })
    expect(lab.bots.map(b => [b.bot, b.running])).toEqual([['labbot@demo-lab', false], ['testbot@demo-lab', false]])
    expect(g.find(x => x.host === 'demo-linux')!.bots.map(b => b.bot)).toEqual(['buildbot@demo-linux'])
    expect(g.map(x => x.host).slice(-3)).toEqual(['demo-alpha', 'demo-lab', 'demo-linux'])
    // Nothing remembered: the same list.
    const list = { bots }
    expect(withRemembered(list, peers, offline)).toBe(list)
  })
  test('first run is no bot on any computer', () => {
    expect(isFirstRun({ bots: [] })).toBe(true)
    expect(isFirstRun({ bots: [remote('codebot', 'demo-mac', true)] })).toBe(false)
  })
  test('a new computer that sees only agents on other computers still gets the welcome', () => {
    expect(isNewBesideOthers({ bots: [remote('codebot', 'demo-mac', true)] })).toBe(true)
    expect(isNewBesideOthers({ bots: [remote('codebot', 'demo-mac', true), { bot: 'helperbot' }] })).toBe(false)
    expect(isNewBesideOthers({ bots: [] })).toBe(false)
  })
})

// ---------------------------------------------------------------- status and "Needs you"

describe('one status vocabulary', () => {
  test('the status labels and their colours', () => {
    expect(Object.fromEntries(Object.entries(BOT_STATUS).map(([k, v]) => [k, `${v.word}/${v.tone}`]))).toEqual({
      online: 'Online/ok', needs: 'Needs you/err', starting: 'Starting/warn', stopped: 'Stopped/off', offline: 'Offline/off', sleeping: 'Sleeping/off', limited: 'Plan limit/warn', disabled: 'Disabled/off',
    })
    expect(statusOf({ ...local('a', { running: false }), disabled: true })).toBe('disabled')
    expect(statusOf(local('a'), state('a', 'asleep'))).toBe('sleeping')
    expect(statusOf({ ...local('a'), sleep: 'asleep' })).toBe('sleeping')
    expect(statusOf(local('a'), state('a', 'ready'))).toBe('online')
    expect(statusOf(local('a'), state('a', 'stuck'))).toBe('needs')
    expect(statusOf(local('a'), state('a', 'starting'))).toBe('starting')
    expect(statusOf(local('a'), state('a', 'stopped'))).toBe('stopped')
    expect(statusOf(local('a'), state('a', 'none'))).toBe('stopped')
  })
  test('before its verdict is read, running says it; an unreachable computer beats both', () => {
    expect(statusOf(local('a'))).toBe('online')
    expect(statusOf(local('a', { running: false }))).toBe('stopped')
    expect(statusOf(remote('b', 'demo-linux', false), state('b', 'ready'))).toBe('offline')
    expect(statusOf(remote('b', 'demo-mac', true, 0, { running: false }))).toBe('stopped')
  })
})

describe('"Needs you"', () => {
  const settings = (b: string) => botTabHref(b, 'settings')
  const deaf = state('homebot', 'stuck', {
    stuck: 'channels', detail: 'It is running, but telegram is not connected, so messages there do not reach it.',
    channels: [{ name: 'telegram', health: 'not-connected' }, { name: 'web', health: 'connected' }],
  })

  test('a stuck bot is one plain line, the verdict\'s own detail under it, and Fix opens its Settings', () => {
    const items = needsYouItems([state('helperbot', 'ready'), deaf, null, state('researchbot', 'starting')], settings)
    expect(items).toEqual([{
      key: 'bot:homebot', tone: 'err', title: "homebot can't hear Telegram",
      detail: deaf.detail, action: { label: 'Fix', href: '/bot/homebot/settings' },
    }])
  })
  test('each kind of stuck in words', () => {
    const say = (stuck: string, o: Partial<BotState> = {}) => needsYouHeadline(state('codebot', 'stuck', { stuck, ...o }))
    expect(say('channels', { channels: [{ name: 'telegram', health: 'not-connected' }, { name: 'mail', health: 'not-connected' }] })).toBe("codebot can't hear Telegram or mail")
    expect(say('channels', { channels: [{ name: 'telegram', health: 'unknown' }] })).toBe("codebot: can't tell if its channels are connected")
    expect(say('login')).toBe('codebot is not signed in to Claude')
    expect(say('claude-missing')).toBe("codebot can't find Claude Code")
    expect(say('exits')).toBe('codebot keeps stopping')
    for (const k of ['trust', 'bypass', 'dev-channels', 'mcp-approval', 'prompt']) expect(say(k)).toBe('codebot is waiting for an answer')
    expect(say('something-new')).toBe('codebot needs you')
  })
  test('several, in name order', () => {
    const items = needsYouItems([deaf, state('alphabot', 'stuck', { stuck: 'exits' })], settings)
    expect(items.map(i => i.title)).toEqual(['alphabot keeps stopping', "homebot can't hear Telegram"])
  })
  test('a computer that stopped answering: a warning, since when, whose chats wait, See → Machines', () => {
    const g = homeGroups({ bots: [remote('buildbot', 'demo-linux', false, 90), remote('codebot', 'demo-mac', true)] }, [peer('demo-host', { self: true })])
    const items = offlineItems(g, () => '01:12')
    expect(items).toEqual([{
      key: 'host:demo-linux', tone: 'warn', title: 'demo-linux is offline',
      detail: "Last seen 01:12 · buildbot can't be reached until it's back.", action: { label: 'See', href: '/machines' },
    }])
  })
})

// ---------------------------------------------------------------- rows and routes

describe('a row', () => {
  const now = new Date(T0)
  const html = (p: Omit<RowProps, 'now'>) => renderToStaticMarkup(createElement(BotRow, { ...p, now }))
  const hrefs = (h: string) => [...h.matchAll(/href="([^"]*)"/g)].map(m => m[1]!.replaceAll('&amp;', '&'))

  test("a bot opens Talk; a bot elsewhere by bot@host; an offline one, nothing", () => {
    expect(rowHref(local('helperbot'))).toEqual({ href: '/talk?bot=helperbot' })
    expect(parseRoute(rowHref(local('helperbot')).href!)).toMatchObject({ kind: 'tab', tab: 'talk' })
    // No ?mode: Talk is one view.
    expect(new URLSearchParams(rowHref(local('helperbot')).href!.split('?')[1]).has('mode')).toBe(false)
    expect(rowHref(remote('codebot', 'demo-mac', true))).toEqual({ href: '/talk?bot=codebot%40demo-mac' })
    const off = rowHref(remote('buildbot', 'demo-linux', false))
    expect(off.href).toBeUndefined()
    expect(off.why).toContain('demo-linux is not answering')
  })
  test('shows the whole name, the last line, the status word when not online, and the unread count', () => {
    const name = 'a-very-long-bot-name-that-goes-on-and-on'
    const h = html({ b: local(name, { emoji: '🏠', lastChat: chat('out', 3, 'Done. I will ping you at 4:00.', 2) }), state: state(name, 'stuck'), seenTs: iso(10) })
    expect(h).toContain(`>${name}<`)
    expect(h).toContain('Done. I will ping you at 4:00.')
    expect(h).toContain('Needs you')
    expect(h).toContain('class="unread"')
    expect(h).toMatch(/class="unread"[^>]*>2</)
    expect(h).toContain('data-status="needs"')
    expect(hrefs(h)).toEqual([`/talk?bot=${name}`])
  })
  test('online says nothing extra; the last line says who spoke', () => {
    const h = html({ b: local('helperbot', { lastChat: chat('in', 3, 'Remind me at four') }), state: state('helperbot', 'ready') })
    expect(h).not.toContain('Online')
    expect(h).toContain('You: Remind me at four')
    expect(h).toContain('data-status="online"')
  })
  test('a row says what the bot runs on hover (not in the row), and a local model that would not launch is marked broken', () => {
    const ollama = html({ b: local('codebot', { provider: { name: 'ollama' }, model: 'qwen3.5:2b' } as never) })
    expect(ollama).toMatch(/<a title="Ollama · qwen3.5:2b" class="botrow"/)
    expect(ollama).not.toContain('botrow-runs')
    expect(html({ b: local('helperbot', { observedModel: 'claude-opus-5-5', effortSetting: { level: 'high' } } as never) })).toMatch(/<a title="Claude · Opus 5.5 · high[^"]*" class="botrow"/)
    const broken = html({ b: local('codebot', { provider: { name: 'ollama', error: 'no model' } }) })
    expect(broken).toMatch(/data-variant="destructive"[^>]*>broken</)
  })
  test('no chat yet, or a bot elsewhere: a line that says so', () => {
    expect(lastLine(local('a'))).toBe('No messages yet. Say hello.')
    expect(lastLine(remote('codebot', 'demo-mac', true))).toBe('On demo-mac. Tap to chat.')
    expect(lastLine(remote('buildbot', 'demo-linux', false))).toBe('On demo-linux, which is not answering.')
    const h = html({ b: remote('buildbot', 'demo-linux', false) })
    expect(hrefs(h)).toEqual([])
    expect(h).toContain('Offline')
  })
})

describe('the address', () => {
  test('Home is `/`; the old /fleet is sent there, and anything unknown opens it', () => {
    expect(parseRoute('/')).toMatchObject({ kind: 'tab', tab: 'home' })
    expect(parseRoute('/fleet')).toMatchObject({ kind: 'moved', to: '/' })
    expect(parseRoute('/nowhere')).toMatchObject({ kind: 'tab', tab: 'home' })
    expect(tabHref('home')).toBe('/')
    expect(tabHref('machines')).toBe('/machines')
  })
})

// ---------------------------------------------------------------- unread, per device

describe('unread replies, per device', () => {
  test('the bot spoke last, after what this device saw: its replies count', () => {
    expect(unreadCount(chat('out', 1, 'x', 3), iso(10))).toBe(3)
    expect(unreadCount(chat('out', 1, 'x', 3), iso(0))).toBe(0)
    expect(unreadCount(chat('in', 1), iso(10))).toBe(0)
    expect(unreadCount(undefined, undefined)).toBe(0)
    expect(unreadCount(chat('out', 1, 'x', 2), undefined)).toBe(2)
  })
  test('the first time a device lists a bot, its chat so far counts as read', () => {
    const kv = memoryKV()
    const seen = seedSeen(kv, [local('helperbot', { lastChat: chat('out', 5) }), local('homebot')])
    expect(seen).toEqual({ helperbot: iso(5), homebot: NEVER_SEEN })
    expect(JSON.parse(kv.dump()[SEEN_KEY]!)).toEqual({ helperbot: iso(5), homebot: NEVER_SEEN })
    // Later replies are new; an existing mark is not moved by seeding.
    expect(seedSeen(kv, [local('helperbot', { lastChat: chat('out', 1) })])).toEqual({ helperbot: iso(5), homebot: NEVER_SEEN })
  })
  test('a bot listed before it had any chat: its first reply is new, not seeded as read', () => {
    const kv = memoryKV()
    seedSeen(kv, [local('homebot')])
    const first = chat('out', 1, 'Hello, I am homebot.')
    const seen = seedSeen(kv, [local('homebot', { lastChat: first })])
    expect(unreadCount(first, seen.homebot)).toBe(1)
    // A bot on another computer never carries its chat here: having none is not "no chat yet".
    expect(seedSeen(memoryKV(), [remote('awaybot', 'demo-mac', true)])).toEqual({})
  })
  test('seeing the chat moves the mark forward, never back; junk storage reads as nothing', () => {
    const kv = memoryKV({ [SEEN_KEY]: JSON.stringify({ helperbot: iso(5) }) })
    markSeen(kv, 'helperbot', iso(9))
    expect(readSeen(kv)).toEqual({ helperbot: iso(5) })
    markSeen(kv, 'helperbot', iso(1))
    expect(readSeen(kv)).toEqual({ helperbot: iso(1) })
    expect(readSeen(memoryKV({ [SEEN_KEY]: '[1,2' }))).toEqual({})
    expect(readSeen(memoryKV({ [SEEN_KEY]: '["a"]' }))).toEqual({})
  })
})

// ---------------------------------------------------------------- first run

describe('the welcome', () => {
  const check = (id: string, s: MachineCheck['state'], required = true): MachineCheck => ({ id, label: id === 'tmux' ? 'tmux' : id, required, state: s, detail: `${id} says ${s}` })
  const all = (over: Record<string, MachineCheck['state']> = {}) =>
    ['claude', 'login', 'tmux', 'bun', 'cron', 'daemon'].map(id => check(id, over[id] ?? 'ok')).concat(check('speech', 'warn', false))

  test('while the checks load: checking, and the button step is not yet "now"', () => {
    expect(welcomeSteps(null).map(s => s.state)).toEqual(['checking', 'checking', 'later', 'later'])
  })
  test('all good: two ticks, then make a bot', () => {
    const s = welcomeSteps(all())
    expect(s.map(x => [x.id, x.state])).toEqual([['machine', 'done'], ['login', 'done'], ['bot', 'now'], ['hello', 'later']])
    expect(s.map(x => x.title)).toEqual(['This computer is ready', 'Logged in to Claude', 'Make your first agent', 'Say hello'])
  })
  test('a required check failing names it; a warning or an optional one does not stop it', () => {
    const s = welcomeSteps(all({ tmux: 'fail', cron: 'fail', claude: 'warn' }))
    expect(s[0]).toMatchObject({ state: 'failed', detail: 'Not yet: tmux, cron.' })
    expect(s[2]!.state).toBe('later')
  })
  test('the guided setup is offered while a tool or the login is missing, not while loading or once ready', () => {
    expect(needsSetup(welcomeSteps(null))).toBe(false)
    expect(needsSetup(welcomeSteps(all()))).toBe(false)
    expect(needsSetup(welcomeSteps(all({ tmux: 'fail' })))).toBe(true)
    expect(needsSetup(welcomeSteps(all({ login: 'fail' })))).toBe(true)
  })
  test('signed in is the login check alone, the one the New bot page shows', () => {
    const out = welcomeSteps(all({ login: 'fail' }))
    expect(out[0]!.state).toBe('done')
    expect(out[1]).toMatchObject({ state: 'failed', detail: 'login says fail' })
    expect(welcomeSteps(all({ login: 'unknown' }))[1]!.state).toBe('failed')
  })

  test('the phone address: the page\'s own when opened from elsewhere; from loopback, this computer\'s', () => {
    const loc = (hostname: string, port = '4300') => ({ protocol: 'http:', hostname, port, origin: `http://${hostname}${port ? `:${port}` : ''}` })
    expect(phoneUrl(loc('100.64.0.1'), null)).toBe('http://100.64.0.1:4300/')
    expect(phoneUrl(loc('demo-host.local'), null)).toBe('http://demo-host.local:4300/')
    expect(phoneUrl(loc('127.0.0.1'), { ip: '100.64.0.1', port: 4300 })).toBe('http://100.64.0.1:4300/')
    expect(phoneUrl(loc('localhost', '4396'), { ip: '100.64.0.1', port: 4396 })).toBe('http://100.64.0.1:4396/')
    expect(phoneUrl(loc('127.0.0.1'), null)).toBeNull()
  })

  test('the phone link says whether voice can work: https when this computer has an address, else http', () => {
    const loc = (hostname: string, protocol = 'http:', port = '4300') => ({ protocol, hostname, port, origin: `${protocol}//${hostname}${port ? `:${port}` : ''}` })
    const secure = { ip: '100.64.0.1', port: 4300, url: 'https://demo-host.example.ts.net:4301' }
    // 1. an https address of its own: the QR and link use it (from loopback or an http page)
    expect(phoneLink(loc('127.0.0.1'), secure)).toEqual({ url: 'https://demo-host.example.ts.net:4301/', https: true })
    expect(phoneLink(loc('100.64.0.1'), secure)).toEqual({ url: 'https://demo-host.example.ts.net:4301/', https: true })
    // ... but only in the shape peer-url.ts accepts: others are dropped and http stays
    for (const bad of ['http://demo-host.example.ts.net', 'https://100.64.0.1:4301', 'https://user@demo-host.example.ts.net', 'https://demo-host.example.ts.net/path', 7, '']) {
      expect(phoneLink(loc('127.0.0.1'), { ip: '100.64.0.1', port: 4300, url: bad as string })).toEqual({ url: 'http://100.64.0.1:4300/', https: false })
    }
    // 2. none: the http link, flagged so the card says voice needs HTTPS
    expect(phoneLink(loc('127.0.0.1'), { ip: '100.64.0.1', port: 4300 })).toEqual({ url: 'http://100.64.0.1:4300/', https: false })
    expect(phoneLink(loc('demo-host.local'), null)).toEqual({ url: 'http://demo-host.local:4300/', https: false })
    expect(phoneLink(loc('127.0.0.1'), null)).toBeNull()
    // 3. the page is already https and not loopback: its own origin, as before
    expect(phoneLink(loc('demo-host.example.ts.net', 'https:', '4301'), { ip: '100.64.0.1', port: 4300 })).toEqual({ url: 'https://demo-host.example.ts.net:4301/', https: true })
    expect(phoneLink(loc('localhost', 'https:', '4301'), null)).toBeNull()
  })
})

describe('the boxes that moved to Machines', () => {
  test('computers online and bots online, all computers counted; a bot on an offline computer is not online', () => {
    const s = networkStats([peer('demo-host', { self: true }), peer('demo-mac'), peer('demo-linux', { reachable: false })],
      [local('a'), local('b', { running: false }), remote('codebot', 'demo-mac', true), remote('buildbot', 'demo-linux', false)])
    expect(s).toEqual({ computers: { up: 2, of: 3 }, bots: { up: 2, of: 4 } })
    expect(networkStats(null, null)).toEqual({ computers: null, bots: null })
  })
})

describe('the time beside a conversation', () => {
  const now = new Date(2026, 11, 4, 15, 0)
  test('yesterday, this week, and older', () => {
    expect(chatWhen(new Date(2026, 11, 3, 23, 50).toISOString(), now)).toBe('Yesterday')
    expect(chatWhen(new Date(2026, 11, 1, 9, 0).toISOString(), now)).toBe(new Date(2026, 11, 1).toLocaleDateString([], { weekday: 'short' }))
    expect(chatWhen(new Date(2026, 10, 2, 9, 0).toISOString(), now)).toBe(new Date(2026, 10, 2).toLocaleDateString([], { month: 'short', day: 'numeric' }))
    expect(chatWhen('not a time', now)).toBe('')
  })
})

// ---------------------------------------------------------------- every channel, not just web chat

describe('a row\'s last line on any channel', () => {
  const web = { direction: 'out' as const, text: 'Done, it is in the calendar.', ts: iso(300), replies: 1 }
  const tg: Act = { source: 'telegram', direction: 'in', text: 'Are we out of milk?', ts: iso(60), who: 'alex' }
  const mail: Act = { source: 'mail', direction: 'out', text: 'Re: rota', ts: iso(10), who: 'gardenbot' }
  const host = { host: 'demo-host', bot: 'weatherbot', reachable: true, seenAt: iso(1), source: 'fleet' }

  test('the newer of web chat and the other channels is the line and the time, with a channel tag', () => {
    expect(lastOf({ lastChat: web, lastActivity: tg })).toEqual({ line: 'Telegram · alex: Are we out of milk?', ts: tg.ts })
    expect(lastOf({ lastChat: web, lastActivity: mail })!.line).toBe('Mail · to gardenbot: Re: rota')
    expect(lastOf({ lastChat: web, lastActivity: { source: 'schedule', direction: 'in', text: 'Say good morning.', ts: iso(5), who: 'morning-brief' } })!.line)
      .toBe('Schedule · morning-brief: Say good morning.')
  })

  test('web chat newer than the others: no tag, as before; a tie is the web line', () => {
    expect(lastOf({ lastChat: { ...web, ts: iso(5) }, lastActivity: tg })).toEqual({ line: 'Done, it is in the calendar.', ts: iso(5) })
    expect(lastOf({ lastChat: { ...web, direction: 'in', ts: tg.ts }, lastActivity: tg })!.line).toBe('You: Done, it is in the calendar.')
  })

  test('a web-only bot reads exactly as it did; a bot with nothing has no line', () => {
    expect(lastOf({ lastChat: web })).toEqual({ line: web.text, ts: web.ts })
    expect(lastLine({ lastChat: { ...web, direction: 'in' } })).toBe('You: Done, it is in the calendar.')
    expect(lastOf({})).toBeNull()
  })

  test('a bot on another computer shows its real line when that computer sends one', () => {
    expect(lastLine({ remote: host, lastActivity: tg })).toBe('Telegram · alex: Are we out of milk?')
    expect(lastLine({ remote: host, lastActivity: { ...tg, source: 'web', direction: 'in' } })).toBe('You: Are we out of milk?')
  })

  test('an OLDER peer sends none: today\'s text stays', () => {
    expect(lastLine({ remote: host })).toBe('On demo-host. Tap to chat.')
    expect(lastLine({ remote: { ...host, reachable: false } })).toBe('On demo-host, which is not answering.')
  })

  test('the row shows the other channel\'s time, and the list orders by it', () => {
    expect(lastTs({ lastChat: { ts: web.ts }, lastActivity: { ts: tg.ts } })).toBe(tg.ts)
    expect(lastTs({ lastChat: { ts: iso(5) }, lastActivity: { ts: tg.ts } })).toBe(iso(5))
    expect(lastTs({})).toBeUndefined()
    const quiet: HomeBot = { bot: 'a', running: true, lastChat: { ts: iso(300) } }
    const onTelegram: HomeBot = { bot: 'b', running: true, lastChat: { ts: iso(900) }, lastActivity: { ts: iso(20) } }
    expect([quiet, onTelegram].sort(byConversation).map(b => b.bot)).toEqual(['b', 'a'])
    const html = renderToStaticMarkup(createElement(BotRow, { b: { bot: 'helperbot', running: true, channels: ['telegram'], lastChat: web, lastActivity: tg }, now: new Date(T0) }))
    expect(html).toContain('Telegram · alex: Are we out of milk?')
  })
})

describe('"Waiting on you"', () => {
  const item = (bot: string, id: string, title: string, o: { priority?: string; host?: string; blocks?: number } = {}) =>
    ({ bot, ...(o.host ? { host: o.host } : {}), id, title, status: 'To Do', priority: o.priority ?? 'none', blocks: o.blocks ?? 0, updated: '2026-12-03 10:00' })
  const hrefsOf = (html: string) => [...html.matchAll(/href="([^"]*)"/g)].map(m => m[1]!)
  const ids = (gs: { bot: string; host?: string; items: { id: string }[] }[]) => gs.map(g => `${g.host ? `${g.bot}@${g.host}` : g.bot}: ${g.items.map(i => i.id).join(',')}`)

  test("each row opens that task's page, not the Board", () => {
    const html = renderToStaticMarkup(createElement(WaitingList, { open: true, items: [item('alpha', 'back-100.2', 'Choose the paint'), item('beta', 'TASK 7', 'Sign the form')] }))
    expect(hrefsOf(html)).toContain('/bot/alpha/task/back-100.2')
    expect(hrefsOf(html)).toContain('/bot/beta/task/TASK%207')
    expect(html).toContain('Choose the paint')
  })
  test('one block per bot: the name once as a heading with its mark, Call and Text, the count in the header', () => {
    const html = renderToStaticMarkup(createElement(WaitingList, { open: true, items: [item('alpha', 'a1', 'One'), item('alpha', 'a2', 'Two'), item('beta', 'b1', 'Three')] }))
    expect(html.match(/data-testid="waiting-bot"/g)).toHaveLength(2)
    expect(html).not.toContain('To Do · ')
    expect(html.match(/data-testid="bot-picture"/g)).toHaveLength(2)
    expect(html).toContain('Call alpha')
    expect(html).toContain('>3<')
  })
  test('priority and blocks tags stay on the line', () => {
    const html = renderToStaticMarkup(createElement(WaitingList, { open: true, items: [item('alpha', 'a1', 'One', { priority: 'high', blocks: 2 })] }))
    expect(html).toContain('data-testid="waiting-meta"')
    expect(html).toContain('blocks 2')
  })
  test('nothing waiting: nothing drawn', () => {
    expect(renderToStaticMarkup(createElement(WaitingList, { items: [] }))).toBe('')
  })

  test('closed by default: one button with the count, aria-expanded false, no bot blocks drawn', () => {
    const html = renderToStaticMarkup(createElement(WaitingList, { items: [item('alpha', 'a1', 'One'), item('beta', 'b1', 'Three')] }))
    expect(html).toMatch(/<button[^>]*type="button"[^>]*aria-expanded="false"[^>]*aria-controls="disc-home-waiting"/)
    expect(html).toContain('Waiting on you')
    expect(html).toMatch(/data-testid="disclosure-count">2</)
    expect(html).toContain('min-h-11')
    expect(html).not.toContain('waiting-bot')
    expect(html).not.toContain('One')
  })
  test('open: aria-expanded true and the same blocks as before', () => {
    const html = renderToStaticMarkup(createElement(WaitingList, { open: true, items: [item('alpha', 'a1', 'One'), item('beta', 'b1', 'Three')] }))
    expect(html).toContain('aria-expanded="true"')
    expect(html.match(/data-testid="waiting-bot"/g)).toHaveLength(2)
  })
  test('groupWaiting: empty in, empty out', () => {
    expect(groupWaiting([])).toEqual([])
  })
  test('groupWaiting: one group per bot; inside it high, medium, low, none, ties in the order they came', () => {
    const g = groupWaiting([
      item('a', 'n1', '', { priority: 'none' }), item('a', 'l1', '', { priority: 'low' }), item('a', 'h1', '', { priority: 'high' }),
      item('a', 'm1', '', { priority: 'medium' }), item('a', 'h2', '', { priority: 'high' }), item('a', 'n2', '', { priority: 'none' }),
    ])
    expect(ids(g)).toEqual(['a: h1,h2,m1,l1,n1,n2'])
  })
  test('groupWaiting: the bot with the most urgent card first; ties go to more cards, then to the earlier one', () => {
    const g = groupWaiting([
      item('low', '1', '', { priority: 'low' }),
      item('med', '2', '', { priority: 'medium' }),
      item('high1', '3', '', { priority: 'high' }),
      item('high2', '4', '', { priority: 'high' }), item('high2', '5', '', { priority: 'none' }),
      item('high3', '6', '', { priority: 'high' }),
      item('none', '7', ''),
    ])
    expect(g.map(x => x.bot)).toEqual(['high2', 'high1', 'high3', 'med', 'low', 'none'])
  })
  test('groupWaiting: a bot on another computer is its own block, even with the same name', () => {
    const g = groupWaiting([item('same', 'a', '', { priority: 'low' }), item('same', 'b', '', { priority: 'high', host: 'demo-mac' }), item('same', 'c', '', { priority: 'low' })])
    expect(ids(g)).toEqual(['same@demo-mac: b', 'same: a,c'])
  })
  test('a bot elsewhere shows "on <computer>" and links to that computer', () => {
    const html = renderToStaticMarkup(createElement(WaitingList, { open: true, items: [item('farbot', 'x1', 'Far job', { host: 'demo-mac' })], peers: [{ name: 'demo-mac', ip: '10.0.0.7', port: 4300 }] }))
    expect(html).toContain('on demo-mac')
    expect(hrefsOf(html)).toContain('http://10.0.0.7:4300/bot/farbot/task/x1')
  })
})

type WorkBot = { bot: string; host?: string; now: { id: string; title: string }[]; queue: { id: string; title: string; position: number }[]; counts: { now: number; queue: number } }
const { WorkSections } = (await ui('components/WorkSections.tsx')) as {
  WorkSections: (p: { bots: WorkBot[]; loaded?: boolean; peers?: { name: string; ip: string; port: number; self?: boolean; reachable?: boolean }[]; named?: boolean; quiet?: boolean; timeline?: boolean; fold?: boolean; queueOpen?: boolean }) => ReactElement
}

describe('"Working on now" and "Queue"', () => {
  const bot = (name: string, now: string[], queue: string[], o: { host?: string; total?: number } = {}): WorkBot => ({
    bot: name, ...(o.host ? { host: o.host } : {}),
    now: now.map((title, i) => ({ id: `N${i}`, title })), queue: queue.map((title, i) => ({ id: `Q${i}`, title, position: i + 1 })),
    counts: { now: now.length, queue: o.total ?? queue.length },
  })
  const html = (bots: WorkBot[], more: object = {}) => renderToStaticMarkup(createElement(WorkSections, { bots, ...more }))
  const hrefs = (h: string) => [...h.matchAll(/href="([^"]*)"/g)].map(m => m[1]!)

  test('titles under their bot, the name opens its page, queue items are numbered', () => {
    const h = html([bot('helperbot', ['Write docs'], ['Fix login', 'Add tests']), bot('notesbot', [], ['Tidy notes'])])
    expect(h).toContain('href="/bot/helperbot/board"')
    expect(h).toContain('href="/activity"') // the way into the timeline
    expect(h).toContain('Write docs')
    expect(h).toMatch(/<li value="1"[^>]*><a [^>]*>Fix login<\/a><\/li><li value="2"[^>]*><a [^>]*>Add tests<\/a><\/li>/)
    expect(h).toMatch(/notesbot[\s\S]*<li value="1"/)
    // notesbot has nothing in progress, so it is not in the Now section
    expect(h.split('data-testid="work-queue"')[0]).not.toContain('notesbot')
  })
  test('every line is a link to its card\'s page', () => {
    const h = html([bot('helperbot', ['Write docs'], ['Fix login'])])
    expect(hrefs(h)).toContain('/bot/helperbot/task/N0')
    expect(hrefs(h)).toContain('/bot/helperbot/task/Q0')
    expect(h).toMatch(/<a class="wq-card[^"]*" href="\/bot\/helperbot\/task\/N0"[^>]*>Write docs<\/a>/)
  })
  test('a line with no id stays text', () => {
    const b = bot('helperbot', ['No id here'], [])
    b.now[0]!.id = ''
    const h = html([b])
    expect(h).toContain('No id here')
    expect(hrefs(h).some(x => x.includes('/task/'))).toBe(false)
  })
  test('Call opens Talk and starts the call, Text opens its chat: 44px buttons with names', () => {
    const h = html([bot('helperbot', ['Write docs'], [])])
    expect(hrefs(h)).toContain('/talk?bot=helperbot&amp;call=1')
    expect(hrefs(h)).toContain('/bot/helperbot')
    expect(h).toContain('Call helperbot')
    expect(h).toContain('Text helperbot')
    expect(h).toContain('class="reach-btn"')
  })
  test("another computer's bot is named with the computer; with its address known, its lines go to that computer's dashboard", () => {
    const peers = [{ name: 'demo-mac', ip: '10.0.0.7', port: 4300 }]
    const h = html([bot('farbot', ['Remote job'], [], { host: 'demo-mac' })], { peers })
    expect(h).toContain('on demo-mac')
    expect(hrefs(h)).toContain('http://10.0.0.7:4300/bot/farbot/task/N0')
    expect(hrefs(h)).toContain('http://10.0.0.7:4300/bot/farbot/board')
    // Talk and chat for it go through THIS dashboard, as bot@host.
    expect(hrefs(h)).toContain('/talk?bot=farbot%40demo-mac')
  })
  test("another computer's bot with no known address: text, never a made-up link", () => {
    const h = html([bot('farbot', ['Remote job'], [], { host: 'demo-mac' })])
    expect(h).toContain('on demo-mac')
    expect(hrefs(h).some(x => x.startsWith('http'))).toBe(false)
    expect(hrefs(h).some(x => x.includes('/task/'))).toBe(false)
    expect(h).toContain('Remote job')
  })
  test('a computer that is not answering has no Call or Text', () => {
    const peers = [{ name: 'demo-mac', ip: '10.0.0.7', port: 4300, reachable: false }]
    const h = html([bot('farbot', ['Remote job'], [], { host: 'demo-mac' })], { peers })
    expect(h).not.toContain('class="reach"')
  })
  test('more than shown says how many more; a title is text, not markup', () => {
    const h = html([bot('helperbot', [], ['<img src=x onerror=alert(1)>'], { total: 25 })])
    expect(h).toContain('+24 more')
    expect(h).toContain('&lt;img src=x')
    expect(h).not.toContain('<img')
  })
  test('nothing at all: one quiet line each; not loaded yet: nothing', () => {
    const h = html([])
    expect(h).toContain('Nothing in progress.')
    expect(h).toContain('Nothing queued.')
    expect(renderToStaticMarkup(createElement(WorkSections, { bots: [], loaded: false }))).toBe('')
  })
  test("on one bot's page: no name above, no timeline link, and nothing at all when it has neither", () => {
    const one = html([bot('helperbot', ['Write docs'], ['Fix login'])], { named: false, quiet: true, timeline: false })
    expect(one).toContain('Write docs')
    expect(one).not.toContain('wq-head')
    expect(one).not.toContain('/activity')
    expect(html([], { named: false, quiet: true, timeline: false })).toBe('')
  })
})

describe('Home keeps its lists whole', () => {
  const rows = (n: number, p: string) => Array.from({ length: n }, (_, i) => ({ id: `${p}${i}`, title: `${p} card ${i}`, position: i + 1 }))
  test('no cap, no button: every title sent, then "+N more" for the rest of the true count', () => {
    const b: WorkBot = { bot: 'helperbot', now: rows(1, 'N'), queue: rows(20, 'Q'), counts: { now: 1, queue: 47 } }
    const h = renderToStaticMarkup(createElement(WorkSections, { bots: [b] }))
    expect(h).toContain('Q card 19')
    expect(h).toContain('+27 more')
    expect(h).not.toContain('<button')
  })
})

describe('folded sections: counts and remembered state', () => {
  const store = () => { const m = new Map<string, string>(); return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) } }
  test('a fresh session reads closed; what was chosen is read back, per section', () => {
    const s = store()
    expect(readOpen(s, 'a')).toBe(false)
    writeOpen(s, 'a', true)
    expect(readOpen(s, 'a')).toBe(true)
    expect(readOpen(s, 'b')).toBe(false)
    writeOpen(s, 'a', false)
    expect(readOpen(s, 'a')).toBe(false)
  })
  test('no storage, or storage that throws: closed, and no error', () => {
    const bad = { getItem: () => { throw new Error('denied') }, setItem: () => { throw new Error('full') } }
    expect(readOpen(null, 'a')).toBe(false)
    expect(readOpen(bad, 'a')).toBe(false)
    expect(() => writeOpen(bad, 'a', true)).not.toThrow()
    expect(() => writeOpen(null, 'a', true)).not.toThrow()
  })
  test('Home: each bot\'s block ends with its own closed "Queued N" line; open shows only that bot\'s numbered cards; Now stays open', () => {
    const mk = (name: string, q: string[]) => ({ bot: name, now: [{ id: 'N', title: 'Doing it' }], queue: q.map((title, i) => ({ id: `Q${i}`, title, position: i + 1 })), counts: { now: 1, queue: q.length } })
    const bots = [mk('alpha', ['One', 'Two']), mk('beta', ['Three'])]
    const closed = renderToStaticMarkup(createElement(WorkSections, { bots, fold: true }))
    expect(closed).toContain('Doing it')
    expect(closed.match(/data-testid="queued-fold"/g)).toHaveLength(2)
    expect(closed.match(/aria-expanded="false"/g)).toHaveLength(2)
    expect(closed.match(/data-testid="disclosure-count">(\d)</g)).toEqual(['data-testid="disclosure-count">2<', 'data-testid="disclosure-count">1<'])
    expect(closed).not.toContain('data-testid="work-queue"')
    expect(closed).not.toContain('One')
    expect(closed).not.toContain('wq-numbered')
    // the Queued line is the last thing in the block, after its in-progress cards
    const alpha = closed.split('data-testid="work-bot"')[1]!
    expect(alpha.indexOf('Doing it')).toBeLessThan(alpha.indexOf('Queued'))
    expect(alpha).not.toContain('Three')
    const open = renderToStaticMarkup(createElement(WorkSections, { bots, fold: true, queueOpen: true }))
    expect(open.match(/aria-expanded="true"/g)).toHaveLength(2)
    expect(open.match(/wq-numbered/g)).toHaveLength(2)
    expect(open.split('data-testid="work-bot"')[1]).toContain('Two')
    expect(open.split('data-testid="work-bot"')[1]).not.toContain('Three')
    expect(open).toContain('Three')
  })
  test('Home: a bot with only queued work still has its block; a bot with none has no Queued line; a bot with neither is not shown', () => {
    const q = (name: string, n: number, now: number) => ({ bot: name, now: Array.from({ length: now }, (_, i) => ({ id: `N${i}`, title: `Doing ${i}` })), queue: Array.from({ length: n }, (_, i) => ({ id: `Q${i}`, title: `Later ${i}`, position: i + 1 })), counts: { now, queue: n } })
    const h = renderToStaticMarkup(createElement(WorkSections, { bots: [q('busybot', 0, 1), q('waitbot', 2, 0), q('idlebot', 0, 0)], fold: true }))
    const blocks = h.split('data-testid="work-bot"').slice(1)
    expect(blocks).toHaveLength(2)
    expect(blocks[0]).toContain('busybot')
    expect(blocks[0]).not.toContain('Queued')
    expect(blocks[1]).toContain('waitbot')
    expect(blocks[1]).toContain('Call waitbot')
    expect(blocks[1]).toContain('Nothing in progress.')
    expect(blocks[1]).toContain('Queued')
    expect(h).not.toContain('idlebot')
  })
  test('Home: the Queued line is remembered per bot and computer', () => {
    const b = (host?: string) => ({ bot: 'alpha', ...(host ? { host } : {}), now: [], queue: [{ id: 'Q', title: 'Later', position: 1 }], counts: { now: 0, queue: 1 } })
    const h = renderToStaticMarkup(createElement(WorkSections, { bots: [b(), b('far')], fold: true }))
    expect(h).toContain('aria-controls="disc-home-queued-here-alpha"')
    expect(h).toContain('aria-controls="disc-home-queued-far-alpha"')
  })
})


describe('a new computer with its Steward', () => {
  const steward = { bot: 'steward', maintainer: true }
  const own = { bot: 'helperbot' }
  const elsewhere = { bot: 'codebot@demo-mac', remote: { bot: 'codebot', host: 'demo-mac', reachable: true } }
  const elsewhereSteward = { ...elsewhere, maintainer: true }

  test('counts as new until the first own agent, or until the welcome is closed', () => {
    expect(isFirstRun({ bots: [steward] })).toBe(true)
    expect(isFirstRun({ bots: [steward] }, true)).toBe(false)
    expect(isFirstRun({ bots: [steward, own] })).toBe(false)
    expect(isNewBesideOthers({ bots: [steward, elsewhere] })).toBe(true)
    expect(isNewBesideOthers({ bots: [steward, elsewhere] }, true)).toBe(false)
    expect(isNewBesideOthers({ bots: [steward, own, elsewhere] })).toBe(false)
  })

  test('closing does nothing on a computer with no Steward, and another computer\'s Steward is not this one\'s', () => {
    expect(isFirstRun({ bots: [] }, true)).toBe(true)
    expect(isNewBesideOthers({ bots: [elsewhereSteward] }, true)).toBe(true)
    expect(stewardHere({ bots: [elsewhereSteward] })).toBeUndefined()
    expect(stewardHere({ bots: [steward] })).toBe(steward)
  })

  test('the last step is saying hello to the Steward, next once signed in', () => {
    const ok = [{ id: 'login', label: 'Claude login', state: 'ok', required: true, detail: '' }] as HomeCheck[]
    const steps = welcomeSteps(ok, true)
    expect(steps.map(s => s.id)).toEqual(['machine', 'login', 'hello'])
    expect(steps[2]).toMatchObject({ title: 'Say hello to your Steward', state: 'now' })
    expect(welcomeSteps([{ ...ok[0]!, state: 'fail' }] as HomeCheck[], true)[2]!.state).toBe('later')
  })

  test('one that is turned off is not offered, and does not let the welcome be closed', () => {
    const off = { ...steward, disabled: true }
    expect(stewardHere({ bots: [off] })).toBeUndefined()
    expect(isFirstRun({ bots: [off] }, true)).toBe(true)
  })

  test('not made yet: the last step still says hello to the Steward, as a button that makes it', async () => {
    const { Welcome } = (await import('../src/ui/views/HomeView.tsx' as string)) as { Welcome: (p: Record<string, unknown>) => ReactElement }
    const html = renderToStaticMarkup(createElement(Welcome, { peers: null, others: true, onClose: () => {} }))
    expect(html).toMatch(/<button[^>]*data-testid="welcome-steward"[^>]*>Say hello to your Steward/)
    expect(html).toContain('data-step="hello"')
    expect(html).not.toContain('Make your first agent')
    expect(html).not.toContain('welcome-close')
  })

  test('hello asks until the Steward is there, and goes where the missing thing is when it cannot be', async () => {
    const answers = (...rs: { maintainer: string | null; why?: string }[]) => async () => rs.shift()!
    const wait = async () => {}
    expect(await helloSteward(answers({ maintainer: null, why: 'busy' }, { maintainer: 'steward' }), wait)).toEqual({ name: 'steward' })
    expect(await helloSteward(answers({ maintainer: null, why: 'no-agents' }), wait)).toEqual({ go: '/setup' })
    expect(await helloSteward(answers({ maintainer: null, why: 'off' }), wait)).toEqual({ go: '/new' })
    await expect(helloSteward(async () => ({ maintainer: null, why: 'busy' }), wait)).rejects.toThrow('longer')
  })
})

describe('the heading of a computer', () => {
  test('says "this computer" once when that is its name too', async () => {
    const { HostHead } = (await import('../src/ui/views/HomeView.tsx' as string)) as { HostHead: (p: Record<string, unknown>) => ReactElement }
    const head = (host: string) => renderToStaticMarkup(createElement(HostHead, { g: { host, self: true, reachable: true, bots: [] }, now: new Date() }))
    expect(head('this computer').match(/this computer/g)).toHaveLength(1)
    expect(head('demo-host')).toContain('<span>this computer</span>')
  })
})
