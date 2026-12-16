// Every address the dashboard links to is a page of its own. An address no page has falls back
// to Fleet without a word, which is how "pick a bot in Bot Mail" and the home-screen shortcuts
// went nowhere for months. So: every link written in the code, and every shortcut the manifest
// hands out, must parse to a real page; an old address must be sent on, not dropped.

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { Glob } from 'bun'
import { webRoute } from '../src/commands/web-routes.ts'
import { boardViewOf } from '../src/ui/bot-tabs.ts'
import { detailsHref, detailsMenu, movedTo, talkHref } from '../src/ui/links.ts'
import { mkdtempSync } from './tmp'

interface Route { kind: string; tab: string; bot?: string; botTab?: string; to?: string; unknown?: true }
// By a variable: a fixed path would put browser code in the server's typecheck.
const ui = (p: string) => import(`../src/ui/${p}`)
const { parseRoute } = (await ui('App.tsx')) as { parseRoute(p: string): Route }

const SRC = join(import.meta.dir, '..', 'src')

/** Not a page of the app: what the server answers itself (the API, files, its own pages). */
const notAPage = (href: string): boolean => {
  const path = href.split('?')[0]!
  return path.startsWith('/api/') || /\.[a-z]+$/.test(path) || path === '/login' || path === '/mcp'
}

/** The string literal starting at `i` (just after its opening quote), with every `${…}` as `demo`.
 *  A template's `${…}` may hold quotes and templates of its own: they are skipped. */
function literalAt(text: string, i: number, quote: string): string {
  let out = ''
  while (i < text.length && text[i] !== quote) {
    if (quote === '`' && text.startsWith('${', i)) {
      let depth = 0
      for (; i < text.length; i++) {
        if (text[i] === '{') depth++
        else if (text[i] === '}' && --depth === 0) break
      }
      out += 'demo'
    } else out += text[i]
    i++
  }
  return out
}

/** Each dashboard address written in the code, with where it is. */
function linksInCode(): { at: string; href: string }[] {
  // In the app: navigate('/x'), to="/x", href={`/x`}, const url = `/x`, name => `/x`.
  const inApp = /(?:navigate\(|\bto=\{?|\bhref=\{?|\b(?:url|href|again)\s*=\s*|=>\s*)(['"`])(?=\/[a-z])/g
  // Anywhere: a full dashboard address, `http://host:4300/x` or `…:${DAEMON_PORT}/x`, inside a template.
  const full = /(?::4300|DAEMON_PORT\})(?=\/[a-z])/g
  const out: { at: string; href: string }[] = []
  for (const file of new Glob('**/*.{ts,tsx}').scanSync(SRC)) {
    const text = readFileSync(join(SRC, file), 'utf8')
    const add = (index: number, href: string) =>
      out.push({ at: `${relative(join(SRC, '..'), join(SRC, file))}:${text.slice(0, index).split('\n').length}`, href: href.replace(/[.,)]+$/, '') })
    for (const m of text.matchAll(inApp)) add(m.index, literalAt(text, m.index + m[0].length, m[1]!))
    for (const m of text.matchAll(full)) add(m.index, literalAt(text, m.index + m[0].length, '`').split(/\s/)[0]!)
  }
  return out
}

describe('links in the code', () => {
  const links = linksInCode()

  test('the scan finds the links it is meant to', () => {
    const hrefs = links.map(l => l.href)
    // One of each kind of context, so a scan that stops matching cannot pass by finding nothing.
    for (const h of ['/new', '/setup', '/bot/demo', '/talk?bot=demo', '/terminal?bot=demo', '/new?made=demo']) {
      expect(hrefs).toContain(h)
    }
    expect(links.length).toBeGreaterThan(15)
  })

  test('every one is a page, never the fallback and never an old address', () => {
    const dead = links
      .filter(l => !notAPage(l.href))
      // The member messenger (src/ui/messenger.ts) has its own addresses, /m/<agent>: checked by its own router
      // (tests/messenger.test.tsx). Not imported here: it is a browser module.
      .filter(l => !(l.at.startsWith('src/ui/messenger') && /^\/m\/[^/?#]+$/.test(l.href)))
      .filter(l => { const r = parseRoute(l.href); return r.unknown || r.kind === 'moved' })
      .map(l => `${l.at} ${l.href}`)
    expect(dead).toEqual([])
  })
})

describe('routes', () => {
  test('agent-opened views resolve to tabs of the agent who requested them', async () => {
    const { canvasViewHref } = (await ui('canvas/navigation.ts')) as {
      canvasViewHref(bot: string, view: import('../src/lib/channels/canvas-navigation.ts').CanvasView): string
    }
    for (const tab of ['board', 'schedules', 'activity'] as const) {
      expect(parseRoute(canvasViewHref('helperbot', tab))).toMatchObject({ bot: 'helperbot', botTab: tab })
    }
    const timeline = canvasViewHref('helperbot', 'board-timeline')
    expect(parseRoute(timeline)).toMatchObject({ bot: 'helperbot', botTab: 'board' })
    expect(boardViewOf(timeline)).toBe('timeline')
  })

  test('a page parses to itself; an address no page has is marked, and shows Home', () => {
    expect(parseRoute('/')).toEqual({ kind: 'tab', tab: 'home' })
    expect(parseRoute('/talk?bot=helperbot&mode=chat')).toEqual({ kind: 'tab', tab: 'talk' })
    expect(parseRoute('/nowhere')).toEqual({ kind: 'tab', tab: 'home', unknown: true })
  })

  test("/messages, the shortcuts' old address, is sent on to Talk with the bot", () => {
    expect(parseRoute('/messages?bot=helperbot')).toEqual({ kind: 'moved', tab: 'home', to: '/talk?bot=helperbot' })
    expect(movedTo('/messages/', 'bot=a%20b')).toBe(talkHref('a b'))
    expect(movedTo('/messages', '')).toBe('/talk')
    // The old Bot Mail page is gone, with no redirect: it is an unknown address.
    expect(movedTo('/mail', 'bot=x')).toBeNull()
    expect(parseRoute('/mail')).toEqual({ kind: 'tab', tab: 'home', unknown: true })
    // Where it is sent is a page.
    expect(parseRoute(parseRoute('/messages?bot=x').to!).unknown).toBeUndefined()
  })

})

describe("tapping a bot, and Talk's way out to its page", () => {
  test('a bot opens its Talk page, for any name', () => {
    const href = talkHref('a&b')
    expect(href).toBe('/talk?bot=a%26b')
    expect(parseRoute(href)).toEqual({ kind: 'tab', tab: 'talk' })
    expect(new URLSearchParams(href.split('?')[1]).get('bot')).toBe('a&b')
    expect(talkHref('codebot@demo-mac')).toBe('/talk?bot=codebot%40demo-mac')
  })
  test("the bot's name opens its page on Settings; a bot on another computer has none here", () => {
    expect(detailsHref('helperbot')).toBe('/bot/helperbot/settings')
    expect(parseRoute(detailsHref('helperbot')!)).toMatchObject({ kind: 'bot', bot: 'helperbot', botTab: 'settings' })
    expect(detailsHref('codebot@demo-mac')).toBeNull()
  })
  test('the ⓘ menu: Settings first, then Activity, Usage, Schedules, Memory, each a real page', () => {
    const items = detailsMenu('helperbot')
    expect(items.map(i => i.label)).toEqual(['Settings', 'Activity', 'Usage', 'Schedules', 'Memory & learning'])
    expect(items.map(i => i.href)).toEqual(['/bot/helperbot/settings', '/bot/helperbot/activity', '/usage', '/bot/helperbot/schedules', '/bot/helperbot/memory'])
    for (const i of items) expect(parseRoute(i.href).unknown).toBeUndefined()
    expect(parseRoute(items[1]!.href)).toMatchObject({ kind: 'bot', botTab: 'activity' })
    expect(detailsMenu('codebot@demo-mac')).toEqual([])
  })
})

describe('the home-screen shortcuts', () => {
  let home = ''
  beforeAll(() => {
    home = mkdtempSync(join(tmpdir(), 'syai-dashboard-links-'))
    mkdirSync(join(home, 'bots'))
    for (const b of ['alpha', 'beta']) {
      mkdirSync(join(home, 'brains', b), { recursive: true })
      writeFileSync(join(home, 'bots', `${b}.env`), `BOT_DIR=${home}/brains/${b}\n`)
    }
  })
  afterAll(() => rmSync(home, { recursive: true, force: true }))

  test("each opens Talk with its bot", async () => {
    const route = webRoute({ port: 0, seeyouraiHome: home, hasSession: async () => false, remotePeers: async () => [] })
    const res = (await route(new Request('http://127.0.0.1/manifest.webmanifest')))!
    const { shortcuts } = (await res.json()) as { shortcuts: { name: string; short_name: string; url: string }[] }
    expect(shortcuts.map(s => s.short_name)).toEqual(['alpha', 'beta'])
    for (const s of shortcuts) {
      expect(parseRoute(s.url)).toEqual({ kind: 'tab', tab: 'talk' })
      expect(s.url).toBe(talkHref(s.short_name))
      expect(s.name).toBe(`Talk to ${s.short_name}`)
    }
  })
})
