// The primary's dashboard for the workers' Stewards (docs/STEWARD.md#from-your-primary): each under its computer's name in the
// list, its chat while it is online and offline, the plain lines when it cannot be talked to, and the worker's own switch.
// Drawn on the server from made-up rows: no browser, no dashboard.
import { describe, expect, test } from 'bun:test'
import { createElement, type ComponentType } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { computerGroups, isOpenBot, lastLine, listLayout, rowFacts, rowHref, rowWord, splitStewards, type ListBot } from '../src/ui/bot-list.ts'
import { homeGroups, offlineItems, withRemembered } from '../src/ui/home-list.ts'

const ui = (f: string) => import(`../src/ui/${f}`)
type Any = ComponentType<any>
const { WorkerStewardScreen, NO_FILES } = (await ui('components/WorkerStewardChat.tsx')) as { WorkerStewardScreen: Any; NO_FILES: string }
const { StewardTerminalScreen } = (await ui('components/StewardTerminal.tsx')) as { StewardTerminalScreen: Any }
const { ComputerGroup } = (await ui('components/BotSidebar.tsx')) as { ComputerGroup: Any }
const { SidebarProvider } = (await ui('components/ui/sidebar.tsx')) as { SidebarProvider: Any }
const { FromPrimaryCard } = (await ui('components/HostSwitchRow.tsx')) as { FromPrimaryCard: Any }
const { ChatThread } = (await ui('components/ChatThread.tsx')) as { ChatThread: Any }

const AT = '2026-12-02T14:53:00.000Z'
type State = NonNullable<ListBot['workerSteward']>
const steward = (host: string, state: State, o: Partial<ListBot> = {}): ListBot => ({
  bot: `steward@${host}`, running: state === 'ready', maintainer: true, workerSteward: state, remote: { host, bot: 'steward', reachable: state !== 'offline', seenAt: AT }, ...o,
})
const agentOn = (host: string, reachable: boolean, name = 'codebot'): ListBot => ({ bot: `${name}@${host}`, running: reachable, remote: { host, bot: name, reachable, seenAt: AT } })
const LAST = { direction: 'out' as const, text: 'The disk is fine.', ts: AT }

describe('the list', () => {
  test('the Stewards stand apart from the agents, by computer', () => {
    const r = splitStewards([steward('demo-mac', 'offline'), { bot: 'helperbot', running: true }, steward('demo-linux', 'ready')])
    expect(r.agents.map(b => b.bot)).toEqual(['helperbot'])
    expect(r.stewards.map(b => b.bot)).toEqual(['steward@demo-linux', 'steward@demo-mac'])
  })
  test('one line says how it is; every row opens, also an offline one', () => {
    expect(lastLine(steward('demo-linux', 'ready', { lastChat: LAST }))).toBe('The disk is fine.')
    expect(lastLine(steward('demo-linux', 'ready', { running: false }))).toBe('Your first message starts it.')
    expect(lastLine(steward('demo-linux', 'offline'))).toBe('Offline')
    expect(lastLine(steward('demo-linux', 'update'))).toBe('Update this worker to talk to it')
    expect(lastLine(steward('demo-linux', 'off', { lastChat: LAST }))).toBe('Talking to it from here is turned off there')
    for (const s of ['ready', 'off', 'offline', 'update'] as const) expect(rowHref(steward('demo-linux', s))).toEqual({ href: '/bot/steward%40demo-linux' })
  })
  test('"Stopped" is not said of one that a message starts, or that cannot be reached for a reason its line gives', () => {
    const word = (b: ListBot) => rowWord(rowFacts(b, null, null, null))
    expect(['off', 'update'].map(s => word(steward('demo-linux', s as State)))).toEqual(['', ''])
    expect(word(steward('demo-linux', 'ready', { running: false }))).toBe('')
    expect(word(steward('demo-linux', 'offline'))).toBe('Offline')
  })
  test('its open page marks its row; another remote agent of that computer is not marked', () => {
    const route = { kind: 'bot', bot: 'steward@demo-linux' }
    expect(isOpenBot(steward('demo-linux', 'ready'), route)).toBe(true)
    expect(isOpenBot(steward('demo-mac', 'ready'), route)).toBe(false)
  })
  test("in the sidebar: under its computer's name, which says when it is offline; its row shows either way", () => {
    const draw = (s: State, o: object = {}) => {
      const factsOf = (b: ListBot) => rowFacts(b, null, null, null)
      const c = listLayout(computerGroups({ bots: [{ bot: 'helperbot', running: true }, steward('demo-linux', s)] }, null, factsOf), { factsOf, unreadOf: () => 0, now: Date.parse(AT) }).others[0]
      return renderToStaticMarkup(createElement(SidebarProvider, null, createElement(ComputerGroup, { c, onToggle() {}, row: (b: ListBot) => b.bot, folds: null, ...o })))
    }
    expect(draw('ready')).toMatch(/demo-linux.*steward@demo-linux/s)
    expect(draw('ready')).not.toContain('offline')
    expect(draw('offline')).toMatch(/demo-linux.*offline.*steward@demo-linux/s)
    // The arrow to its page is beside the name's button, not in it; none for who may not see that page.
    expect(draw('offline', { onOpen() {} })).toMatch(/<\/button><a [^>]*href="\/machines\/demo-linux"/)
    expect(draw('ready')).not.toContain('/machines/')
  })
})

describe('Home', () => {
  test("a Steward's state never changes what is said of a computer whose agents are listed, in either order", () => {
    for (const bots of [[steward('demo-linux', 'offline'), agentOn('demo-linux', true)], [agentOn('demo-linux', true), steward('demo-linux', 'offline')]])
      expect(homeGroups({ bots }, null).find(g => g.host === 'demo-linux')!.reachable).toBe(true)
    for (const bots of [[steward('demo-linux', 'ready'), agentOn('demo-linux', false)], [agentOn('demo-linux', false), steward('demo-linux', 'ready')]])
      expect(homeGroups({ bots }, null).find(g => g.host === 'demo-linux')!.reachable).toBe(false)
  })
  test('a worker known only by its Steward: its own state, and no "is offline" strip', () => {
    const groups = homeGroups({ bots: [steward('demo-linux', 'offline')] }, null)
    expect(groups.find(g => g.host === 'demo-linux')).toMatchObject({ reachable: false })
    expect(offlineItems(groups, () => 'now')).toEqual([])
    expect(offlineItems(homeGroups({ bots: [steward('demo-linux', 'offline'), agentOn('demo-linux', false)] }, null), () => 'now')).toHaveLength(1)
  })
  test('a remembered computer keeps its other agents, and its Steward is not listed twice', () => {
    const peers = [{ name: 'demo-linux', self: false, reachable: false, lastSeen: AT, bots: [{ name: 'codebot' }, { name: 'steward' }] }]
    const list = withRemembered<ListBot>({ bots: [steward('demo-linux', 'ready')] }, peers, (host, bot) => agentOn(host, false, bot))
    expect(list.bots.map(b => b.bot)).toEqual(['steward@demo-linux', 'codebot@demo-linux'])
  })
})

describe('the chat', () => {
  const lines = [{ id: 'm1', direction: 'in', text: 'How is the disk?', ts: AT }, { id: 'm2', direction: 'out', text: 'The disk is fine.', ts: AT }]
  const draw = (s: State, o: object = {}, ls: object[] = lines) => renderToStaticMarkup(createElement(WorkerStewardScreen, { entry: { ...steward('demo-linux', s), ...o }, lines: ls }))

  test('online: the messages and a box to write in; no file button, no call, no reaction', () => {
    const html = draw('ready')
    for (const w of ['How is the disk?', 'The disk is fine.', '<textarea']) expect(html).toContain(w)
    expect(html).not.toMatch(/type="file"|aria-label="Call|data-testid="steward-offline"/)
    expect(NO_FILES).toContain("can't be sent")
  })
  test('offline: the history, "offline", and no box', () => {
    const html = draw('offline')
    expect(html).toContain('The disk is fine.')
    expect(html).toContain('demo-linux is offline')
    expect(html).not.toContain('<textarea')
  })
  test('turned off there, or too old: one plain line, nothing else', () => {
    expect(draw('off')).toContain('turned off on demo-linux')
    expect(draw('update')).toContain('Update demo-linux to talk to its Steward')
    for (const s of ['off', 'update'] as const) expect(draw(s)).not.toMatch(/<textarea|The disk is fine/)
  })
  test('no Steward there yet: it says that the first message starts it', () => {
    expect(draw('ready', { running: false }, [])).toContain('Your first message starts demo-linux&#x27;s Steward.')
  })
  test('a tool prompt is said to be answered on that computer', () => {
    expect(draw('ready', { permissionsWaiting: 1 })).toContain('Allow or Deny is given on demo-linux')
    expect(draw('ready')).not.toContain('Allow or Deny')
  })
  test('a Yes/No card is a card with its buttons; offline it cannot be tapped', () => {
    const card = [{ id: 'c1', direction: 'out', text: 'Shall I?', ts: AT, decision: { question: 'Set the effort of codebot to high?', choices: ['Yes', 'No'] } }]
    const on = draw('ready', {}, card), off = draw('offline', {}, card)
    for (const html of [on, off]) expect(html).toContain('Set the effort of codebot to high?')
    expect(on).toMatch(/<button[^>]*>(?:(?!<\/button>).)*Yes/)
    expect(off).not.toMatch(/<button(?![^>]* disabled="")[^>]*>(?:(?!<\/button>).)*Yes/)
  })
  test('your own message has no Edit or Delete here, and still has them in a chat kept on this computer', () => {
    // With no reactions or replies the menu is Edit and Delete alone: no menu at all is the proof.
    const menu = (ownEdits: boolean) => renderToStaticMarkup(createElement(ChatThread, { bot: 'helperbot', thread: 'voice', lines: [lines[0]], composer: true, ownEdits, caps: { botStatus: false } })).includes('chat-react-btn')
    expect([menu(true), menu(false)]).toEqual([true, false])
  })
})

describe('Chat | Terminal', () => {
  const draw = (s: State, view?: 'chat' | 'terminal') => renderToStaticMarkup(createElement(WorkerStewardScreen, { entry: steward('demo-linux', s), lines: [], ...(view ? { terminal: { view, onView() {} } } : {}) }))
  test("the agent page's own switch, where this device may use the terminal; none without that, or where there is nothing to talk to", () => {
    expect(draw('ready', 'chat')).toContain('data-testid="agent-tab-terminal"')
    expect(draw('ready', 'chat')).not.toContain('data-testid="steward-terminal"')
    expect(draw('ready')).not.toContain('agent-tab-terminal')
    for (const s of ['off', 'update'] as const) expect(draw(s, 'terminal')).not.toMatch(/agent-tab-terminal|steward-terminal"/)
  })
  test('in Terminal the chat stays, hidden behind it; offline it says so, once', () => {
    expect(draw('ready', 'terminal')).toMatch(/data-testid="steward-terminal".*class="hidden".*<textarea/s)
    const off = draw('offline', 'terminal')
    expect(off).toContain('opens when it is back')
    expect(off).not.toContain('data-testid="steward-offline"')
  })
  test('a refusal and its button, and an ended look that says the Steward goes on', () => {
    const see = (o: object) => renderToStaticMarkup(createElement(StewardTerminalScreen, { worker: 'demo-linux', phase: { at: 'before' }, known: null, source: {}, again() {}, endOther() {}, ...o }))
    expect(see({ phase: { at: 'refused', text: 'A shell is already open on demo-linux.', reason: 'terminal-busy' } })).toMatch(/A shell is already open.*End that one/s)
    expect(see({ phase: { at: 'before', ended: 'It was detached.' } })).toMatch(/It was detached\..*session is not touched.*Open again/s)
    expect(see({})).toContain('Opening the terminal')
  })
})

describe("the worker's switch", () => {
  const draw = (o: object = {}, error?: string) => renderToStaticMarkup(createElement(FromPrimaryCard, { state: { joined: true, primary: 'demo-host', trusted: true, on: true, isOwner: true, ...o }, busy: false, error, onSet() {} }))
  test('it names the primary and what is so now', () => {
    expect(draw()).toContain('Let demo-host talk to this computer&#x27;s Steward')
    expect(draw()).toContain('You can talk to it from demo-host')
    expect(draw({ trusted: false })).toContain('only when demo-host marks this computer as trusted')
    expect(draw({ on: false })).toContain('Messages from demo-host are refused here')
    expect(draw({ primary: null })).toContain('Let your primary talk')
  })
  test('anyone who may open it can turn it off; only the owner can turn it on; a refusal is shown', () => {
    const disabled = (html: string) => /<button[^>]* disabled=""/.test(html)
    expect(disabled(draw({ isOwner: false }))).toBe(false)
    expect(disabled(draw({ isOwner: false, on: false }))).toBe(true)
    expect(disabled(draw({ on: false }))).toBe(false)
    expect(draw({}, 'Sign in again first.')).toContain('Sign in again first.')
  })
})
