// Every address the dashboard links to is a page of its own. An address no page has falls back
// to Fleet without a word, which is how "pick a bot in Bot Mail" and the home-screen shortcuts
// went nowhere for months. So: every link written in the code, and every shortcut the manifest
// hands out, must parse to a real page; an old address must be sent on, not dropped.

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { Glob } from 'bun'
import { webRoute } from '../src/commands/web-routes.ts'
import { chatHref, movedTo, talkModeOf } from '../src/ui/links.ts'

interface Route { kind: string; tab: string; bot?: string; to?: string; unknown?: true }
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
    for (const h of ['/new', '/fleet', '/setup', '/bot/demo', '/talk?bot=demo', '/terminal?bot=demo', '/mail?bot=demo', '/new?made=demo']) {
      expect(hrefs).toContain(h)
    }
    expect(links.length).toBeGreaterThan(15)
  })

  test('every one is a page, never the fallback and never an old address', () => {
    const dead = links
      .filter(l => !notAPage(l.href))
      .filter(l => { const r = parseRoute(l.href); return r.unknown || r.kind === 'moved' })
      .map(l => `${l.at} ${l.href}`)
    expect(dead).toEqual([])
  })
})

describe('routes', () => {
  test('a page parses to itself; an address no page has is marked, and shows Fleet', () => {
    expect(parseRoute('/')).toEqual({ kind: 'tab', tab: 'fleet' })
    expect(parseRoute('/mail?bot=helperbot')).toEqual({ kind: 'tab', tab: 'mail' })
    expect(parseRoute('/talk?bot=helperbot&mode=chat')).toEqual({ kind: 'tab', tab: 'talk' })
    expect(parseRoute('/nowhere')).toEqual({ kind: 'tab', tab: 'fleet', unknown: true })
  })

  test("/messages, the shortcuts' old address, is sent on to the bot's chat", () => {
    expect(parseRoute('/messages?bot=helperbot')).toEqual({ kind: 'moved', tab: 'fleet', to: '/talk?bot=helperbot&mode=chat' })
    expect(movedTo('/messages/', 'bot=a%20b')).toBe(chatHref('a b'))
    expect(movedTo('/messages', '')).toBe('/talk?mode=chat')
    expect(movedTo('/mail', 'bot=x')).toBeNull()
    // Where it is sent is a page.
    expect(parseRoute(parseRoute('/messages?bot=x').to!).unknown).toBeUndefined()
  })

  test("a bot's chat is the Talk page in its chat view, for any name", () => {
    const href = chatHref('a&b')
    expect(href).toBe('/talk?bot=a%26b&mode=chat')
    const q = href.split('?')[1]!
    expect(new URLSearchParams(q).get('bot')).toBe('a&b')
    expect(talkModeOf(q)).toBe('chat')
    expect(talkModeOf('mode=talk')).toBe('talk')
    expect(talkModeOf('mode=grid')).toBeNull()
    expect(talkModeOf('')).toBeNull()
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

  test("each opens its bot's chat", async () => {
    const route = webRoute({ port: 0, seeyouraiHome: home, hasSession: async () => false, remotePeers: async () => [] })
    const res = (await route(new Request('http://127.0.0.1/manifest.webmanifest')))!
    const { shortcuts } = (await res.json()) as { shortcuts: { short_name: string; url: string }[] }
    expect(shortcuts.map(s => s.short_name)).toEqual(['alpha', 'beta'])
    for (const s of shortcuts) {
      expect(parseRoute(s.url)).toEqual({ kind: 'tab', tab: 'talk' })
      expect(s.url).toBe(chatHref(s.short_name))
    }
  })
})
