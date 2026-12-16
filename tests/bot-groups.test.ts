// Bot groups (lib/bot/bot-groups.ts): the file, the route and its access rule, the edits, and the list drawn
// with groups, the lead listed like any other agent, and the bots in none under "Other bots".

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { botGroupsPath, normalizeBotGroups, readBotGroups, writeBotGroups } from '../src/lib/bot/bot-groups.ts'
import { botGroupsRoutes } from '../src/commands/bot-groups.ts'
import { addGroup, deleteGroup, groupSections, moveBot, renameGroup, toggleGroup, type BotGroup } from '../src/ui/bot-groups.ts'
import { mkdtempSync } from './tmp'

let root: string
beforeEach(() => { root = realpathSync(mkdtempSync(join(tmpdir(), 'syai-groups-'))) })
afterEach(() => rmSync(root, { recursive: true, force: true }))

const g = (id: string, name: string, bots: string[] = [], collapsed = false): BotGroup => ({ id, name, collapsed, bots })

describe('the file', () => {
  test('missing, empty, corrupt or the wrong shape is no groups, never a crash', () => {
    expect(readBotGroups(root)).toEqual([])
    for (const text of ['', 'not json', '{"groups": 7}', '42', 'null', '[1,2]']) {
      writeFileSync(botGroupsPath(root), text)
      expect(readBotGroups(root)).toEqual([])
    }
    expect(readBotGroups(join(root, 'nowhere', 'deeper'))).toEqual([])
  })
  test('written and read back; a bot sits in one group; blank names and path-like ids are dropped', async () => {
    const saved = await writeBotGroups(root, [
      g('home', '  Home  ', ['gardenbot', 'helperbot', '../x', 'a@b']),
      g('proj', 'Projects', ['helperbot', 'tripbot'], true),
      { id: 'x', name: '   ', bots: [] }, 'junk', null,
    ])
    expect(saved).toEqual([g('home', 'Home', ['gardenbot', 'helperbot']), g('proj', 'Projects', ['tripbot'], true)])
    expect(readBotGroups(root)).toEqual(saved)
    expect(readdirSync(root)).toEqual(['bot-groups.json'])
    expect(JSON.parse(readFileSync(botGroupsPath(root), 'utf8')).groups).toHaveLength(2)
  })
  test('a missing or repeated group id is made new; bot IDs are the keys, a gone bot stays in the file', async () => {
    const out = normalizeBotGroups([{ name: 'A', bots: ['gonebot'] }, { id: 'same', name: 'B' }, { id: 'same', name: 'C' }])
    expect(new Set(out.map(x => x.id)).size).toBe(3)
    expect(out[0]!.bots).toEqual(['gonebot'])
  })
})

describe('the route', () => {
  const call = (method: string, body?: unknown, access: 'full' | 'login' | 'host' = 'full', path = '/api/bot-groups') => {
    const url = new URL(`http://127.0.0.1${path}`)
    return botGroupsRoutes(new Request(url.href, { method, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) }), url, { access }, { seeyouraiHome: root })
  }
  test('GET answers none, then what was saved, to any caller', async () => {
    expect(await (await call('GET', undefined, 'host'))!.json()).toEqual({ groups: [] })
    expect((await call('PUT', { groups: [g('h', 'Home', ['helperbot'])] }))!.status).toBe(200)
    expect(await (await call('GET', undefined, 'login'))!.json()).toEqual({ groups: [g('h', 'Home', ['helperbot'])] })
  })
  test('PUT needs full access: others get 403 and nothing is written', async () => {
    for (const access of ['login', 'host'] as const) expect([access, (await call('PUT', { groups: [g('h', 'Home')] }, access))!.status]).toEqual([access, 403])
    expect(readBotGroups(root)).toEqual([])
  })
  test('400 for a bad body, 405 for other methods, null for other paths', async () => {
    expect((await call('PUT', { groups: 'x' }))!.status).toBe(400)
    expect((await call('PUT', {}))!.status).toBe(400)
    expect((await call('POST', { groups: [] }))!.status).toBe(405)
    expect(await call('GET', undefined, 'full', '/api/bots')).toBeNull()
  })
  test('a home that cannot be written to answers 500, not a crash', async () => {
    writeFileSync(join(root, 'file'), '')
    const url = new URL('http://127.0.0.1/api/bot-groups')
    const r = await botGroupsRoutes(new Request(url.href, { method: 'PUT', body: JSON.stringify({ groups: [g('h', 'Home')] }) }), url, { access: 'full' }, { seeyouraiHome: join(root, 'file', 'sub') })
    expect(r!.status).toBe(500)
  })
})

describe('the edits and the sections', () => {
  const bots = ['gardenbot', 'helperbot', 'tripbot'].map(bot => ({ bot }))
  test('no groups: one ungrouped section holding every bot', () => {
    expect(groupSections(bots, [])).toEqual([{ group: null, bots }])
  })
  test('groups in the owner\'s order, bots keep list order, the rest last; a gone bot is not shown; an empty group stays', () => {
    const s = groupSections(bots, [g('p', 'Projects', ['tripbot', 'gonebot']), g('e', 'Empty'), g('h', 'Home', ['helperbot'])])
    expect(s.map(x => [x.group?.name ?? null, x.bots.map(b => b.bot)])).toEqual([['Projects', ['tripbot']], ['Empty', []], ['Home', ['helperbot']], [null, ['gardenbot']]])
  })
  test('nothing ungrouped: no "other" section once groups exist', () => {
    expect(groupSections(bots, [g('a', 'All', ['gardenbot', 'helperbot', 'tripbot'])]).map(x => x.group?.id)).toEqual(['a'])
  })
  test('new, rename, collapse, move, delete: a bot is never lost', () => {
    let gs = addGroup([], '  Home ')
    gs = addGroup(gs, 'Projects')
    expect(addGroup(gs, '  ')).toEqual(gs)
    const [h, p] = gs.map(x => x.id) as [string, string]
    expect(new Set([h, p]).size).toBe(2)
    gs = moveBot(gs, 'helperbot', h)
    gs = moveBot(gs, 'helperbot', p)
    expect(gs.map(x => x.bots)).toEqual([[], ['helperbot']])
    gs = toggleGroup(renameGroup(gs, p, 'Work'), p)
    expect(gs[1]).toMatchObject({ name: 'Work', collapsed: true })
    expect(renameGroup(gs, p, ' ')).toEqual(gs)
    expect(moveBot(gs, 'helperbot', null).flatMap(x => x.bots)).toEqual([])
    const after = deleteGroup(gs, p)
    expect(groupSections(bots, after)).toEqual([{ group: after[0]!, bots: [] }, { group: null, bots }])
  })
})

describe('the list drawn', () => {
  const ui = (f: string) => import(`../src/ui/${f}`)
  const T0 = Date.parse('2026-12-02T14:53:00Z')
  const line = (text: string, m: number) => ({ direction: 'out', text, ts: new Date(T0 - m * 60_000).toISOString(), replies: 1 })
  const bots = [
    { bot: 'helperbot', running: true, channels: [], lastChat: line('On it.', 2) },
    { bot: 'tripbot', running: true, channels: [], lastChat: line('Ferry at nine.', 3) },
    { bot: 'gardenbot', running: true, channels: [], lead: true, lastChat: line('Peas are in.', 4) },
    { bot: 'kitebot', running: true, channels: [], lastChat: line('Wind is up.', 5) },
  ]
  test('the lead sits in the list like any other agent (not pinned); grouped bots under their group; the rest under Other bots; a collapsed group hides its bots', async () => {
    const { pollStore } = (await ui('shared-poll.ts')) as { pollStore: { prime(k: string, d: unknown): void } }
    const { AppLayout } = (await ui('components/AppLayout.tsx')) as { AppLayout: (p: Record<string, unknown>) => null }
    const { parseRoute } = (await ui('App.tsx')) as { parseRoute(p: string): Record<string, unknown> }
    pollStore.prime('bots', { bots })
    pollStore.prime('peers', { peers: [{ name: 'demo-host', self: true, reachable: true, ip: '', port: 0, bots: [] }] })
    pollStore.prime('bot-groups', { groups: [g('h', 'Home', ['helperbot', 'gardenbot']), g('p', 'Projects', ['tripbot'], true)] })
    const had = Object.getOwnPropertyDescriptor(globalThis, 'location')
    Object.defineProperty(globalThis, 'location', { value: { pathname: '/', search: '' }, configurable: true, writable: true })
    let html = ''
    // The fixtures' times are fixed around T0, so "now" is too (nobody is idle for 7 days and folded into Sleeping).
    const realNow = Date.now
    Date.now = () => T0
    try { html = renderToStaticMarkup(createElement(AppLayout as never, { route: parseRoute('/'), signOut: null })) } finally {
      Date.now = realNow
      if (had) Object.defineProperty(globalThis, 'location', had); else delete (globalThis as { location?: unknown }).location
      pollStore.prime('bot-groups', { groups: [] })
    }
    // No pinned slot. The lead is in Home with helperbot (it keeps its star); Projects is collapsed (tripbot hidden); kitebot is under Other agents.
    expect(html).not.toContain('data-testid="sidebar-lead"')
    expect(html).not.toContain('data-testid="sidebar-lead-divider"')
    expect([...html.matchAll(/data-testid="sidebar-bot" data-bot="([^"]+)"/g)].map(m => m[1])).toEqual(['helperbot', 'gardenbot', 'kitebot'])
    expect(html).toContain('data-testid="lead-star"')
    expect([...html.matchAll(/data-testid="group-name">([^<]+)</g)].map(m => m[1])).toEqual(['Home', 'Projects'])
    expect(html).toContain('Other agents')
    // Every row has the ⋯ that opens its menu (Move to group is in it, bot-menu.test.ts).
    expect(html).toContain('aria-label="More for helperbot"')
    expect(html).toContain('aria-label="More for gardenbot"')
    // The ⋯ floats over the row's edge: no reserved gap (so the chip stays flush right), except on touch.
    expect(html).toContain('group-has-data-[sidebar=menu-action]/menu-item:pr-2')
    expect(html).toContain('pointer-coarse:group-has-data-[sidebar=menu-action]/menu-item:pr-10')
    expect(html).toContain('data-testid="group-new"')
  })
})
