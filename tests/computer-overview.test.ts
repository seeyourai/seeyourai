// The Computers overview: totals, one summary per computer, the last-7-days line, and the cards that open each computer's page.

import { describe, expect, test } from 'bun:test'
import { createElement as h, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const ui = (f: string) => import(`../src/ui/${f}`)
type R = Record<string, unknown>
const { summarize, totals, runningWords, trendWords, weekTrend, WEEK_MS } = (await ui('computer-overview.ts')) as {
  summarize(p: R[], w: R[], j: R[], c: R[], now: number, week?: R): (R & { name: string; to: string; self: boolean; online: boolean; jobsRunning: number; clonesRunning: number; trend: { jobs: number; runMs: number } | null })[]
  totals(r: R[]): R; runningWords(r: R): string | null; trendWords(t: R, d: (ms: number) => string): string
  weekTrend(j: R[], names: string[], now: number): { jobs: number; runMs: number } | null; WEEK_MS: number
}
const { SummaryCard } = (await ui('views/MachinesView.tsx')) as { SummaryCard: (p: R) => ReactElement }
const { PAGES, OTHER_ITEMS, menuItems } = (await import('../src/lib/core/nav.ts')) as unknown as { PAGES: R[]; OTHER_ITEMS: R[]; menuItems(r: R): { id: string; href: string; group: string }[] }

const { withThisComputer } = (await ui('computer-overview.ts')) as { withThisComputer(p: R[], v?: string | null): R[] }

const NOW = 1_800_000_000_000
const peer = (name: string, o: R = {}): R => ({ name, ip: '100.64.0.1', os: 'linux', online: true, reachable: true, self: false, version: '1.0.0', hostname: name, port: 3000, bots: [], ...o })
const worker = (name: string, o: R = {}): R => ({ name, createdAt: 0, job: null, connected: true, lastSeen: null, info: null, ...o })
const job = (worker: string, o: R = {}): R => ({ id: 'j', worker, status: 'done', createdAt: 0, ...o })

describe('the new pages', () => {
  test('About you and Agent settings are pages under Other, next to Sign-in & devices', () => {
    for (const [id, path] of [['about-you', '/about-you'], ['agent-settings', '/agent-settings']] as const) {
      expect(PAGES.find(p => p.id === id)).toMatchObject({ path, dest: 'other' })
      expect(OTHER_ITEMS.some(i => i.page === id)).toBe(true)
    }
    const ids = menuItems({ kind: 'tab', tab: 'home' }).filter(i => i.group === 'other').map(i => i.id)
    expect(ids.indexOf('about-you')).toBe(ids.indexOf('access') + 1)
  })
})

describe('the summaries', () => {
  const peers = [peer('demo-mac', { nodeId: 'n2', reachable: false }), peer('demo-host', { self: true, nodeId: 'n1' })]
  const workers = [worker('demo-linux', { info: { version: '2.0.0', cpuCores: 8, memory: { totalBytes: 8, freeBytes: 4 }, disk: null } })]
  const jobs = [
    job('this-computer', { startedAt: NOW - 3_600_000, endedAt: NOW - 1_800_000, outcome: 'done' }),
    job('demo-linux', { startedAt: NOW - 100, createdAt: NOW - 200 }),
    job('demo-linux', { startedAt: NOW - WEEK_MS * 2, endedAt: NOW - WEEK_MS * 2 + 5, outcome: 'done' }),
  ]
  const clones = [{ id: 'c1', agent: 'helperbot', state: 'running', on: 'demo-linux' }, { id: 'c2', agent: 'helperbot', state: 'running' }]
  const rows = summarize(peers, workers, jobs, clones, NOW)

  test('this computer first, then the online ones, a worker that is no listed computer as its own', () => {
    expect(rows.map(r => r.name)).toEqual(['demo-host', 'demo-linux', 'demo-mac'])
    expect(rows.map(r => r.to)).toEqual(['this-computer', 'demo-linux', 'demo-mac'])
  })
  test('what runs there now, and the totals', () => {
    expect(rows.map(r => [r.jobsRunning, r.clonesRunning])).toEqual([[0, 1], [1, 1], [0, 0]])
    expect(totals(rows)).toEqual({ online: 2, of: 3, jobs: 1, clones: 2 })
    expect(runningWords({ jobsRunning: 2, clonesRunning: 1, agentsRunning: 0 })).toBe('2 jobs, 1 clone')
    expect(runningWords({ jobsRunning: 0, clonesRunning: 0, agentsRunning: 0 })).toBeNull()
  })
  test('the last 7 days counts only ended jobs inside the week, and shows nothing without any', () => {
    expect(rows[0]!.trend).toEqual({ jobs: 1, runMs: 1_800_000 })
    expect(rows[1]!.trend).toBeNull()
    expect(weekTrend([], ['x'], NOW)).toBeNull()
    expect(trendWords({ jobs: 1, runMs: 1_800_000 }, ms => `${ms / 60000}m`)).toBe('Last 7 days: 1 job, 30m of run time')
    expect(trendWords({ jobs: 3, runMs: 0 }, () => '')).toBe('Last 7 days: 3 jobs')
  })
})

describe('a computer card', () => {
  const row = summarize([peer('demo-host', { self: true })], [], [job('this-computer', { startedAt: NOW - 60_000, endedAt: NOW - 30_000, outcome: 'done' })], [], Date.now() + 0)[0]!
  test('opens that computer\'s page, with its state, version and trust', () => {
    const html = renderToStaticMarkup(h(SummaryCard, { row, newest: null, trusted: true, onChanged: () => {} }))
    expect(html).toContain('href="/machines/this-computer"')
    expect(html).toContain('demo-host')
    expect(html).toContain('v1.0.0')
    expect(html).toContain('computer-trusted')
    expect(html).toContain('Nothing running')
  })
  test('a worker card links by the worker name; no trend line without data', () => {
    const w = summarize([], [worker('demo-linux', { info: { version: '2.0.0', cpuCores: 4, memory: { totalBytes: 8e9, freeBytes: 4e9 }, disk: { totalBytes: 1e11, freeBytes: 5e10 } } })], [], [], NOW)[0]!
    const html = renderToStaticMarkup(h(SummaryCard, { row: w, newest: null, trusted: false, onChanged: () => {} }))
    expect(html).toContain('href="/machines/demo-linux"')
    expect(html).toContain('4 CPU')
    expect(html).toContain('RAM')
    expect(html).not.toContain('computer-trend')
    expect(html).not.toContain('computer-trusted')
  })
})

describe('a lone install', () => {
  test('lists this computer, online, with its version: 1/1', () => {
    const rows = summarize(withThisComputer([], '1.2.3'), [], [], [], NOW)
    expect(rows.map(r => [r.to, r.self, r.online, r.version])).toEqual([['this-computer', true, true, '1.2.3']])
    expect(totals(rows)).toMatchObject({ online: 1, of: 1 })
  })
  test('never twice: a listed self stays as it is, other computers keep their place', () => {
    const self = peer('demo-host', { self: true })
    expect(withThisComputer([self, peer('demo-mac')])).toHaveLength(2)
    const rows = summarize(withThisComputer([peer('demo-mac')], '1.0.0'), [], [], [], NOW)
    expect(rows.map(r => r.name)).toEqual(['This computer', 'demo-mac'])
  })
  test('its card shows the version and the Update action', () => {
    const rows = summarize(withThisComputer([], '1.0.0'), [], [], [], NOW)
    const u = { info: { version: '1.0.0', latest: '1.1.0', binary: true, available: true, target: '1.1.0', run: null }, phase: { kind: 'idle' }, press: () => {} }
    const html = renderToStaticMarkup(h(SummaryCard, { row: rows[0], newest: '1.1.0', trusted: false, onChanged: () => {}, selfUpdate: u }) as ReactElement)
    expect(html).toContain('v1.0.0')
    expect(html).toContain('This computer')
    expect(html).toContain('Update available')
    expect(html).toContain('>Update<')
    expect(html).not.toContain('up to date')
  })
})

test('the week the jobs route totals is shown, added over both names of this computer; without it the records are counted', () => {
  const peers = [peer('demo-host', { self: true })]
  const week = { 'demo-host': { jobs: 2, runMs: 5 }, 'this-computer': { jobs: 998, runMs: 10 } }
  const running = [job('this-computer', { status: 'running' })]
  expect(summarize(peers, [], running, [], NOW, week)[0]).toMatchObject({ jobsRunning: 1, trend: { jobs: 1000, runMs: 15 } })
  expect(summarize(peers, [], [job('this-computer', { outcome: 'done', endedAt: NOW })], [], NOW)[0]!.trend).toEqual({ jobs: 1, runMs: 0 })
  expect(summarize(peers, [], [], [], NOW, {})[0]!.trend).toBeNull()
})
