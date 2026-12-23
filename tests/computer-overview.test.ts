// The Computers overview: totals, one summary per computer, the last-7-days line, and the cards that open each computer's page.

import { describe, expect, test } from 'bun:test'
import { createElement as h, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const ui = (f: string) => import(`../src/ui/${f}`)
type R = Record<string, unknown>
const { summarize, totals, runningWords, versionWords, trendWords, weekTrend, WEEK_MS } = (await ui('computer-overview.ts')) as {
  summarize(p: R[], w: R[], j: R[], c: R[], now: number, week?: R): (R & { name: string; to: string; self: boolean; online: boolean; jobsRunning: number; clonesRunning: number; trend: { jobs: number; runMs: number } | null })[]
  totals(r: R[]): R; runningWords(r: R): string | null; versionWords(r: R, note: string | null): string | null; trendWords(t: R, d: (ms: number) => string): string
  weekTrend(j: R[], names: string[], now: number): { jobs: number; runMs: number } | null; WEEK_MS: number
}
const { SummaryCard } = (await ui('views/MachinesView.tsx')) as { SummaryCard: (p: R) => ReactElement }
const { PAGES, OTHER_ITEMS, menuItems } = (await import('../src/lib/core/nav.ts')) as unknown as { PAGES: R[]; OTHER_ITEMS: R[]; menuItems(r: R): { id: string; href: string; group: string }[] }

const { withThisComputer } = (await ui('computer-overview.ts')) as { withThisComputer(p: R[], v?: string | null): R[] }

const { jobsOverview } = (await import('../src/workers/job-overview.ts')) as unknown as { jobsOverview(j: R[], c: R[], a: R): { counts: { running: number; waiting: number } } }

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
    job('demo-linux', { status: 'running', startedAt: NOW - 100, createdAt: NOW - 200 }),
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
    expect(totals(rows)).toEqual({ online: 2, of: 3, jobs: 1, waiting: 0, clones: 2 })
    expect(runningWords({ jobsRunning: 2, jobsWaiting: 0, clonesRunning: 1, agentsRunning: 0 })).toBe('2 jobs, 1 clone')
    expect(runningWords({ jobsRunning: 0, jobsWaiting: 0, clonesRunning: 0, agentsRunning: 0 })).toBeNull()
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

describe('running means running', () => {
  const jobs = [
    job('demo-linux', { id: 'run', status: 'running' }),
    job('demo-linux', { id: 'claimed', status: 'claimed' }),
    job('demo-linux', { id: 'asks', status: 'running', questions: [{ text: 'which?' }] }),
    job('demo-linux', { id: 'wait', status: 'queued' }),
    job('demo-linux', { id: 'done', status: 'done' }),
    job('demo-linux', { id: 'failed', status: 'failed' }),
    job('demo-linux', { id: 'clonejob', status: 'running', clone: { id: 'c1' } }),
    job('demo-linux', { id: 'live', status: 'running', instance: 'i-1' }),
  ]
  const clones = [{ id: 'c1', agent: 'helperbot', state: 'running', on: 'demo-linux' }]
  const rows = summarize([], [worker('demo-linux')], jobs, clones, NOW)

  test('waiting ones are said apart, and a clone is counted as a clone only', () => {
    expect(rows[0]).toMatchObject({ jobsRunning: 3, jobsWaiting: 1, clonesRunning: 1 })
    expect(totals(rows)).toMatchObject({ jobs: 3, waiting: 1, clones: 1 })
    expect(runningWords(rows[0]!)).toBe('3 jobs, 1 clone, 1 job waiting')
    expect(runningWords({ jobsRunning: 0, jobsWaiting: 2, clonesRunning: 0, agentsRunning: 0 })).toBe('2 jobs waiting')
  })
  test('the same numbers as the Jobs tab', () => {
    const counts = jobsOverview(jobs, [], { since: NOW }).counts
    expect(totals(rows)).toMatchObject({ jobs: counts.running, waiting: counts.waiting })
  })
})

describe('a worker that is off', () => {
  const seen = new Date(NOW - 3_600_000).toISOString()
  const off = (o: R = {}) => peer('demo-linux', { nodeId: 'n-lin', online: false, reachable: false, lastSeen: seen, ...o })
  const gone = (o: R = {}) => worker('demo-linux', { nodeId: 'n-lin', connected: false, lastSeen: NOW - 7_200_000, info: { version: '0.9.0' }, ...o })

  test('with its id known it is listed once, off, with the version heard last', () => {
    const rows = summarize([off()], [gone()], [], [], NOW)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ online: false, version: '1.0.0' })
    expect(summarize([off()], [gone({ lastSeen: NOW - 60_000 })], [], [], NOW)[0]!.version).toBe('0.9.0')
  })
  test('with no id it is not guessed: both stay, and its jobs are counted once', () => {
    const rows = summarize([off({ nodeId: undefined })], [gone()], [job('demo-linux', { status: 'queued' })], [], NOW)
    expect(rows).toHaveLength(2)
    expect(totals(rows)).toMatchObject({ waiting: 1 })
    expect(rows.find(r => r.worker)!.jobsWaiting).toBe(1)
  })
  test('two computers with the same name stay two, and a job counts for the worker only', () => {
    const rows = summarize([off({ nodeId: 'n-other' })], [gone({ connected: true })], [job('demo-linux', { status: 'running' })], [], NOW)
    expect(rows).toHaveLength(2)
    expect(totals(rows)).toMatchObject({ jobs: 1 })
    expect(rows.find(r => r.worker)!.jobsRunning).toBe(1)
  })
  test('a connected worker whose dashboard does not answer is not off, and says what runs there now', () => {
    const [row] = summarize([off()], [gone({ connected: true })], [], [], NOW)
    expect(row).toMatchObject({ online: true, version: '0.9.0' })
    const html = renderToStaticMarkup(h(SummaryCard, { row, newest: '1.0.0', trusted: false, onChanged: () => {} }))
    expect(html).toContain('Worker connected · dashboard')
    expect(html).toContain('Update available: 0.9.0')
    expect(html).not.toContain('up to date')
  })
  test('its card never says up to date, known version or not', () => {
    const card = (rows: R[]) => renderToStaticMarkup(h(SummaryCard, { row: rows[0], newest: '1.0.0', trusted: false, onChanged: () => {} }))
    for (const html of [card(summarize([off()], [gone()], [], [], NOW)), card(summarize([], [gone({ info: { version: '1.0.0', cpuCores: 1, memory: { totalBytes: 1, freeBytes: 1 }, disk: null } })], [], [], NOW))]) {
      expect(html).toContain('Last had v1.0.0 · off')
      expect(html).not.toContain('up to date')
    }
    const unknown = card(summarize([], [gone({ info: null })], [], [], NOW))
    expect(unknown).toContain('Version not known · off')
    expect(unknown).not.toContain('up to date')
  })
  test('the version line, on and off', () => {
    expect(versionWords({ online: true, version: '1.0.0+abc' }, 'up to date')).toBe('v1.0.0 · up to date')
    expect(versionWords({ online: true }, null)).toBeNull()
    expect(versionWords({ online: false, version: '1.0.0' }, 'up to date')).toBe('Last had v1.0.0 · off')
    expect(versionWords({ online: false }, 'up to date')).toBe('Version not known · off')
  })
})
