// The bot list: the column down the left of a wide screen (components/BotSidebar.tsx) and Home's rows
// say the same thing about a bot, in the same order (bot-list.ts), from one set of polls (shared-poll.ts).

import { askingItems } from '../src/ui/home-list.ts'
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  computerGroups, isOpenBot, lastLine, listLayout, listOrder, needYouCount, needYouText, rowFacts, rowLine, rowMark, rowWord,
  sidebarOpenFrom, switchHref, type ListBot, type RowFacts,
} from '../src/ui/bot-list.ts'
import * as sleepApi from '../src/ui/bot-list.ts'
import { stripMarkdown } from '../src/ui/chat-code.ts'
import type { Verdict } from '../src/ui/bot-status.ts'

// Browser files, imported by a computed name (outside the test tsconfig's libs).
const ui = (f: string) => import(`../src/ui/${f}`)
type Store = {
  subscribe(key: string, fn: () => Promise<unknown>, everyMs: number, l: () => void): () => void
  get(key: string): { data: unknown; error: string | null }
  reload(key: string): void
  prime(key: string, data: unknown): void
  running(): number
}
const { createPollStore, pollStore } = (await ui('shared-poll.ts')) as { createPollStore(page?: () => unknown, timers?: unknown): Store; pollStore: Store }
const { AppLayout } = (await ui('components/AppLayout.tsx')) as { AppLayout: (p: { route: Record<string, unknown>; signOut: null; children?: unknown }) => null }
const { parseRoute } = (await ui('App.tsx')) as { parseRoute(p: string): Record<string, unknown> }

const T0 = Date.parse('2026-12-02T14:53:00Z')
const iso = (minAgo: number) => new Date(T0 - minAgo * 60_000).toISOString()
const bot = (name: string, o: Partial<ListBot> = {}): ListBot => ({ bot: name, running: true, ...o })
const verdict = (name: string, state: Verdict['state']): Verdict => ({ bot: name, state, detail: '', channels: [] })
const facts = (o: Partial<RowFacts> = {}): RowFacts => ({ kind: 'online', working: false, needsYou: false, waiting: 0, nowTitle: null, ...o })

describe('what a row knows', () => {
  test('only a live blocker (a stuck verdict, a tool prompt) is "needs you"; cards waiting on you are counted but never light it; an offline bot never is', () => {
    expect(rowFacts(bot('a'), verdict('a', 'stuck'), null, null)).toMatchObject({ kind: 'needs', needsYou: true, waiting: 0 })
    expect(rowFacts(bot('a'), verdict('a', 'ready'), null, [{ bot: 'a', title: 'Pick a date' }, { bot: 'b', title: 'x' }])).toMatchObject({ kind: 'online', needsYou: false, waiting: 1 })
    expect(rowFacts(bot('a', { permissionsWaiting: 1 }), verdict('a', 'ready'), null, [])).toMatchObject({ needsYou: true, waiting: 0 })
    expect(rowFacts(bot('a'), verdict('a', 'ready'), null, [])).toMatchObject({ needsYou: false })
    const away = bot('codebot@demo-mac', { remote: { host: 'demo-mac', bot: 'codebot', reachable: false, seenAt: iso(60) } })
    expect(rowFacts(away, null, null, [{ bot: 'codebot', host: 'demo-mac', title: 'x' }])).toMatchObject({ kind: 'offline', needsYou: false, waiting: 1 })
  })

  test('a bot asking to use a tool needs you, and reads that way even though its screen says working', () => {
    const asking = rowFacts(bot('a', { permissionsWaiting: 2, working: true }), verdict('a', 'ready'), null, [])
    expect(asking).toMatchObject({ needsYou: true, asking: 2 })
    expect(rowMark({ ...asking, working: true })).toBe('needs')
    expect(rowLine(bot('a'), asking)).toBe('Asks to use a tool (2): open its chat to answer')
    // On another computer it needs you too, but the answer is given there.
    expect(rowFacts(bot('a', { permissionsWaiting: 1, remote: { host: 'demo-mac', bot: 'a', reachable: true, seenAt: iso(1) } }), null, null, [])).toMatchObject({ asking: 0, needsYou: true })
  })

  test('Home\'s strip names each bot that asks: here a link to its card, on another computer a link and no Allow', () => {
    const items = askingItems([bot('helperbot', { permissionsWaiting: 1 }), bot('quietbot'), bot('far@demo-mac', { permissionsWaiting: 1, remote: { host: 'demo-mac', bot: 'far', reachable: true, seenAt: iso(1) } })], b => `/talk?bot=${b}`)
    expect(items).toEqual([
      { key: 'ask:helperbot', tone: 'err', title: 'helperbot is asking to use a tool', detail: 'It waits for your Allow or Deny.', action: { label: 'Answer', href: '/talk?bot=helperbot' } },
      { key: 'ask:far@demo-mac', tone: 'err', title: 'far needs input on demo-mac', detail: 'It waits for an Allow or Deny, which is given on that computer.', action: { label: 'Open', href: '/talk?bot=far@demo-mac' } },
    ])
  })

  test('the card it is on comes from its own board, a bot elsewhere matched by its computer too', () => {
    const work = [
      { bot: 'helperbot', now: [{ title: 'Order new soil sensor batteries' }, { title: 'second' }] },
      { bot: 'helperbot', host: 'demo-mac', now: [{ title: 'Not this one' }] },
      { bot: 'codebot', host: 'demo-mac', now: [{ title: 'Fix the gate reminder time' }] },
      { bot: 'researchbot', now: [] },
    ]
    expect(rowFacts(bot('helperbot'), null, work, null).nowTitle).toBe('Order new soil sensor batteries')
    expect(rowFacts(bot('researchbot'), null, work, null).nowTitle).toBeNull()
    const remote = bot('codebot@demo-mac', { remote: { host: 'demo-mac', bot: 'codebot', reachable: true, seenAt: iso(1) } })
    expect(rowFacts(remote, null, work, null).nowTitle).toBe('Fix the gate reminder time')
  })

  test('working only when its host said so and it runs', () => {
    expect(rowFacts(bot('a', { working: true }), null, null, null).working).toBe(true)
    expect(rowFacts(bot('a', { working: true, running: false }), null, null, null).working).toBe(false)
    expect(rowFacts(bot('a'), null, null, null).working).toBe(false)
  })
})

describe('the one line, the word and the mark', () => {
  test('the card it is on, else its newest message, else a plain line', () => {
    const chatted = bot('a', { lastChat: { direction: 'in', text: 'Remind me at four', ts: iso(3) } })
    expect(rowLine(chatted, facts({ nowTitle: 'Plan weekend errands' }))).toBe('Plan weekend errands')
    expect(rowLine(chatted, facts())).toBe('You: Remind me at four')
    expect(rowLine(bot('a'), facts())).toBe(lastLine(bot('a')))
    expect(lastLine(bot('a'))).toBe('No messages yet. Say hello.')
  })

  test('the status word: nothing when online or when the needs-you badge says it', () => {
    expect(rowWord(facts())).toBe('')
    expect(rowWord(facts({ kind: 'needs', needsYou: true }))).toBe('')
    expect(rowWord(facts({ kind: 'stopped' }))).toBe('Stopped')
    expect(rowWord(facts({ kind: 'offline' }))).toBe('Offline')
  })

  test('the picture mark: working, then needs you, then the status', () => {
    expect(rowMark(facts({ working: true, needsYou: true }))).toBe('working')
    expect(rowMark(facts({ needsYou: true }))).toBe('needs')
    expect(rowMark(facts())).toBe('online')
    expect(rowMark(facts({ kind: 'starting' }))).toBe('starting')
    expect(rowMark(facts({ kind: 'stopped' }))).toBe('off')
  })

  test('"N need you"', () => {
    expect(needYouCount([facts({ needsYou: true }), facts(), facts({ needsYou: true })])).toBe(2)
    expect(needYouText(0)).toBe('')
    expect(needYouText(1)).toBe('1 needs you')
    expect(needYouText(2)).toBe('2 need you')
  })
})

describe('the preview line', () => {
  test('is plain text: Markdown syntax is taken off', () => {
    expect(stripMarkdown('## Garden plan for May\n\nHere is **the** plan: _water_ at [six](https://example.com/x)')).toBe('Garden plan for May Here is the plan: water at six')
    expect(stripMarkdown('- one\n- two\n1. three\n> quoted `code`')).toBe('one two three quoted code')
    expect(stripMarkdown('```ts\nlet a = 1\n```\nsnake_case_name stays')).toBe('let a = 1 snake_case_name stays')
    expect(lastLine(bot('a', { lastChat: { direction: 'out', text: '# Hi\n**done**', ts: iso(1) } }))).toBe('Hi done')
  })
})

describe('the order', () => {
  test('needs you first, then working, then the rest as given; stable inside each', () => {
    const f: Record<string, RowFacts> = {
      a: facts(), b: facts({ working: true }), c: facts({ needsYou: true }), d: facts(), e: facts({ working: true }), g: facts({ needsYou: true, working: true }),
    }
    expect(listOrder(['a', 'b', 'c', 'd', 'e', 'g'], k => f[k]!)).toEqual(['c', 'g', 'b', 'e', 'a', 'd'])
  })

  const away = (name: string, host: string, reachable = true, o: Partial<ListBot> = {}) =>
    bot(`${name}@${host}`, { remote: { host, bot: name, reachable, seenAt: iso(5) }, ...o })
  const chat = (min: number) => ({ lastChat: { direction: 'out' as const, text: 'x', ts: iso(min) } })
  const SELF = [{ name: 'demo-host', self: true }]

  test('by computer: this one first, then those that answer, then those that do not; the lead in its place', () => {
    const list = [
      away('oldbot', 'demo-attic', false, chat(2)), away('codebot', 'demo-mac', true, chat(1)), away('buildbot', 'demo-linux', true, chat(20)),
      bot('helperbot', chat(50)), bot('gardenbot', { ...chat(10), lead: true }), bot('tripbot', chat(5)), away('testbot', 'demo-linux', true, chat(9)),
    ]
    const names = (f: (b: ListBot) => RowFacts) => computerGroups({ bots: list }, SELF, f).map(g => [g.host, ...g.bots.map(b => b.bot)])
    expect(names(() => facts())).toEqual([
      ['demo-host', 'tripbot', 'gardenbot', 'helperbot'],
      ['demo-linux', 'testbot@demo-linux', 'buildbot@demo-linux'],
      ['demo-mac', 'codebot@demo-mac'],
      ['demo-attic', 'oldbot@demo-attic'],
    ])
    // Needs you goes first inside its own computer, never above this computer's agents.
    expect(names(b => facts({ needsYou: b.bot === 'buildbot@demo-linux' }))[1]).toEqual(['demo-linux', 'buildbot@demo-linux', 'testbot@demo-linux'])
  })

  describe('the list laid out', () => {
    const DAY = 24 * 60
    const kindOf = (b: ListBot): RowFacts => rowFacts(b, null, null, null)
    const lay = (bots: ListBot[], o: Partial<Parameters<typeof listLayout<ListBot>>[1]> = {}) =>
      listLayout(computerGroups({ bots }, SELF, kindOf), { factsOf: kindOf, unreadOf: () => 0, now: T0, ...o })
    const ids = (bots: ListBot[]) => bots.map(b => b.bot)
    const own = [bot('helperbot', chat(3)), bot('notesbot', chat(9 * DAY)), bot('kitebot', { running: false })]
    const steward = bot('steward', { maintainer: true, ...chat(1) })

    test('one computer: its awake, sleeping and stopped agents, and no other group', () => {
      const l = lay(own)
      expect([ids(l.here.awake), ids(l.here.sleeping), ids(l.here.stopped)]).toEqual([['helperbot'], ['notesbot'], ['kitebot']])
      expect(l.others).toEqual([])
      expect(l.newHere).toBe(false)
      // New, and alone: nothing changes for it.
      expect(lay([steward]).newHere).toBe(false)
    })

    test('two computers: each folds its own sleeping and stopped agents, never mixed', () => {
      const l = lay([...own, away('codebot', 'demo-mac', true, chat(1)), away('photobot', 'demo-mac', true, chat(12 * DAY)), away('demobot', 'demo-mac', true, { running: false })])
      expect([ids(l.here.awake), ids(l.here.sleeping), ids(l.here.stopped)]).toEqual([['helperbot'], ['notesbot'], ['kitebot']])
      const [mac] = l.others
      expect([ids(mac!.awake), ids(mac!.sleeping), ids(mac!.stopped)]).toEqual([['codebot@demo-mac'], ['photobot@demo-mac'], ['demobot@demo-mac']])
      expect(mac).toMatchObject({ host: 'demo-mac', open: true, trouble: '', count: 3, needs: 0, unread: 0 })
    })

    test('only a Steward here: it stands alone at the top and the others start closed, until one is opened', () => {
      const bots = [steward, away('codebot', 'demo-mac', true, chat(1)), away('buildbot', 'demo-linux', true, chat(1))]
      const l = lay(bots)
      expect(l.newHere).toBe(true)
      expect(ids(l.here.awake)).toEqual(['steward'])
      expect(l.others.map(c => [c.host, c.open])).toEqual([['demo-linux', false], ['demo-mac', false]])
      expect(lay(bots, { chosen: h => h === 'demo-mac' ? true : null }).others.map(c => c.open)).toEqual([false, true])
      // Not made yet: still new.
      expect(lay(bots.slice(1)).newHere).toBe(true)
    })

    test('a closed group counts what it hides: unread (also of a stopped agent) and agents that need you', () => {
      const asks = away('steward', 'demo-mac', true, { workerSteward: 'ready', permissionsWaiting: 1, ...chat(1) })
      const bots = [...own, asks, away('codebot', 'demo-mac', true, chat(1)), away('demobot', 'demo-mac', true, { running: false })]
      const unreadOf = (b: ListBot) => ({ 'codebot@demo-mac': 2, 'demobot@demo-mac': 3 })[b.bot] ?? 0
      const [mac] = lay(bots, { unreadOf, chosen: () => false }).others
      expect(mac).toMatchObject({ open: false, unread: 5, needs: 1, count: 3, kept: [] })
      expect(ids(mac!.stewards)).toEqual(['steward@demo-mac'])
    })

    test('the open agent stays in sight in a closed group, on its page or on Talk, and is not counted as hidden', () => {
      const bots = [...own, away('codebot', 'demo-mac', true, chat(1)), away('photobot', 'demo-mac', true, chat(12 * DAY))]
      for (const route of [{ kind: 'tab', talk: 'photobot@demo-mac' }, { kind: 'bot', bot: 'photobot@demo-mac' }]) {
        const [mac] = lay(bots, { isOpen: b => isOpenBot(b, route), unreadOf: b => b.remote ? 1 : 0, chosen: () => false }).others
        expect(ids(mac!.kept)).toEqual(['photobot@demo-mac'])
        expect(mac!.unread).toBe(1)
      }
    })

    test('a computer that cannot be reached says so, is closed until opened, and calls none of its agents stopped', () => {
      const down = [away('codebot', 'demo-mac', false, { running: false }), away('photobot', 'demo-mac', false, { running: false })]
      expect(lay([...own, ...down]).others[0]).toMatchObject({ trouble: 'offline', open: false, sleeping: [], stopped: [], count: 2 })
      expect(ids(lay([...own, ...down]).others[0]!.awake)).toEqual(['codebot@demo-mac', 'photobot@demo-mac'])
      // Its Steward answers over its own connection: the computer is not offline, its agents are not answering.
      const up = away('steward', 'demo-mac', true, { workerSteward: 'ready' })
      expect(lay([...own, ...down, up]).others[0]).toMatchObject({ trouble: 'agents not answering', open: true })
    })

    test('two computers of one name: one group, every agent once; the name of this computer too is told apart', () => {
      const l = lay([...own, away('codebot', 'demo-mac', false, { running: false }), away('codebot', 'demo-mac', true, chat(1)), away('buildbot', 'Demo-Mac', true, chat(2)), away('tripbot', 'demo-host', true, chat(1))])
      expect(l.others.map(c => c.host.toLowerCase())).toEqual(['demo-host', 'demo-mac'])
      const mac = l.others[1]!
      expect([...mac.awake, ...mac.sleeping, ...mac.stopped].map(b => [b.bot, b.remote!.reachable])).toEqual([['codebot@demo-mac', true], ['buildbot@Demo-Mac', true]])
      expect(ids(l.here.awake)).toEqual(['helperbot'])
    })
  })
})

describe('where a row goes', () => {
  test("the bot's page, on the tab open now when a bot page is open, else its Chat; a bot elsewhere as Home's row", () => {
    expect(switchHref(bot('researchbot'), { kind: 'bot', bot: 'helperbot', botTab: 'board' })).toBe('/bot/researchbot/board')
    expect(switchHref(bot('researchbot'), { kind: 'tab' })).toBe('/bot/researchbot')
    expect(switchHref(bot('researchbot'), { kind: 'task', bot: 'helperbot' })).toBe('/bot/researchbot')
    expect(switchHref(bot('codebot@demo-mac', { remote: { host: 'demo-mac', bot: 'codebot', reachable: true, seenAt: iso(1) } }), { kind: 'tab' })).toBe('/talk?bot=codebot%40demo-mac')
    expect(switchHref(bot('codebot@demo-mac', { remote: { host: 'demo-mac', bot: 'codebot', reachable: false, seenAt: iso(1) } }), { kind: 'tab' })).toBeUndefined()
  })

  test('the open bot is the one whose page or card is shown', () => {
    expect(isOpenBot(bot('helperbot'), { kind: 'bot', bot: 'helperbot' })).toBe(true)
    expect(isOpenBot(bot('helperbot'), { kind: 'task', bot: 'helperbot' })).toBe(true)
    expect(isOpenBot(bot('helperbot'), { kind: 'bot', bot: 'researchbot' })).toBe(false)
    expect(isOpenBot(bot('helperbot'), { kind: 'tab' })).toBe(false)
  })

  test('folded is remembered in shadcn\'s cookie; open unless it says false', () => {
    expect(sidebarOpenFrom('')).toBe(true)
    expect(sidebarOpenFrom('a=1; sidebar_state=false')).toBe(false)
    expect(sidebarOpenFrom('sidebar_state=true; a=1')).toBe(true)
    expect(sidebarOpenFrom('not_sidebar_state=false')).toBe(true)
  })
})

describe('one poll per endpoint', () => {
  // A page that is always visible, and timers that run only when told.
  const fake = () => {
    const ticks: (() => void)[] = []
    return { ticks, timers: { setInterval: (fn: () => void) => { ticks.push(fn); return ticks.length - 1 }, clearInterval: (h: unknown) => { ticks[h as number] = () => {} } } }
  }
  const flush = () => new Promise<void>(r => queueMicrotask(() => queueMicrotask(r)))

  test('two readers of one key share one poll; the last one gone stops it, and the value stays', async () => {
    const { ticks, timers } = fake()
    const store = createPollStore(undefined, timers)
    let calls = 0
    const fn = async () => ++calls
    const seen: number[] = []
    const stopA = store.subscribe('bots', fn, 15_000, () => seen.push(1))
    const stopB = store.subscribe('bots', fn, 15_000, () => seen.push(2))
    expect(calls).toBe(1)
    expect(store.running()).toBe(1)
    await flush()
    expect(store.get('bots').data).toBe(1)
    expect(seen.sort()).toEqual([1, 2])
    ticks[0]!()
    await flush()
    expect(calls).toBe(2)
    stopA()
    expect(store.running()).toBe(1)
    stopB()
    expect(store.running()).toBe(0)
    expect(store.get('bots').data).toBe(2)
  })

  test('a slow answer is not asked for again behind itself; a failure keeps the last value and says why', async () => {
    const { ticks, timers } = fake()
    const store = createPollStore(undefined, timers)
    let calls = 0
    let release: (v: number) => void = () => {}
    const stop = store.subscribe('x', () => { calls++; return new Promise<number>(r => { release = r }) }, 1000, () => {})
    ticks[0]!()
    expect(calls).toBe(1)
    release(7)
    await flush()
    expect(store.get('x').data).toBe(7)
    stop()
    const stop2 = store.subscribe('y', async () => { throw new Error('offline') }, 1000, () => {})
    await flush()
    expect(store.get('y')).toMatchObject({ data: null, error: 'offline' })
    stop2()
  })

  test('a failed read keeps the last value, says why, and is asked again soon (not only on the next interval); a good read clears the error', async () => {
    const ticks: (() => void)[] = []
    const later: { fn: () => void; ms: number }[] = []
    const timers = {
      setInterval: (fn: () => void) => { ticks.push(fn); return ticks.length - 1 }, clearInterval: () => {},
      setTimeout: (fn: () => void, ms: number) => { later.push({ fn, ms }); return later.length - 1 }, clearTimeout: () => {},
    }
    const store = createPollStore(undefined, timers)
    let fail = false
    let calls = 0
    const stop = store.subscribe('clones', async () => { calls++; if (fail) throw new Error('HTTP 500'); return { instances: [{ id: 'i-0123abcd' }] } }, 60_000, () => {})
    await flush()
    expect(store.get('clones')).toMatchObject({ data: { instances: [{ id: 'i-0123abcd' }] }, error: null })
    fail = true
    ticks[0]!()
    await flush(); await flush()
    // The list it had stays; the error is said; a retry is set well before the 60 s interval.
    expect(store.get('clones')).toMatchObject({ data: { instances: [{ id: 'i-0123abcd' }] }, error: 'HTTP 500' })
    expect(later.length).toBe(1)
    expect(later[0]!.ms).toBeLessThan(60_000)
    fail = false
    later[0]!.fn()
    await flush(); await flush()
    expect(calls).toBe(3)
    expect(store.get('clones').error).toBeNull()
    stop()
  })
})

describe('the column, drawn', () => {
  const bots = [
    { bot: 'helperbot', running: true, channels: [], emoji: '🧭', working: true, lastChat: { direction: 'out', text: 'On it.', ts: iso(2), replies: 1 } },
    { bot: 'researchbot', running: true, channels: [], emoji: '🔎', lastChat: { direction: 'out', text: 'Here are three kits.', ts: iso(1), replies: 1 } },
    { bot: 'gardenbot', running: true, channels: [], emoji: '🌱', permissionsWaiting: 1, lastChat: { direction: 'in', text: 'Water at six', ts: iso(30), replies: 0 } },
  ]
  const prime = () => {
    pollStore.prime('bots', { bots })
    pollStore.prime('peers', { peers: [{ name: 'demo-host', self: true, reachable: true, ip: '', port: 0, bots: [] }] })
    pollStore.prime('states:helperbot,researchbot,gardenbot', bots.map(b => verdict(b.bot, 'ready')))
    pollStore.prime('board-work', { bots: [{ bot: 'helperbot', now: [{ id: 'TASK-2', title: 'Order new soil sensor batteries' }], queue: [], counts: { now: 1, queue: 0 } }] })
    pollStore.prime('board-waiting', { waiting: [{ bot: 'researchbot', id: 'TASK-8', title: 'Approve the kit list', status: 'To Do', priority: 'none', blocks: 0, updated: '' }, { bot: 'gardenbot', id: 'TASK-9', title: 'Pick a watering time', status: 'To Do', priority: 'high', blocks: 0, updated: '' }] })
  }
  // Drawn with the browser's address set to `href` (no effects run when rendering to a string, so nothing is fetched).
  const at = (href: string, fn: () => string) => {
    const [pathname, search = ''] = href.split('?')
    const had = Object.getOwnPropertyDescriptor(globalThis, 'location')
    Object.defineProperty(globalThis, 'location', { value: { pathname, search: search ? `?${search}` : '' }, configurable: true, writable: true })
    // The fixtures' times are fixed around T0, so "now" is too (nobody is idle for 7 days).
    const realNow = Date.now
    Date.now = () => T0
    try { return fn() } finally {
      Date.now = realNow
      if (had) Object.defineProperty(globalThis, 'location', had); else delete (globalThis as { location?: unknown }).location
    }
  }
  const draw = (href: string, embed = false) => at(href, () => renderToStaticMarkup(createElement(AppLayout as never, { route: parseRoute(href), signOut: null, embed })))

  test('Home (data-testid sidebar-everything) with its count, then the bots: needs you, working, the rest; the open one marked', () => {
    prime()
    const html = draw('/bot/researchbot/board')
    expect(html).toContain('data-slot="sidebar"')
    expect(html).toMatch(/data-testid="sidebar-everything"/)
    // researchbot and gardenbot both have cards waiting on the owner, but only gardenbot is blocked on a live prompt.
    expect(html).toContain('>1 needs you<')
    expect(html.split('>needs you<').length - 1).toBe(1)
    const order = [...html.matchAll(/data-testid="sidebar-bot" data-bot="([^"]+)"/g)].map(m => m[1])
    expect(order).toEqual(['gardenbot', 'helperbot', 'researchbot'])
    // One line each: the card helperbot is on; the others' newest message.
    expect(html).toContain('>Order new soil sensor batteries<')
    expect(html).toContain('>Here are three kits.<')
    expect(html).toContain('>needs you<')
    // The open bot is the current row, and switching keeps the tab (Board).
    expect(html).toMatch(/href="\/bot\/researchbot\/board"[^>]*aria-current="page"|aria-current="page"[^>]*href="\/bot\/researchbot\/board"/)
    expect(html).toContain('href="/bot/helperbot/board"')
    expect(html.split('aria-current="page"').length - 1).toBe(1)
    // One computer: no computer's name over the bots.
    expect(html).not.toContain('Bots · demo-host')
    // Activity, Schedules and the Other section's pages, each its own row, so nothing is out of reach; and the fold button is named.
    for (const href of ['/activity', '/schedules', '/notifications', '/usage']) expect(html).toContain(`href="${href}"`)
    expect(html).toContain('aria-label="Show pictures only"')
  })

  const remote = (name: string, host: string, reachable: boolean, min: number) => ({
    bot: `${name}@${host}`, running: reachable, channels: [], remote: { host, bot: name, reachable, source: 'fleet', seenAt: iso(1) },
    lastChat: { direction: 'out', text: 'Hello', ts: iso(min), replies: 1 },
  })
  const rowsOf = (html: string) => [...html.matchAll(/data-testid="sidebar-bot" data-bot="([^"]+)"/g)].map(m => m[1])
  const headings = (html: string) => [...html.matchAll(/<button[^>]*data-testid="sidebar-computer-toggle"[^>]*>/g)].map(m => [/aria-label="([^"]*)"/.exec(m[0])![1], /aria-expanded="([^"]*)"/.exec(m[0])![1]])

  test("agents on other computers stand under their computer's name, below this computer's; an offline one says so and is closed", () => {
    prime()
    pollStore.prime('bots', { bots: [...bots, remote('codebot', 'demo-mac', true, 3), remote('buildbot', 'demo-linux', false, 40)] })
    const html = draw('/bot/researchbot')
    expect(rowsOf(html)).toEqual(['gardenbot', 'helperbot', 'researchbot', 'codebot@demo-mac'])
    expect(headings(html)).toEqual([['demo-mac, 1 agent', 'true'], ['demo-linux, offline, 1 agent', 'false']])
    expect(html).toContain('aria-label="Agents on demo-mac"')
    expect(html).toContain('href="/machines/demo-mac"')
    // Not stopped: only out of reach. The row has no tag; a screen reader still hears the computer.
    expect(html).not.toContain('Stopped · ')
    expect(html).not.toContain('data-testid="sidebar-host"')
    expect(html).toContain('aria-label="codebot, on demo-mac')
  })

  test('one computer: no heading for a computer, and the small New agent button as always', () => {
    prime()
    const html = draw('/')
    expect(headings(html)).toEqual([])
    expect(html).toContain('title="New agent"')
    expect(html).not.toContain('data-testid="sidebar-new-agent"')
  })

  test('a new computer with only its Steward: the Steward, New agent in words, then the other computers closed', () => {
    prime()
    pollStore.prime('bots', { bots: [{ bot: 'steward', running: true, channels: [], maintainer: true }, remote('codebot', 'demo-mac', true, 3)] })
    const html = draw('/')
    expect(rowsOf(html)).toEqual(['steward'])
    const at = (m: string) => html.indexOf(m)
    expect(at('data-testid="sidebar-new-agent"')).toBeGreaterThan(at('data-bot="steward"'))
    expect(at('data-testid="sidebar-computer"')).toBeGreaterThan(at('data-testid="sidebar-new-agent"'))
    expect(headings(html)).toEqual([['demo-mac, 1 agent', 'false']])
    expect(html).not.toContain('title="New agent"')
    // Its open chat keeps its row, marked, in the closed group.
    const open = draw('/talk?bot=codebot%40demo-mac')
    expect(rowsOf(open)).toEqual(['steward', 'codebot@demo-mac'])
    expect(open).toMatch(/aria-label="codebot, on demo-mac[^>]*aria-current="page"|aria-current="page"[^>]*aria-label="codebot, on demo-mac/)
  })

  test('agents nobody talks to fold into a closed Sleeping group at the bottom of the list', () => {
    prime()
    pollStore.prime('bots', { bots: [...bots, { bot: 'notesbot', running: true, channels: [], emoji: '📝', lastChat: { direction: 'in', text: 'Old note', ts: iso(60 * 24 * 10), replies: 0 } }] })
    const html = draw('/')
    expect(html).toContain('Sleeping · 1')
    expect(html).toContain('data-testid="sidebar-sleeping-toggle"')
    expect(html).toContain('aria-expanded="false"')
    expect([...html.matchAll(/data-testid="sidebar-bot" data-bot="([^"]+)"/g)].map(m => m[1])).toEqual(['gardenbot', 'helperbot', 'researchbot'])
  })

  const clone = (id: string, agent: string) => ({ id, agent, task: 'Tidy the notes', title: 'Tidy the notes', state: 'running', created: T0 - 60_000, address: `${agent}+${id}`, thread: id })

  test('a stopped or idle agent with a running clone stays in the main list, so its clones always show (not only once a new one is started)', () => {
    prime()
    pollStore.prime('bots', { bots: [...bots,
      { bot: 'buildbot', running: false, channels: [], emoji: '🔧' },
      { bot: 'notesbot', running: true, channels: [], emoji: '📝', lastChat: { direction: 'in', text: 'Old note', ts: iso(60 * 24 * 10), replies: 0 } },
      { bot: 'quietbot', running: false, channels: [], emoji: '🤫' },
    ] })
    pollStore.prime('clones', { isOwner: true, now: T0, instances: [clone('i-0aaa1111', 'buildbot'), clone('i-0bbb2222', 'notesbot'), clone('i-0ccc3333', 'buildbot')] })
    try {
      const html = draw('/')
      const rows = [...html.matchAll(/data-testid="sidebar-bot" data-bot="([^"]+)"/g)].map(m => m[1])
      expect(rows).toContain('buildbot')
      expect(rows).toContain('notesbot')
      expect(rows).not.toContain('quietbot')
      expect([...html.matchAll(/data-testid="sidebar-clone" data-clone="([^"]+)"/g)].map(m => m[1]).sort()).toEqual(['i-0aaa1111', 'i-0bbb2222', 'i-0ccc3333'])
      // Only the agent with no clone is folded away.
      expect(html).toContain('Stopped · 1')
      expect(html).not.toContain('Sleeping · ')
      expect(html).not.toContain('data-testid="clones-error"')
    } finally { pollStore.prime('clones', { isOwner: true, now: T0, instances: [] }) }
  })

  test('a failed clones read says so in a small line and keeps the clones it had', async () => {
    prime()
    pollStore.prime('clones', { isOwner: true, now: T0, instances: [clone('i-0aaa1111', 'helperbot')] })
    // One read that fails (everyMs 0: asked once, no timers left behind).
    const stop = pollStore.subscribe('clones', async () => { throw new Error('HTTP 502') }, 0, () => {})
    await new Promise<void>(r => setTimeout(r, 0))
    stop()
    try {
      const html = draw('/')
      expect(html).toContain('data-testid="clones-error"')
      expect(html).toContain("Couldn&#x27;t load clones, retrying")
      expect(html).toContain('data-clone="i-0aaa1111"')
    } finally { pollStore.prime('clones', { isOwner: true, now: T0, instances: [] }) }
    expect(draw('/')).not.toContain('data-testid="clones-error"')
  })

  test('Boards is a place below the bots, above the folded Settings, not at the top', () => {
    prime()
    const html = draw('/boards')
    const at = (m: string) => html.indexOf(m)
    expect(at('data-testid="sidebar-boards"')).toBeGreaterThan(at('data-testid="sidebar-bot"'))
    expect(at('data-testid="sidebar-boards"')).toBeGreaterThan(at('data-testid="sidebar-places"'))
    expect(at('data-testid="sidebar-boards"')).toBeLessThan(at('data-testid="sidebar-other"'))
    expect(html).toMatch(/aria-current="page"[^>]*data-testid="sidebar-boards"|data-testid="sidebar-boards"[^>]*aria-current="page"/)
    expect(html.slice(0, at('data-testid="sidebar-bot"'))).not.toContain('href="/boards"')
  })

  test('on Home, the Home row is the current one; Setup and the canvas frame have no column', () => {
    prime()
    const home = draw('/')
    expect(home).toMatch(/aria-current="page"[^>]*data-testid="sidebar-everything"|data-testid="sidebar-everything"[^>]*aria-current="page"/)
    expect(draw('/setup')).not.toContain('data-slot="sidebar"')
    expect(draw('/bot/helperbot', true)).not.toContain('data-slot="sidebar"')
  })
})

describe('sleeping agents', () => {
  const { isSleeping, splitSleeping, idleLine, sleepingLabel, stoppedLabel, foldKey, readFold, writeFold, IDLE_MS } = sleepApi
  const facts = (o: Partial<RowFacts> = {}): RowFacts => ({ kind: 'online', working: false, needsYou: false, waiting: 0, nowTitle: null, ...o })
  const NOW = Date.parse('2026-12-13T12:00:00Z')
  const ago = (ms: number) => new Date(NOW - ms).toISOString()
  const bot = (o: Partial<ListBot> = {}): ListBot => ({ bot: 'helperbot', running: true, ...o })
  const DAY = 86_400_000

  test('idle for 7 days or never written to sleeps', () => {
    expect(isSleeping(bot({ lastChat: { direction: 'in', text: 'x', ts: ago(IDLE_MS + 1) } }), facts(), 0, NOW)).toBe(true)
    expect(isSleeping(bot(), facts(), 0, NOW)).toBe(true)
    expect(isSleeping(bot({ lastChat: { direction: 'in', text: 'x', ts: ago(2 * DAY) } }), facts(), 0, NOW)).toBe(false)
  })
  test('talk by web or Telegram keeps it awake; mail between agents and schedules do not', () => {
    const old = { direction: 'in' as const, text: 'x', ts: ago(30 * DAY) }
    const b = bot({ lastChat: old, lastActivity: { source: 'telegram', direction: 'in', text: 'y', ts: ago(DAY) } })
    expect(isSleeping(b, facts(), 0, NOW)).toBe(false)
    expect(isSleeping(bot({ lastChat: old, lastActivity: { source: 'mail', direction: 'in', text: 'Prepare for a restart', ts: ago(DAY) } }), facts(), 0, NOW)).toBe(true)
    expect(isSleeping(bot({ lastActivity: { source: 'schedule', direction: 'out', text: 'digest', ts: ago(DAY) } }), facts(), 0, NOW)).toBe(true)
  })
  test('the agent open on screen stays in view', () => {
    const z = bot({ bot: 'notesbot' })
    expect(splitSleeping([z], () => facts(), () => 0, NOW, b => b.bot === 'notesbot').awake).toEqual([z])
  })
  test('stopped sleeps even after a recent message', () => {
    const b = bot({ running: false, lastChat: { direction: 'in', text: 'x', ts: ago(DAY) } })
    expect(isSleeping(b, facts({ kind: 'stopped' }), 0, NOW)).toBe(true)
  })
  test('needs you, unread, working or the lead never sleep', () => {
    expect(isSleeping(bot(), facts({ kind: 'stopped', needsYou: true }), 0, NOW)).toBe(false)
    expect(isSleeping(bot(), facts({ kind: 'stopped' }), 2, NOW)).toBe(false)
    expect(isSleeping(bot(), facts({ working: true }), 0, NOW)).toBe(false)
    expect(isSleeping(bot({ lead: true }), facts({ kind: 'stopped' }), 0, NOW)).toBe(false)
  })
  test('splitSleeping keeps order; the label', () => {
    const a = bot({ bot: 'gardenbot', lastChat: { direction: 'in', text: '', ts: ago(DAY) } }), z = bot({ bot: 'notesbot' })
    const r = splitSleeping([z, a], () => facts(), () => 0, NOW)
    expect(r.awake).toEqual([a]); expect(r.sleeping).toEqual([z])
    expect(r.stopped).toEqual([])
    expect(sleepingLabel(3)).toBe('Sleeping · 3')
  })

  test('sleeping holds idle and put-to-sleep agents; stopped and offline ones go to Stopped, each in list order', () => {
    const run1 = bot({ bot: 'notesbot' }), run2 = bot({ bot: 'gardenbot', lastChat: { direction: 'in', text: '', ts: ago(9 * DAY) } })
    const off1 = bot({ bot: 'buildbot', running: false }), napping = bot({ bot: 'codebot' }), awake = bot({ bot: 'readybot', lastChat: { direction: 'in', text: '', ts: ago(DAY) } })
    const kinds: Record<string, RowFacts['kind']> = { buildbot: 'stopped', codebot: 'sleeping' }
    const r = splitSleeping([off1, run1, awake, napping, run2], b => facts({ kind: kinds[b.bot] ?? 'online' }), () => 0, NOW)
    expect(r.sleeping.map(b => b.bot)).toEqual(['notesbot', 'codebot', 'gardenbot'])
    expect(r.stopped.map(b => b.bot)).toEqual(['buildbot'])
    expect(r.awake).toEqual([awake])
  })

  test('an agent with a running clone stays in the main list, stopped or idle: its clones hang under it', () => {
    const stopped = bot({ bot: 'buildbot', running: false }), idle = bot({ bot: 'notesbot' }), plain = bot({ bot: 'quietbot', running: false })
    const kinds: Record<string, RowFacts['kind']> = { buildbot: 'stopped', quietbot: 'stopped' }
    const withClone = new Set(['buildbot', 'notesbot'])
    const r = splitSleeping([stopped, idle, plain], b => facts({ kind: kinds[b.bot] ?? 'online' }), () => 0, NOW, () => false, b => withClone.has(b.bot))
    expect(r.awake).toEqual([stopped, idle])
    expect(r.stopped).toEqual([plain])
    expect(r.sleeping).toEqual([])
    // Without the clone, as before.
    expect(splitSleeping([stopped, idle], b => facts({ kind: kinds[b.bot] ?? 'online' }), () => 0, NOW).awake).toEqual([])
  })

  test('a stopped agent with unread messages still goes to Stopped', () => {
    const b = bot({ bot: 'buildbot', running: false })
    const r = splitSleeping([b], () => facts({ kind: 'stopped' }), () => 3, NOW)
    expect(r.stopped).toEqual([b]); expect(r.awake).toEqual([])
    // A sleeping (put to sleep) agent with unread stays awake, as before.
    expect(splitSleeping([b], () => facts({ kind: 'sleeping' }), () => 3, NOW).awake).toEqual([b])
  })

  test('a stopped lead, the open agent and one that needs you stay in the main list', () => {
    const lead = bot({ bot: 'leadbot', lead: true, running: false }), open = bot({ bot: 'gardenbot', running: false }), needy = bot({ bot: 'buildbot', running: false })
    const r = splitSleeping([lead, open, needy], b => facts({ kind: 'stopped', needsYou: b.bot === 'buildbot' }), () => 0, NOW, b => b.bot === 'gardenbot')
    expect(r.awake).toEqual([lead, open, needy]); expect(r.stopped).toEqual([])
  })

  test('an agent on an offline computer is Stopped, never Idle', () => {
    const far = bot({ bot: 'testbot', remote: { host: 'demo-host', bot: 'testbot', reachable: false, seenAt: '' } })
    const r = splitSleeping([far], () => facts({ kind: 'offline' }), () => 0, NOW)
    expect(r.sleeping).toEqual([]); expect(r.stopped).toEqual([far])
  })

  test('the Stopped label shows the unread total', () => {
    expect(stoppedLabel(2)).toBe('Stopped · 2')
    expect(stoppedLabel(2, 3)).toBe('Stopped · 2 · 3 unread')
  })

  test('each fold keeps its own choice on the device, under the names used before', () => {
    const m = new Map<string, string>(); const kv = { get: (k: string) => m.get(k) ?? null, set: (k: string, v: string) => void m.set(k, v) }
    expect([foldKey('sleeping'), foldKey('stopped')]).toEqual(['sya:sleeping-open', 'sya:stopped-open'])
    expect(readFold(kv, 'computer:demo-mac')).toBeNull()
    writeFold(kv, 'computer:Demo-Mac', false); writeFold(kv, 'sleeping:demo-mac', true)
    expect([readFold(kv, 'computer:demo-mac'), readFold(kv, 'sleeping:demo-mac'), readFold(kv, 'sleeping'), readFold(kv, 'computer:demo-linux')]).toEqual([false, true, null, null])
  })

  test('an idle agent says how long ago it was talked to', () => {
    expect(idleLine(bot({ lastChat: { direction: 'in', text: '', ts: ago(9 * DAY + 3600_000) } }), NOW)).toBe('idle · last talked 9d ago')
    expect(idleLine(bot(), NOW)).toBe('idle · nobody has talked to it')
  })
})
