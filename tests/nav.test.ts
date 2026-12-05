// The navigation: four places (Bots, Activity, Schedules, More), More's list, and every address
// the dashboard ever had. An address is kept for good once it is out there (a bookmark, a
// home-screen shortcut, the terminal link an outside tool builds), so each old one must still
// open its page, or be sent on to the page it became. Nothing may fall back to Home unnoticed.

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { webRoute } from '../src/commands/web-routes.ts'
import { detailsHref, talkHref } from '../src/ui/links.ts'
import { DESTS, MORE_ITEMS, PAGES, pageAt, pageOf } from '../src/ui/nav.ts'

interface Route { kind: string; tab: string; to?: string; bot?: string; botTab?: string; unknown?: true }
// Imported by a computed name: these are browser files, outside the test tsconfig's libs.
const ui = (f: string) => import(`../src/ui/${f}`)
const { parseRoute, destOf } = (await ui('App.tsx')) as { parseRoute(p: string): Route; destOf(r: Route): string }
const { MoreView } = (await ui('views/MoreView.tsx')) as { MoreView: () => null }

/** Every address the dashboard has had, and the page it opens (`tab`) or where it is sent (`to`). */
const OLD: [string, { tab?: string; kind?: string; to?: string }][] = [
  ['/', { tab: 'home' }],
  ['/fleet', { to: '/' }],
  ['/talk', { tab: 'talk' }],
  ['/talk?bot=helperbot&mode=chat', { tab: 'talk' }],
  ['/talk?bot=helperbot', { tab: 'talk' }],
  ['/mail', { tab: 'mail' }],
  ['/mail?bot=helperbot', { tab: 'mail' }],
  ['/insights', { tab: 'insights' }],
  ['/agenda', { to: '/schedules' }],
  ['/grid', { to: '/schedules/week' }],
  ['/activity', { tab: 'activity' }],
  ['/usage', { tab: 'usage' }],
  ['/machines', { tab: 'machines' }],
  ['/machines/', { tab: 'machines' }],
  ['/terminal', { tab: 'terminal' }],
  ['/terminal?bot=helperbot&cmd=%2Fclear', { tab: 'terminal' }],
  ['/access', { tab: 'access' }],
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
    expect(parseRoute('/grid/').to).toBe('/schedules/week')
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

describe('the four places', () => {
  test('are Bots, Activity, Schedules and More, each at a page of its own', () => {
    expect(DESTS.map(d => d.label)).toEqual(['Bots', 'Activity', 'Schedules', 'More'])
    for (const d of DESTS) {
      const r = parseRoute(d.href)
      expect(r.kind).toBe('tab')
      expect(destOf(r)).toBe(d.id)
    }
  })

  test('every page sits under one of them, at an address no other page has', () => {
    const paths = PAGES.map(p => p.path)
    expect(new Set(paths).size).toBe(paths.length)
    for (const p of PAGES) expect(DESTS.map(d => d.id)).toContain(p.dest)
  })

  test("a bot, its chat and New bot are under Bots; the old tabs are under More or Schedules", () => {
    const lit = (href: string) => destOf(parseRoute(href))
    expect(lit('/bot/helperbot/memory')).toBe('bots')
    expect(lit(talkHref('helperbot'))).toBe('bots')
    expect(lit(detailsHref('helperbot')!)).toBe('bots')
    expect(lit('/new')).toBe('bots')
    expect(lit('/schedules/week')).toBe('schedules')
    for (const href of ['/machines', '/usage', '/capacity?window=week', '/access', '/links', '/mail', '/insights', '/terminal?bot=helperbot', '/setup']) expect(lit(href)).toBe('more')
  })
})

describe('More', () => {
  test('lists every page under More, each once, in a fixed order', () => {
    expect(MORE_ITEMS.map(i => pageOf(i.page).label)).toEqual([
      'Computers', 'Usage', 'Capacity', 'Sign-in & devices', 'Links', 'Bot Mail', 'Tool calls', 'Terminal', 'Set up this computer',
    ])
    const under = PAGES.filter(p => p.dest === 'more' && p.id !== 'more').map(p => p.id).sort()
    expect(MORE_ITEMS.map(i => i.page).sort()).toEqual(under)
  })

  test('draws each as a link to its page, with its one line', () => {
    const html = renderToStaticMarkup(createElement(MoreView))
    for (const i of MORE_ITEMS) {
      const p = pageOf(i.page)
      expect(html).toContain(`href="${p.path}"`)
      expect(html).toContain(i.blurb.replace(/'/g, '&#x27;'))
      expect(i.blurb.length).toBeLessThan(70)
    }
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
      expect(await res.text()).toContain('src="/next.js"')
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
