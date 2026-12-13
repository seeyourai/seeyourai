// A bot's page has tabs (Chat · Board · Activity · Schedules · Memory · Settings), opening on Chat, and the
// tab is in the address: /bot/<name> is Chat, /bot/<name>/<tab> the others, ?path= the folder
// open on Memory.

import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Children, createElement, isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { BOT_TABS, boardTaskOf, boardViewHref, boardViewOf, botTabHref, botTabOf, REMOTE_TABS, remoteParts, remoteReachNote, remoteTabNote, remoteTabs, taskHref, type BotTab } from '../src/ui/bot-tabs.ts'
import { calendarFor } from '../src/ui/bot-calendar.ts'

// Imported by a computed name: these are browser files, outside the test tsconfig's libs.
const ui = (f: string) => import(`../src/ui/${f}`)
type Route = { kind: string; tab: string; bot?: string; botTab?: string; path?: string }
const { parseRoute } = (await ui('App.tsx')) as { parseRoute(p: string): Route }
const { BotBackToChat } = (await ui('components/BotTabs.tsx')) as { BotBackToChat: (p: { bot: string; tab: BotTab }) => ReactElement }
type MenuConfig = { bot: string; tab: BotTab; remote?: boolean; disabled?: boolean; terminalAllowed?: boolean; onStartClone?: () => void; onArchivedClones?: () => void }
const { BotPageMenu } = (await ui('components/BotPageMenu.tsx')) as {
  BotPageMenu: (p: MenuConfig) => ReactElement | null
}
const { BotBanner } = (await ui('components/BotAdmin.tsx')) as { BotBanner: (p: { live: never; settings?: string }) => ReactElement }
const { TerminalLink } = (await ui('views/BotPage.tsx')) as { TerminalLink: (p: { bot: string }) => ReactElement }
type Entry = { bot: string; running: boolean; remote?: { host: string; bot: string; reachable: boolean; source: 'fleet'; seenAt: string }; picture?: string; emoji?: string }
const { RemoteBotView } = (await ui('views/RemoteBotPage.tsx')) as { RemoteBotView: (p: { bot: string; tab: BotTab; listed: boolean; entry?: Entry }) => ReactElement }

const hrefs = (html: string) => [...html.matchAll(/href="([^"]*)"/g)].map(m => m[1]!.replaceAll('&amp;', '&'))

// Radix portals the open menu in the browser, so inspect the menu's element tree in this unit test.
function menuLinks(node: ReactNode): ReactElement[] {
  return Children.toArray(node).flatMap(child => {
    if (!isValidElement<{ to?: string; children?: ReactNode }>(child)) return []
    return child.props.to ? [child] : menuLinks(child.props.children)
  })
}

describe('the tab in the address', () => {
  test('a bot page opens on Chat', () => {
    expect(parseRoute('/bot/helperbot')).toMatchObject({ kind: 'bot', bot: 'helperbot', botTab: 'chat', path: '' })
    expect(parseRoute('/bot/helperbot/')).toMatchObject({ kind: 'bot', botTab: 'chat' })
  })
  test('each tab has its own address, and reads back as that tab', () => {
    for (const { id } of BOT_TABS) {
      expect(parseRoute(botTabHref('helperbot', id))).toMatchObject({ kind: 'bot', bot: 'helperbot', botTab: id })
    }
    expect(botTabHref('helperbot', 'chat')).toBe('/bot/helperbot')
    expect(botTabHref('helperbot', 'settings')).toBe('/bot/helperbot/settings')
  })
  test("Memory keeps the file browser's folder; other tabs drop it", () => {
    const href = botTabHref('helperbot', 'memory', 'memory/notes')
    expect(href).toBe('/bot/helperbot/memory?path=memory%2Fnotes')
    expect(parseRoute(href)).toMatchObject({ botTab: 'memory', path: 'memory/notes' })
    expect(botTabHref('helperbot', 'settings', 'memory/notes')).toBe('/bot/helperbot/settings')
  })
  test('an old file link (from before the tabs) opens on Memory, at that folder', () => {
    expect(parseRoute('/bot/helperbot?path=memory')).toMatchObject({ botTab: 'memory', path: 'memory' })
  })
  test('an unknown tab is Chat, still on that bot', () => {
    expect(botTabOf('nonsense', '')).toBe('chat')
    expect(parseRoute('/bot/helperbot/nonsense')).toMatchObject({ kind: 'bot', bot: 'helperbot', botTab: 'chat' })
  })
  test("a bot's name is decoded, and encoded back", () => {
    expect(botTabHref('my bot', 'activity')).toBe('/bot/my%20bot/activity')
    expect(parseRoute('/bot/my%20bot/activity')).toMatchObject({ bot: 'my bot', botTab: 'activity' })
  })
})

describe("a card's page, in the address", () => {
  test('it is /bot/<name>/task/<id>, and reads back, for an id with a dot', () => {
    const href = taskHref('helperbot', 'back-100.2')
    expect(href).toBe('/bot/helperbot/task/back-100.2')
    expect(parseRoute(href)).toMatchObject({ kind: 'task', bot: 'helperbot', task: 'back-100.2' })
  })
  test('an id and a bot name are encoded: spaces, slashes, & and + come back as they went', () => {
    for (const id of ['TASK 7', 'a/b', 'x&y=z', 'c++', 'ünï-1']) {
      const href = taskHref('my bot', id)
      expect(href).toBe(`/bot/my%20bot/task/${encodeURIComponent(id)}`)
      expect(parseRoute(href)).toMatchObject({ kind: 'task', bot: 'my bot', task: id })
    }
  })
  test('an old Board address with ?task= is sent on to the card\'s page', () => {
    expect(parseRoute('/bot/helperbot/board?task=back-100.2')).toMatchObject({ kind: 'moved', to: '/bot/helperbot/task/back-100.2' })
    expect(parseRoute('/bot/my%20bot/board?task=TASK%207')).toMatchObject({ kind: 'moved', to: '/bot/my%20bot/task/TASK%207' })
    expect(boardTaskOf('/bot/helperbot/board?task=back-100.2')).toBe('back-100.2')
  })
  test('the plain Board tab names no card', () => {
    expect(botTabHref('helperbot', 'board')).toBe('/bot/helperbot/board')
    expect(boardTaskOf('/bot/helperbot/board')).toBe('')
    expect(boardTaskOf('/bot/helperbot/board?task=')).toBe('')
    expect(parseRoute('/bot/helperbot/board')).toMatchObject({ kind: 'bot', botTab: 'board' })
    expect(parseRoute('/bot/helperbot/board?task=')).toMatchObject({ kind: 'bot', botTab: 'board' })
  })
  test('only Memory takes something to open: the folder', () => {
    expect(botTabHref('helperbot', 'chat', 'TASK-1')).toBe('/bot/helperbot')
    expect(botTabHref('helperbot', 'board', 'TASK-1')).toBe('/bot/helperbot/board')
    expect(botTabHref('helperbot', 'memory', 'TASK-1')).toBe('/bot/helperbot/memory?path=TASK-1')
  })
})

describe('the agent menu and sub-view bar', () => {
  test('the agent header has one menu button, closed by default, with no tab row', () => {
    const html = renderToStaticMarkup(createElement(BotPageMenu, { bot: 'helperbot', tab: 'chat' }))
    expect(html).toContain('data-testid="bot-menu-button"')
    expect(html).toContain('aria-label="Agent menu"')
    expect(html).toContain('aria-haspopup="menu"')
    expect(html).not.toContain('role="tablist"')
    expect(html).not.toContain('bot-tabs')
    expect(renderToStaticMarkup(createElement(BotPageMenu, { bot: 'helperbot', tab: 'chat', disabled: true }))).toBe('')
  })
  test('the Timeline shortcut deep-links into the same agent’s Board', () => {
    for (const bot of ['helperbot', 'helperbot@demo-mac']) {
      const href = boardViewHref(bot, 'timeline')
      expect(href).toBe(`/bot/${encodeURIComponent(bot)}/board?view=timeline`)
      expect(parseRoute(href)).toMatchObject({ kind: 'bot', bot, botTab: 'board' })
      expect(boardViewOf(href)).toBe('timeline')
      expect(boardViewOf(boardViewHref(bot, 'board'))).toBe('board')
    }
  })
  test('the agent menu puts Archived clones beside Start a clone even away from Chat', () => {
    function cloneActions(node: ReactNode): string[] {
      return Children.toArray(node).flatMap(child => {
        if (!isValidElement<{ 'data-testid'?: string; children?: ReactNode }>(child)) return []
        const id = child.props['data-testid']
        return id === 'menu-start-clone' || id === 'menu-archived-clones' ? [id] : cloneActions(child.props.children)
      })
    }
    for (const tab of ['chat', 'settings'] as const) {
      const menu = BotPageMenu({ bot: 'helperbot', tab, onStartClone() {}, onArchivedClones() {} })
      expect(cloneActions(menu)).toEqual(['menu-start-clone', 'menu-archived-clones'])
    }
  })
  test('the chat menu includes the current agent’s terminal only with confirmed access', () => {
    const config = { bot: 'helperbot', tab: 'chat' } as const
    const linksFor = (props: MenuConfig) => renderToStaticMarkup(menuLinks(BotPageMenu(props)))
    const allowed = linksFor({ ...config, terminalAllowed: true })
    expect(hrefs(allowed)).toContain('/terminal?bot=helperbot')
    expect(allowed).toContain('>Terminal</span>')
    expect(linksFor({ ...config, terminalAllowed: false })).not.toContain('/terminal?')
    expect(linksFor(config)).not.toContain('/terminal?')
    expect(linksFor({ ...config, tab: 'board', terminalAllowed: true })).not.toContain('/terminal?')
    expect(linksFor({ ...config, bot: 'helperbot@demo-host', remote: true, terminalAllowed: true })).not.toContain('/terminal?')
  })
  test('sub-views (Board, Activity, Schedules, etc.) have a clear Back to chat link', () => {
    const html = renderToStaticMarkup(createElement(BotBackToChat, { bot: 'helperbot', tab: 'board' }))
    expect(hrefs(html)).toEqual(['/bot/helperbot'])
    expect(html).toContain('data-testid="back-to-chat"')
    expect(html).toContain('Back to chat')
    expect(html).toContain('Board')
  })
  test('a bot that is fine says nothing above its chat below 1024px; trouble still shows', () => {
    const live = (state: string, trouble?: object) => ({ state: { bot: 'helperbot', state, detail: 'ok', ...(trouble ? { trouble } : {}) }, error: null, gone: false, reload: async () => {} }) as never
    const banner = (state: string) => renderToStaticMarkup(createElement(BotBanner, { live: live(state) }))
    expect(banner('ready')).toMatch(/class="bot-banner [^"]*max-lg:hidden/)
    expect(banner('stopped')).not.toContain('max-lg:hidden')
    expect(banner('stopped')).toContain('data-slot="card"')
    expect(banner('ready')).not.toContain('data-slot="card"')
    // The old rule is gone with its classes.
    const css = readFileSync(join(import.meta.dir, '../src/ui/styles.css'), 'utf8')
    for (const gone of ['.bot-banner', '.bot-tab', '.bot-help']) expect(css).not.toContain(gone)
  })
  test('Settings has the terminal, the way to type into its live session', () => {
    const html = renderToStaticMarkup(createElement(TerminalLink, { bot: 'helperbot' }))
    expect(hrefs(html)).toEqual(['/terminal?bot=helperbot'])
    expect(html).toContain('Terminal')
  })
})

describe('a bot on another computer', () => {
  const entry = (reachable: boolean): Entry => ({ bot: 'helperbot@demo-mac', running: true, remote: { host: 'demo-mac', bot: 'helperbot', reachable, source: 'fleet', seenAt: '2026-12-05T08:00:00Z' } })
  const page = (tab: BotTab, o: { listed?: boolean; entry?: Entry } = {}) =>
    renderToStaticMarkup(createElement(RemoteBotView, { bot: 'helperbot@demo-mac', tab, listed: o.listed ?? true, entry: 'entry' in o ? o.entry : entry(true) }))

  test('which tabs it has: Chat, and Board, Activity and Schedules read-only; Memory and Settings say where they live', () => {
    expect(REMOTE_TABS).toEqual(['chat', 'board', 'activity', 'schedules'])
    expect(remoteTabs().map(t => t.id)).toEqual(['chat', 'board', 'activity', 'schedules'])
    for (const t of ['chat', 'board', 'activity', 'schedules'] as const) expect(remoteTabNote('helperbot', 'demo-mac', t)).toBeNull()
    for (const t of ['memory', 'settings'] as const) {
      expect(remoteTabNote('helperbot', 'demo-mac', t)).toBe('This part of helperbot lives on demo-mac. Showing it here is coming.')
    }
  })
  test('its address, and whether it can be shown at all', () => {
    expect(remoteParts('helperbot@demo-mac')).toEqual({ bot: 'helperbot', host: 'demo-mac' })
    for (const local of ['helperbot', '@demo-mac', 'helperbot@']) expect(remoteParts(local)).toBeNull()
    expect(remoteReachNote('demo-mac', false, undefined)).toBeNull() // the list is still being read
    expect(remoteReachNote('demo-mac', true, entry(true))).toBeNull()
    expect(remoteReachNote('demo-mac', true, entry(false))).toBe('demo-mac is not answering.')
    expect(remoteReachNote('demo-mac', true, undefined)).toBe('This computer does not know demo-mac.')
  })
  test('the page: picture, name@host, Call and the menu button, no tab row, and the chat itself', () => {
    const html = page('chat')
    expect(html).toContain('data-testid="bot-title"')
    expect(html).toContain('data-testid="bot-picture"')
    expect(html).toContain('helperbot<span class="botname-host')
    expect(html).toContain('>@demo-mac</span>')
    expect(html).toContain('data-testid="reach"')
    expect(html).toContain('Call helperbot on demo-mac')
    expect(html).not.toContain('Text helperbot on demo-mac')
    expect(html).toContain('data-testid="bot-menu-button"')
    expect(html).not.toContain('role="tablist"')
    expect(html).not.toContain('remote-note')
    // No Talk pill (Call does that), and no filter until that computer has answered for its other channels.
    expect(html).not.toContain('🎙')
    expect(html).not.toContain('/talk?bot=helperbot%40demo-mac&amp;mode=talk')
    expect(html).not.toContain('data-testid="chat-filter"')
    // Nothing that belongs to the other computer: no Settings, no terminal, no files.
    for (const no of ['/settings', '/terminal', '/memory', 'Inspecting']) expect(html).not.toContain(no)
  })
  test('a tab that cannot be shown says so in one line, with a back-to-chat link', () => {
    const html = page('memory')
    expect(html).toContain('This part of helperbot lives on demo-mac. Showing it here is coming.')
    expect(html).toContain('data-testid="back-to-chat"')
    expect(html).toContain('data-testid="bot-menu-button"')
  })
  test('Board, Activity and Schedules: back-to-chat bar, read-only note, and nothing that changes anything is drawn', () => {
    for (const tab of ['board', 'activity', 'schedules'] as const) {
      const html = page(tab)
      expect(html).toContain('data-testid="back-to-chat"')
      expect(html).toContain('href="/bot/helperbot%40demo-mac"')
      expect(html).toContain('data-testid="read-only-note"')
      expect(html.replace(/<!-- -->/g, '').replace(/&#x27;/g, "'")).toContain("Read-only here. Open demo-mac's dashboard to change it.")
      expect(html).not.toContain('This part of helperbot lives on')
      for (const no of ['New schedule', 'Add a task', 'Note an idea', 'permission-log']) expect([tab, no, html.includes(no)]).toEqual([tab, no, false])
    }
  })
  test('a computer that is not answering: the header and one plain line, no tabs, no buttons, no spinner', () => {
    const html = page('chat', { entry: entry(false) })
    expect(html).toContain('demo-mac is not answering.')
    expect(html).not.toContain('bot-tabs')
    expect(html).not.toContain('data-testid="reach"')
    expect(html).not.toContain('data-testid="bot-menu-button"')
    expect(html).not.toMatch(/Loading|Reading|Inspecting/)
  })
  test('while the list is read: header and chat, nothing said yet about the computer', () => {
    const html = page('chat', { listed: false, entry: undefined })
    expect(html).toContain('>@demo-mac</span>')
    expect(html).not.toContain('remote-note')
    expect(html).not.toContain('bot-picture-status')
  })
  test('the address opens it on Chat', () => {
    expect(parseRoute('/bot/helperbot%40demo-mac')).toMatchObject({ kind: 'bot', bot: 'helperbot@demo-mac', botTab: 'chat' })
    expect(parseRoute('/bot/helperbot@demo-mac/chat')).toMatchObject({ kind: 'bot', bot: 'helperbot@demo-mac', botTab: 'chat' })
  })
  test('a card of its board opens on its own page here, read from there', () => {
    expect(taskHref('helperbot@demo-mac', 'TASK-1')).toBe('/bot/helperbot%40demo-mac/task/TASK-1')
    expect(parseRoute(taskHref('helperbot@demo-mac', 'TASK-1'))).toMatchObject({ kind: 'task', bot: 'helperbot@demo-mac', task: 'TASK-1' })
  })
})

describe('the Schedules tab', () => {
  const ev = (bot: string, schedule: string) => ({ iso: '2026-12-05T08:00:00Z', bot, schedule, cron: '0 8 * * *', human: 'daily 08:00', body: '' })
  const rec = (bot: string, schedule: string) => ({
    bot, schedule, cron: '*/30 * * * *', human: 'every 30 min', next: null, perDay: 48, sampleDay: 'sat', sampleIsToday: true,
    firstAt: '00:00', lastAt: '23:30', intervalMin: 30, times: [], daysActive: ['sat'],
  })
  const cal = {
    days: [{ key: 'sat', label: 'Today', weekday: 'Sat', day: 5, month: 'Dec', events: [ev('helperbot', 'morning-brief'), ev('homebot', 'plant-watering')] }],
    recurring: [rec('helperbot', 'plant-check'), rec('researchbot', 'feed-watch')],
    unfinished: [{ bot: 'homebot', schedule: 'plant-watering', at: '2026-12-05T07:00:00Z', text: 'no reply' }],
    generatedAt: '2026-12-05T07:30:00Z',
  }
  test("shows only this bot's firings, always-on and not-done routines, on the same days", () => {
    const mine = calendarFor(cal, 'helperbot')
    expect(mine.days.map(d => d.key)).toEqual(['sat'])
    expect(mine.days[0]!.events.map(e => e.schedule)).toEqual(['morning-brief'])
    expect(mine.recurring.map(r => r.schedule)).toEqual(['plant-check'])
    expect(mine.unfinished).toEqual([])
    expect(calendarFor(cal, 'homebot').unfinished?.map(u => u.schedule)).toEqual(['plant-watering'])
  })
  test('an older daemon with no not-done list stays without one', () => {
    expect(calendarFor({ ...cal, unfinished: undefined }, 'helperbot').unfinished).toBeUndefined()
  })
})
