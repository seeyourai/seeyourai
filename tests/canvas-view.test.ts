// The canvas's `view`: which pages a bot may put in the frame, and that it can never be pointed
// off this dashboard (lib/channels/canvas-view.ts).

import { describe, expect, test } from 'bun:test'
import { checkViewPath, embedSrc, MAX_VIEW_CHARS, viewablePages } from '../src/lib/channels/canvas-view.ts'
import { PAGES } from '../src/ui/nav.ts'
import { BOT_TABS } from '../src/ui/bot-tabs.ts'

const path = (v: unknown): string => {
  const r = checkViewPath(v)
  if (!r.ok) throw new Error(r.error)
  return r.path
}
const refused = (v: unknown): string => {
  const r = checkViewPath(v)
  if (r.ok) throw new Error(`accepted ${JSON.stringify(v)} as ${r.path}`)
  return r.error
}

describe('a view is a page of this dashboard', () => {
  test('every real page is accepted, but the ones that must not be framed', () => {
    for (const p of PAGES) {
      if (['/talk', '/terminal', '/setup', '/access'].includes(p.path)) expect(refused(p.path)).toContain('cannot be shown')
      else expect(path(p.path)).toBe(p.path)
    }
    for (const t of BOT_TABS) {
      if (t.id === 'chat') expect(refused('/bot/helperbot/chat')).toContain('no such page')
      else expect(path(`/bot/helperbot/${t.id}`)).toBe(`/bot/helperbot/${t.id}`)
    }
  })
  test('the list the bot is told is the list that works', () => {
    for (const p of viewablePages()) expect(checkViewPath(p.replace('<name>', 'helperbot')).ok).toBe(true)
  })
  test('a query is kept, a trailing slash is not, and the bot cannot set `embed` itself', () => {
    expect(path('/schedules?day=2026-12-05')).toBe('/schedules?day=2026-12-05')
    expect(path('/schedules/')).toBe('/schedules')
    expect(path('/schedules?embed=0&day=1')).toBe('/schedules?day=1')
    expect(path('/schedules?embed=1')).toBe('/schedules')
  })
  test('the frame address turns embed mode on, with or without a query', () => {
    expect(embedSrc('/schedules')).toBe('/schedules?embed=1')
    expect(embedSrc('/schedules?day=1')).toBe('/schedules?day=1&embed=1')
  })
})

describe('a view can never leave the dashboard', () => {
  const OFF = [
    '//evil.example', '//evil.example/schedules', 'https://evil.example/', 'http://evil.example', 'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>', '/\\evil.example', '\\\\evil.example', '/\\/evil.example', 'evil.example/schedules',
    'schedules', '', ' /schedules', '/schedules ', '/schedules\n', '/sched\u0000ules',
    // encoded variants: an escaped slash, backslash or dot is how a filter is walked around
    '/%2f%2fevil.example', '/%2F/evil.example', '/%5cevil.example', '/%2e%2e/schedules', '/schedules/%2e%2e/%2e%2e/etc', '/%252e%252e/',
    '/schedules%00', '/schedules%0d%0a', '%2f%2fevil.example',
    // dots
    '/..', '/../schedules', '/schedules/..', '/schedules/../talk', '/schedules/./', '/./schedules',
    // fragments, empty segments
    '/schedules#x', '/schedules//x', '/bot//board', '/bot/helperbot//board',
    // pages that are not pages
    '/api/bot/helperbot/canvas', '/api/fleet', '/ws/chat/helperbot/voice', '/next.js', '/login', '/auth/anything', '/icon.svg', '/bot', '/bot/helperbot', '/bot/helperbot/nope', '/bot/helperbot/board/x', '/nope',
    // a query that tries to carry something
    '/schedules?next=https://evil.example', '/schedules?x=<script>', '/schedules?x=a b', '/schedules?x=a\\b', '/schedules?x=a#b', '/schedules?x="',
  ]
  for (const v of OFF) test(`refuses ${JSON.stringify(v)}`, () => { refused(v) })
  test('refuses what is not a string, and a path that is too long', () => {
    for (const v of [null, undefined, 5, {}, [], ['/schedules'], true]) refused(v)
    refused(`/schedules?${'a'.repeat(MAX_VIEW_CHARS)}`)
  })
  test('a bot name in a tab path may only be a bot name', () => {
    refused('/bot/-bad/board')
    refused(`/bot/${'a'.repeat(80)}/board`)
    path('/bot/helper.bot-2/board')
  })
  test('nothing accepted can be read as another origin', () => {
    // Whatever gets through, resolved against an origin, stays on it.
    for (const p of (PAGES.map(p => p.path) as string[]).concat(['/bot/a/board', '/schedules?x=1&y=a%20b'])) {
      const r = checkViewPath(p)
      if (r.ok) expect(new URL(embedSrc(r.path), 'https://dash.example').origin).toBe('https://dash.example')
    }
  })
})
