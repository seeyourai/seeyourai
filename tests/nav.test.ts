// The navigation: the places (Home, Unread, Activity, Schedules, Boards, Computers), the folded Settings section, and every address
// the dashboard ever had. An address is kept for good once it is out there (a bookmark, a
// home-screen shortcut, the terminal link an outside tool builds), so each old one must still
// open its page, or be sent on to the page it became. Nothing may fall back to Home unnoticed.

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createElement, type FunctionComponent, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { webRoute } from '../src/commands/web-routes.ts'
import { detailsHref, talkHref } from '../src/lib/core/links.ts'
import { badgeText, DESTS, OTHER_ITEMS, OTHER_LABEL, PAGES, menuBadge, menuItems, pageAt, pageOf, type PageId } from '../src/lib/core/nav.ts'
import { mkdtempSync } from './tmp'

interface Route { kind: string; tab: string; to?: string; bot?: string; botTab?: string; unknown?: true }
// Imported by a computed name: these are browser files, outside the test tsconfig's libs.
const ui = (f: string) => import(`../src/ui/${f}`)
const { pollStore } = await ui('shared-poll.ts') as { pollStore: { prime(key: string, data: unknown): void } }
const { parseRoute, destOf } = (await ui('App.tsx')) as { parseRoute(p: string): Route; destOf(r: Route): string }
const { NotificationsView } = (await ui('views/NotificationsView.tsx')) as { NotificationsView: () => null }
const { App } = (await ui('App.tsx')) as { App: () => null }
const { AppLayout } = (await ui('components/AppLayout.tsx')) as { AppLayout: (p: { route: Route; signOut: (() => void) | null; children?: unknown }) => null }
const { Button } = (await ui('components/ui/button.tsx')) as { Button: FunctionComponent<any> }
const { SidebarProvider } = (await ui('components/ui/sidebar.tsx')) as { SidebarProvider: FunctionComponent<any> }
const { NavMenu } = (await ui('components/NavMenu.tsx')) as { NavMenu: FunctionComponent<{ count?: number }> }
const { ReloadButton } = (await ui('components/NavMenu.tsx')) as { ReloadButton: (p: { onPick?: () => void; reload?: () => void }) => ReactElement }
const { MenuPanel, pageActions } = (await ui('components/NavMenu.tsx')) as {
  MenuPanel: (p: { items: ReturnType<typeof menuItems>; id: string; onPick?: () => void; actions: { back(): void; forward(): void; reload(): void } }) => ReactElement
  pageActions: { back(): void; forward(): void; reload(): void }
}

/** Every address the dashboard has had, and the page it opens (`tab`) or where it is sent (`to`). */
const OLD: [string, { tab?: string; kind?: string; to?: string }][] = [
  ['/', { tab: 'home' }],
  ['/fleet', { to: '/' }],
  ['/talk', { tab: 'talk' }],
  ['/talk?bot=helperbot&mode=chat', { tab: 'talk' }],
  ['/talk?bot=helperbot', { tab: 'talk' }],
  ['/more', { to: '/notifications' }],
  ['/notifications', { tab: 'notifications' }],
  ['/appearance', { tab: 'appearance' }],
  ['/exposure', { tab: 'exposure' }],
  ['/insights', { to: '/activity' }],
  ['/boards', { tab: 'boards' }],
  ['/agenda', { to: '/schedules' }],
  ['/grid', { to: '/schedules?view=week' }],
  ['/activity', { tab: 'activity' }],
  ['/usage', { tab: 'usage' }],
  ['/usage?tab=agents', { tab: 'usage' }],
  ['/capacity', { to: '/usage?tab=agents' }],
  ['/capacity?window=week', { to: '/usage?tab=agents&window=week' }],
  ['/machines', { tab: 'machines' }],
  ['/machines/', { tab: 'machines' }],
  ['/terminal', { tab: 'terminal' }],
  ['/terminal?bot=helperbot&cmd=%2Fclear', { tab: 'terminal' }],
  ['/access', { tab: 'access' }],
  ['/about-you', { tab: 'about-you' }],
  ['/agent-settings', { tab: 'agent-settings' }],
  ['/setup', { kind: 'setup' }],
  ['/setup?on=ollama&model=a-32k&bot=b', { kind: 'setup' }],
  ['/new', { kind: 'new' }],
  ['/new?made=helperbot', { kind: 'new' }],
  ['/bot/helperbot', { kind: 'bot' }],
  ['/bot/helperbot/settings', { kind: 'bot' }],
  ['/messages?bot=helperbot', { to: talkHref('helperbot') }],
]

describe('every address the dashboard has had', () => {
  test.each(OLD)('%s still opens its page, or is sent on to it', (href, want) => {
    const r = parseRoute(href)
    if (want.to) {
      expect(r).toMatchObject({ kind: 'moved', to: want.to })
      // Sent once, to a real page: never on again, never to the fallback.
      const there = parseRoute(want.to)
      expect(there.kind).not.toBe('moved')
      if (there.kind === 'tab') expect(pageAt(want.to.split('?')[0]!)).toBeDefined()
      return
    }
    expect(r.kind).toBe(want.kind ?? 'tab')
    if (want.tab) expect(r.tab).toBe(want.tab)
  })

  test("a moved address keeps its query, so a bookmarked view is not lost", () => {
    expect(parseRoute('/agenda?bot=helperbot').to).toBe('/schedules?bot=helperbot')
    expect(parseRoute('/grid/').to).toBe('/schedules?view=week')
    expect(parseRoute('/schedules/week?x=1').to).toBe('/schedules?x=1&view=week')
  })

  test('the terminal link an outside tool builds is opened in place, never rewritten', () => {
    // A redirect would rebuild the address; it must reach TerminalView byte for byte.
    const href = '/terminal?bot=helperbot&cmd=%2Fcompact%20keep%20the%20plan'
    expect(parseRoute(href)).toEqual({ kind: 'tab', tab: 'terminal' })
  })

  test('only an address no page has falls back to Home', () => {
    expect(parseRoute('/nowhere')).toEqual({ kind: 'tab', tab: 'home', unknown: true })
    for (const p of PAGES) if (p.id !== 'home' && p.id !== 'setup') expect(parseRoute(p.path).tab).toBe(p.id)
  })
})

describe('the three places', () => {
  test('are Home, Unread, Activity, Reports, Brain and Schedules, each at a page of its own', () => {
    expect(DESTS.map(d => d.label)).toEqual(['Home', 'Unread', 'Activity', 'Reports', 'Brain', 'Schedules'])
    for (const d of DESTS) {
      const r = parseRoute(d.href)
      expect(r.kind).toBe('tab')
      expect(destOf(r)).toBe(d.id)
    }
  })

  test('every page sits under one of them, at an address no other page has', () => {
    const paths = PAGES.map(p => p.path)
    expect(new Set(paths).size).toBe(paths.length)
    for (const p of PAGES) expect([...DESTS.map(d => d.id), 'other']).toContain(p.dest)
  })

  test("a bot, its chat and New bot are under Bots; the old tabs are under Other or Schedules", () => {
    const lit = (href: string) => destOf(parseRoute(href))
    expect(lit('/bot/helperbot/memory')).toBe('bots')
    expect(lit(talkHref('helperbot'))).toBe('bots')
    expect(lit(detailsHref('helperbot')!)).toBe('bots')
    expect(lit('/new')).toBe('bots')
    expect(lit('/schedules/week')).toBe('schedules')
    for (const href of ['/boards', '/machines', '/usage', '/usage?tab=agents&window=week', '/access', '/about-you', '/agent-settings', '/links', '/terminal?bot=helperbot', '/setup', '/notifications', '/appearance']) expect(lit(href)).toBe('other')
  })
})

describe('no bottom tab bar', () => {
  // What is drawn with the browser's address set to `href` (no effects run when rendering to a string, so nothing is fetched).
  const at = (href: string, draw: () => string) => {
    const [pathname, search = ''] = href.split('?')
    const had = Object.getOwnPropertyDescriptor(globalThis, 'location')
    Object.defineProperty(globalThis, 'location', { value: { pathname, search: search ? `?${search}` : '' }, configurable: true, writable: true })
    try { return draw() } finally {
      if (had) Object.defineProperty(globalThis, 'location', had); else delete (globalThis as { location?: unknown }).location
    }
  }
  const draw = (href: string) => at(href, () => renderToStaticMarkup(createElement(App)))
  // Talk reads browser-only stores, so the page cannot be drawn to a string; the layout around it can.
  const layout = (href: string) => at(href, () => renderToStaticMarkup(createElement(AppLayout, { route: parseRoute(href), signOut: null })))

  test.each(['/settings', '/account'])('%s shows a not-found page with links back into the dashboard', href => {
    const html = draw(href)
    expect(html).toContain('<h1 class="m-0 text-lg font-semibold">Page not found</h1>')
    expect(html).not.toContain('Welcome')
    const links = html.match(/<nav aria-label="Dashboard pages"[^>]*>(.*?)<\/nav>/)?.[1] ?? ''
    expect(links).toMatch(/href="\/"[^>]*>Home<\/a>/)
    expect(links).toMatch(/href="\/machines"[^>]*>Computers<\/a>/)
    expect(links).toMatch(/href="\/access"[^>]*>Sign-in &amp; devices<\/a>/)
  })

  test('the sidebar Account row links to Sign-in & devices', () => {
    expect(layout('/')).toMatch(/<a[^>]*aria-label="Account"[^>]*href="\/access"/)
    expect(parseRoute('/access')).toMatchObject({ kind: 'tab', tab: 'access' })
  })

  const ROUTES = [
    '/', '/new', '/new?made=helperbot', '/setup', '/setup?on=ollama', '/nowhere', '/agenda', '/schedules/alpha/plant-check',
    '/bot/helperbot', '/bot/helperbot/chat', '/bot/helperbot/board', '/bot/helperbot/activity', '/bot/helperbot/schedules', '/bot/helperbot/memory?path=notes', '/bot/helperbot/settings',
    '/bot/helperbot%40demo-mac', '/bot/helperbot%40demo-mac/board',
    '/talk', '/talk?bot=helperbot&mode=chat',
    ...PAGES.map(p => p.path),
  ]

  test('no route is drawn with one: not the layout around it, and not the page in it', () => {
    for (const href of ROUTES) {
      const html = layout(href)
      expect(html).not.toContain('tabbar')
      expect(html).not.toContain('tab-i')
      // Setup's is bare: no bot list (the next test).
      expect(html).toMatch(/class="shell( talk-shell| chat-shell| bare)?"/)
    }
    for (const href of ROUTES.filter(h => !h.startsWith('/talk'))) {
      const html = draw(href)
      expect(html).not.toContain('tabbar')
      expect(html).toMatch(href.startsWith('/setup') ? /class="shell bare"/ : /class="shell( chat-shell)?"/)
    }
  })

  test('no page has the footer paragraph; only Talk gets the screen-high shell, with its phone rules in the CSS', () => {
    for (const href of ROUTES) {
      const html = layout(href)
      expect(html).not.toContain('<footer')
      expect(html).not.toContain('a live view of')
      expect(html.includes('talk-shell')).toBe(href.startsWith('/talk'))
    }
    const css = readFileSync(join(import.meta.dir, '../src/ui/styles.css'), 'utf8')
    expect(css).not.toMatch(/^footer\s*\{/m)
    expect(css).toMatch(/\.shell\.talk-shell\s*\{[^}]*top:\s*var\(--vv-top,\s*0px\);[^}]*height:\s*var\(--vvh,\s*100dvh\);[^}]*overflow:\s*hidden/)
    expect(css).toMatch(/\.shell\.chat-shell\s*\{[^}]*top:\s*var\(--vv-top,\s*0px\);[^}]*height:\s*var\(--vvh,\s*100dvh\);[^}]*overflow:\s*hidden/)
    // Standalone / notched iPhone: safe-area env() is defined once in :root and every .topbar rule clears var(--safe-top).
    expect(css.match(/env\(safe-area-inset-/g)?.length).toBe(4)
    expect(css).toMatch(/\.shell\.bare \.topbar\s*\{[^}]*padding:\s*calc\(6px \+ var\(--safe-top\)\)/)
    expect(css).toMatch(/@media \(max-width:\s*1023px\)\s*\{\s*\.topbar\s*\{[^}]*padding:\s*calc\(6px \+ var\(--safe-top\)\)/)
    expect(css).toMatch(/@media \(max-width:\s*859px\)\s*\{[\s\S]*?\.topbar,\s*\.shell\.bare \.topbar\s*\{[^}]*padding:\s*calc\(6px \+ var\(--safe-top\)\)/)
  })

  test('every route has the one header, with the one Menu button (closed to begin with) and the brand', () => {
    for (const href of ROUTES) {
      const html = layout(href)
      expect(html.split('<header class="topbar">').length - 1).toBe(1)
      expect(html).toContain('See Your AI')
      // Closed: no rows yet (the sheet is not drawn). The wide screen's bot list is.
      expect(html).not.toContain('class="menu-panel"')
      // Setup is one task: the brand only, no Menu and no bot list.
      if (href.startsWith('/setup')) {
        expect(html).not.toContain('aria-label="Menu"')
        expect(html).not.toContain('data-slot="sidebar"')
        continue
      }
      expect(html.split('aria-label="Menu"').length - 1).toBe(1)
      expect(html).toMatch(/aria-label="Menu" aria-expanded="false"/)
      expect(html).toContain('data-slot="sidebar"')
    }
    // The same on a page drawn whole.
    const home = draw('/')
    expect(home).toContain('<header class="topbar">')
    expect(home).toContain('aria-label="Menu"')
  })

  test('until the agent data arrives the header shows a blank picture and the short name, no initials and no @host', () => {
    pollStore.prime('bots', undefined)
    pollStore.prime('peers', undefined)
    for (const href of ['/bot/helperbot', '/bot/helperbot%40demo-mac']) {
      const header = layout(href).split('</header>')[0]!
      expect(header).toContain('data-testid="topbar-skeleton"')
      expect(header).not.toContain('data-testid="bot-picture"')
      expect(header).toContain('>helperbot</h1>')
      expect(header).not.toContain('@demo')
    }
  })

  test("a bot's page has the bot in the header (picture, name@host, Call and Menu); no other page does", () => {
    // The agent data as the page reads it once it has arrived.
    pollStore.prime('bots', { bots: [{ bot: 'helperbot', running: true, channels: [] }] })
    pollStore.prime('peers', { peers: [{ name: 'demo-mac', self: true, reachable: true, bots: [{ name: 'helperbot' }] }] })
    try { loadedHeaderChecks() } finally {
      pollStore.prime('bots', undefined)
      pollStore.prime('peers', undefined)
    }
  })

  const loadedHeaderChecks = () => {
    for (const href of ['/bot/helperbot', '/bot/helperbot/settings', '/bot/helperbot%40demo-mac']) {
      const html = layout(href)
      const header = html.slice(html.indexOf('<header class="topbar">'), html.indexOf('</header>'))
      expect(header).toContain('data-testid="topbar-bot"')
      expect(header).toContain('data-testid="bot-picture"')
      expect(header).toMatch(/<h1 class="topbar-bot-name"[^>]*>helperbot<span class="botname-host[^"]*"[^>]*>· /)
      if (!href.includes('%40')) expect(header).toContain('data-testid="bot-menu-button"')
      expect(header).not.toContain('nav-current')
      expect(header).not.toContain('wordmark')
    }
    expect(layout('/bot/helperbot%40demo-mac')).toMatch(/>helperbot<span class="botname-host[^"]*"[^>]*>· demo-mac<\/span>/)
    for (const href of ['/terminal', '/talk?bot=helperbot']) {
      const html = layout(href)
      expect(html).not.toContain('topbar-bot')
      expect(html).toContain('nav-current')
    }
    // A page with its own big title does not repeat it in the top bar.
    for (const href of ['/', '/new', '/activity', '/machines', '/schedules', '/usage', '/access']) {
      const html = layout(href)
      expect(html).not.toContain('topbar-bot')
      expect(html).not.toContain('nav-current')
    }
  }
  test('no page carries an "all bots" link: the Menu and the wordmark lead back to Bots', () => {
    for (const href of ['/bot/helperbot', '/bot/helperbot/settings', '/bot/helperbot/task/TASK-1', '/talk', '/talk?bot=helperbot', '/new', '/', '/more']) {
      const html = layout(href)
      expect(html).not.toContain('all bots')
      // An agent's page leaves the brand to the side menu: its picture and name take the room.
      if (href === '/bot/helperbot' || href === '/bot/helperbot/settings') expect(html.slice(html.indexOf('<header class="topbar">'), html.indexOf('</header>'))).not.toContain('wordmark')
      else expect(html).toContain('class="wordmark" href="/"')
      expect(html).toContain('aria-label="Menu"')
    }
    for (const href of ['/bot/helperbot', '/bot/helperbot/settings', '/new']) expect(draw(href)).not.toContain('all bots')
  })
})

describe('the phone menu', () => {
  const at = (href: string, badges?: Record<string, number>) => {
    const r = parseRoute(href)
    return menuItems({ kind: r.kind, tab: r.tab as PageId }, badges)
  }
  const current = (href: string) => at(href).filter(i => i.current).map(i => `${i.id}:${i.current}`)

  test('lists Home, Unread, Activity, Reports, Brain, Schedules, Usage, Boards and Computers, then each page of Settings, in order', () => {
    const items = at('/')
    expect(items.map(i => i.label)).toEqual(['Home', 'Unread', 'Activity', 'Reports', 'Brain', 'Schedules', ...OTHER_ITEMS.map(m => pageOf(m.page).label)])
    expect(items.map(i => i.group)).toEqual(['places', 'places', 'places', 'places', 'places', 'places', 'places', 'places', 'places', ...OTHER_ITEMS.slice(3).map(() => 'other' as const)])
    expect(items.slice(0, 6).map(i => i.href)).toEqual(DESTS.map(d => d.href))
    for (const i of items.slice(6)) expect(i.href).toBe(PAGES.find(p => p.id === i.id)!.path)
    // No "More" row, and Notifications is its own item, first in Settings. Icons are Lucide names, not emoji.
    expect(items.map(i => i.id)).not.toContain('more')
    expect(items[9]).toMatchObject({ id: 'notifications', label: 'Notifications', icon: 'notifications', href: '/notifications' })
    for (const i of items) expect(i.icon).toMatch(/^[a-z-]+$/)
    expect(new Set(items.map(i => i.id)).size).toBe(items.length)
    expect(new Set(items.map(i => i.href)).size).toBe(items.length)
  })

  test('marks the page shown as the page, and the place it is under as the location', () => {
    expect(current('/')).toEqual(['bots:page'])
    expect(current('/activity')).toEqual(['activity:page'])
    expect(current('/schedules')).toEqual(['schedules:page'])
    expect(current('/notifications')).toEqual(['notifications:page'])
    // A page of Other is that row alone: nothing above it is lit.
    expect(current('/usage')).toEqual(['usage:page'])
    expect(current('/terminal?bot=helperbot')).toEqual(['terminal:page'])
    // Pages that are under a place without being its page.
    for (const href of ['/bot/helperbot', '/bot/helperbot/memory', '/talk?bot=helperbot', '/new', '/new?made=helperbot']) expect(current(href)).toEqual(['bots:location'])
    expect(current('/schedules/week')).toEqual(['schedules:location'])
    expect(current('/schedules/alpha/plant-check')).toEqual(['schedules:location'])
    // An address no page has shows Home, so Bots is lit.
    expect(current('/nowhere')).toEqual(['bots:page'])
  })

  test('every page is marked in exactly one place or one row', () => {
    for (const p of PAGES) {
      const lit = at(p.path).filter(i => i.current === 'page')
      expect(lit.length).toBe(p.id === 'talk' ? 0 : 1)
    }
  })

  test('carries a count to its row and to the button, and shows none when there is none', () => {
    expect(menuBadge(at('/'))).toBe(0)
    expect(at('/').every(i => i.badge === 0)).toBe(true)
    const items = at('/', { activity: 3, notifications: 2 })
    expect(items.find(i => i.id === 'activity')!.badge).toBe(3)
    expect(items.find(i => i.id === 'notifications')!.badge).toBe(2)
    expect(items.filter(i => i.badge > 0).length).toBe(2)
    expect(menuBadge(items)).toBe(5)
    expect(badgeText(7)).toBe('7')
    expect(badgeText(99)).toBe('99')
    expect(badgeText(100)).toBe('99+')
  })

  test('folds the Settings rows under one "Settings" disclosure, closed, its rows still in the page', () => {
    const html = renderToStaticMarkup(createElement(MenuPanel, { items: at('/'), id: 'm', actions: { back() {}, forward() {}, reload() {} } }))
    expect(html.split('menu-label').length - 1).toBe(1)
    expect(OTHER_LABEL).toBe('Settings')
    expect(html).toMatch(new RegExp(`<details class="settings-fold[^"]*" data-testid="settings-fold"><summary class="menu-label[^"]*">.*?${OTHER_LABEL}</span>`))
    // Opened by itself where you are, so the current row is never hidden.
    expect(html).not.toMatch(/<details[^>]* open=""/)
    expect(renderToStaticMarkup(createElement(MenuPanel, { items: at('/access'), id: 'm', actions: { back() {}, forward() {}, reload() {} } }))).toMatch(/<details[^>]* open=""/)
    // Usage is a place: in sight above the fold, which stays closed on its page.
    expect(html.indexOf('>Usage<')).toBeLessThan(html.indexOf('menu-label'))
    expect(renderToStaticMarkup(createElement(MenuPanel, { items: at('/usage'), id: 'm', actions: { back() {}, forward() {}, reload() {} } }))).not.toMatch(/<details[^>]* open=""/)
    expect(html).not.toContain('>More<')
    expect(html).not.toContain('menu-i sub')
    expect(html.indexOf('Computers')).toBeLessThan(html.indexOf('menu-label'))
    expect(html.indexOf('menu-label')).toBeLessThan(html.indexOf('Notifications'))
    // Every link has the same indent, including Account alongside its actions button.
    const rows = [...html.matchAll(/<a [^>]*?class="([^"]*)"/g)].map(m => m[1]!.split(' '))
    expect(rows.length).toBeGreaterThan(5)
    for (const row of rows) expect(row).toEqual(expect.arrayContaining(['menu-i', 'px-3']))
  })

  test('draws every row as a link, the current one marked, and a count on its row', () => {
    const html = renderToStaticMarkup(createElement(MenuPanel, { items: at('/usage', { schedules: 4 }), id: 'm', actions: { back() {}, forward() {}, reload() {} } }))
    for (const i of at('/')) expect(html).toContain(`href="${i.href}"`)
    expect(html).toContain('aria-label="Menu"')
    expect(html.split('aria-current="page"').length - 1).toBe(1)
    expect(html.split('aria-current="location"').length - 1).toBe(0)
    expect(html).toMatch(/aria-current="page"[^>]*>(?:(?!<\/a>).)*Usage/)
    expect(html).toContain('aria-label="4 waiting"')
    expect(html.split('menu-badge').length - 1).toBe(1)
    // Back and Forward close it, and are the only rows that are not links (their own tests are below).
    expect(html.endsWith('Forward</span></button></nav>')).toBe(true)
    // The count is a shared Badge.
    expect(html).toMatch(/data-slot="badge" data-variant="count" class="[^"]*menu-badge[^"]*" aria-label="4 waiting"/)
    expect(html.split('<button').length - 1).toBe(2) // Back and Forward
    expect(html).toMatch(/<a[^>]*aria-label="Account"[^>]*href="\/access"/)
    expect(renderToStaticMarkup(createElement(MenuPanel, { items: at('/'), id: 'm', actions: { back() {}, forward() {}, reload() {} } }))).not.toContain('menu-badge')
  })
})

describe('the Menu button in the header', () => {
  const draw = (count: number) => renderToStaticMarkup(createElement(SidebarProvider, null, createElement(NavMenu, { count })))
  test('is a shared Button, closed, with the count in a shared Badge only when bots need you', () => {
    const html = draw(3)
    expect(html).toMatch(/<button data-slot="button"[^>]*class="[^"]*menu-btn[^"]*"[^>]*aria-label="Menu" aria-expanded="false" aria-haspopup="dialog"/)
    expect(html).toMatch(/data-slot="badge" data-variant="count" class="[^"]*menu-badge on-btn[^"]*" aria-label="3 need you"/)
    expect(draw(1)).toContain('aria-label="1 needs you"')
    expect(draw(0)).not.toContain('menu-badge')
  })
})

describe('Back, Forward and Reload', () => {
  // The panel is a plain function of its props: its tree is read for the buttons, and they are pressed.
  type El = { type?: unknown; props?: { className?: string; onClick?: () => void; children?: unknown } }
  const buttons = (node: unknown, out: El[] = []): El[] => {
    if (Array.isArray(node)) { for (const n of node) buttons(n, out); return out }
    const e = node as El
    if (!e || typeof e !== 'object') return out
    if (e.type === Button) out.push(e)
    return buttons(e.props?.children, out)
  }
  const none = { back() {}, forward() {}, reload() {} }

  test('Back and Forward are the last two rows, in that order, each a button; Reload is no row', () => {
    const html = renderToStaticMarkup(createElement(MenuPanel, { items: menuItems({ kind: 'tab', tab: 'home' }), id: 'm', actions: none }))
    expect(html.split('<button').length - 1).toBe(2)
    expect(html).toMatch(/>Back<\/span><\/button><button[^>]*><span[^>]*><svg[^>]*lucide-arrow-right[^>]*>.*?<\/svg><\/span><span class="l[^"]*">Forward<\/span><\/button><\/nav>$/)
    expect(html).not.toContain('Reload')
    // Shared Buttons, 44px rows, still carrying the marker class.
    expect(html.split('data-slot="button"').length - 1).toBe(html.split('menu-i ').length - 1)
    // The places and pages above them are links.
    expect(html.lastIndexOf('</a>')).toBeLessThan(html.indexOf('>Back<'))
  })

  test('each calls its own action, once, and closes the menu', () => {
    const calls: string[] = []
    let picked = 0
    const tree = MenuPanel({ items: [], id: 'm', onPick: () => { picked++ }, actions: { back: () => calls.push('back'), forward: () => calls.push('forward'), reload: () => calls.push('reload') } })
    const [back, forward] = buttons(tree)
    expect(calls).toEqual([])
    back!.props!.onClick!()
    expect(calls).toEqual(['back'])
    forward!.props!.onClick!()
    expect(calls).toEqual(['back', 'forward'])
    expect(picked).toBe(2)
  })

  test('are in the menu of every route', () => {
    for (const href of ['/', '/activity', '/bot/helperbot', '/talk', '/new', '/usage', '/setup']) {
      const r = parseRoute(href)
      const html = renderToStaticMarkup(createElement(MenuPanel, { items: menuItems({ kind: r.kind, tab: r.tab as PageId }), id: 'm', actions: none }))
      for (const w of ['>Back<', '>Forward<']) expect(html).toContain(w)
    }
  })

  test('Reload is a named icon button for the top row, which closes the menu and loads the page again', () => {
    expect(renderToStaticMarkup(createElement(ReloadButton, {}))).toMatch(/^<button[^>]*class="[^"]*size-11[^"]*"[^>]*aria-label="Reload"/)
    const calls: string[] = []
    const el = ReloadButton({ onPick: () => calls.push('close'), reload: () => calls.push('reload') }) as El
    el.props!.onClick!()
    expect(calls).toEqual(['close', 'reload'])
  })

  test('the real ones go through the browser: history back and forward, and a reload of the page', () => {
    const seen: string[] = []
    const had = { location: Object.getOwnPropertyDescriptor(globalThis, 'location'), history: Object.getOwnPropertyDescriptor(globalThis, 'history') }
    Object.defineProperty(globalThis, 'location', { value: { reload: () => seen.push('reload') }, configurable: true, writable: true })
    Object.defineProperty(globalThis, 'history', { value: { back: () => seen.push('back'), forward: () => seen.push('forward') }, configurable: true, writable: true })
    try { pageActions.back(); pageActions.forward(); pageActions.reload() } finally {
      for (const k of ['location', 'history'] as const) {
        if (had[k]) Object.defineProperty(globalThis, k, had[k]!); else delete (globalThis as Record<string, unknown>)[k]
      }
    }
    expect(seen).toEqual(['back', 'forward', 'reload'])
  })
})

describe('Other', () => {
  test('lists every other page, each once, in a fixed order: Usage, Boards and Computers as places, then Settings with Notifications first', () => {
    expect(OTHER_ITEMS.filter(i => i.place).map(i => i.page)).toEqual(['usage', 'boards', 'machines'])
    expect(OTHER_ITEMS.map(i => pageOf(i.page).label)).toEqual([
      'Usage', 'Boards', 'Computers', 'Notifications', 'Sign-in & devices', 'About you', 'Agent settings', 'Links', 'Terminal', 'Exposure', 'Appearance', 'Set up this computer',
    ])
    const under = PAGES.filter(p => p.dest === 'other').map(p => p.id).sort()
    expect(OTHER_ITEMS.map(i => i.page).sort()).toEqual(under)
    for (const i of OTHER_ITEMS) expect(i.blurb.length).toBeLessThan(70)
  })

  test('the old More address opens Notifications, which holds the notification rows', () => {
    expect(parseRoute('/more')).toMatchObject({ kind: 'moved', to: '/notifications' })
    expect(parseRoute('/more?x=1').to).toBe('/notifications?x=1')
    const html = renderToStaticMarkup(createElement(NotificationsView))
    expect(html).toContain('data-testid="notifications"')
    expect(html).toContain('>Notifications<')
  })
})

describe('the server', () => {
  let home = ''
  let route: ReturnType<typeof webRoute>
  beforeAll(() => {
    home = mkdtempSync(join(tmpdir(), 'syai-nav-'))
    mkdirSync(join(home, 'bots'))
    for (const b of ['alpha', 'beta']) {
      mkdirSync(join(home, 'brains', b), { recursive: true })
      writeFileSync(join(home, 'bots', `${b}.env`), `BOT_DIR=${home}/brains/${b}\n`)
    }
    route = webRoute({ port: 0, seeyouraiHome: home, hasSession: async () => false, remotePeers: async () => [] })
  })
  afterAll(() => rmSync(home, { recursive: true, force: true }))

  test('answers the app for every address, old and new', async () => {
    const all = [...OLD.map(([h]) => h), ...PAGES.map(p => p.path), '/schedules/week?x=1']
    for (const href of all) {
      const res = (await route(new Request(`http://127.0.0.1${href}`, { headers: { accept: 'text/html' } })))!
      expect(res.status).toBe(200)
      expect(await res.text()).toContain('src="/next.js?v=')
    }
  })

  test("the installed app's start page and its shortcuts open pages", async () => {
    const res = (await route(new Request('http://127.0.0.1/manifest.webmanifest')))!
    const m = (await res.json()) as { start_url: string; shortcuts: { short_name: string; url: string }[] }
    expect(parseRoute(m.start_url)).toEqual({ kind: 'tab', tab: 'home' })
    expect(m.shortcuts.map(s => s.short_name)).toEqual(['alpha', 'beta'])
    for (const s of m.shortcuts) expect(parseRoute(s.url)).toEqual({ kind: 'tab', tab: 'talk' })
  })
})
