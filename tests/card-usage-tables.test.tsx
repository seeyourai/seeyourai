// The Usage page's card cost tables (components/CardUsageTables.tsx). Invented data only.

import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { CardUsagePlace, CardUsageReport } from '../src/ui/api.ts'
import { jobUsageReport } from '../src/lib/jobs/job-usage.ts'
import { accountFor, CardUsageTables, JobUsageTables, SessionTables, WhereTables, weekShare } from '../src/ui/components/CardUsageTables.tsx'

const tok = { input: 1000, output: 200, cacheRead: 0, cacheWrite: 0 }
const report = (over: Partial<CardUsageReport>): CardUsageReport => ({ since: null, by: 'label', unattributed: { costUsd: 0, byAgent: {} }, groups: [], outliers: [], ...over })
const html = (a: CardUsageReport, b: CardUsageReport) => renderToStaticMarkup(createElement(CardUsageTables, { byLabel: a, byAgent: b }))

describe('card usage tables', () => {
  const byLabel = report({
    groups: [{ key: 'docs', cards: 14, meanUsd: 0.42, medianUsd: 0.31, p90Usd: 0.95, totalUsd: 5.9, tokens: tok }],
    outliers: [{ id: 'TASK-12', agent: 'helperbot', label: 'docs', costUsd: 4.8, xMedian: 15.5 }],
    unattributed: { costUsd: 3.1, byAgent: { gardenbot: 3.1 } },
  })
  const byAgent = report({ by: 'agent', groups: [{ key: 'gardenbot', cards: 3, meanUsd: 1, medianUsd: 0.9, p90Usd: 1.4, totalUsd: 3, tokens: tok }] })

  test('shows both tables, the outlier row as a link to its card, and the unattributed line', () => {
    const h = html(byLabel, byAgent)
    expect(h).toContain('By kind of task')
    expect(h).toContain('By agent')
    expect(h).toContain('docs')
    expect(h).toContain('gardenbot')
    expect(h).toContain('15.5x median')
    expect(h).toMatch(/<a [^>]*href="[^"]*TASK-12[^"]*"/)
    expect(h).toContain('was spent on no card')
  })

  test('says so when there is nothing', () => {
    const h = html(report({}), report({ by: 'agent' }))
    expect(h).toContain('Nothing costed yet.')
    expect(h).toContain('No outliers.')
    expect(h).toContain('No cost was recorded on no card.')
  })

  test('shows "≈ N% of week" beside an agent\'s cost only where its account has an estimate', () => {
    const cal = { dollarsPer1Pct: 1, from: '', to: '', hours: 12, risePts: 10, dollars: 10, samples: 3 }
    const plan = { account: 'ow•••er@example.com · 1a2b', computers: ['demo-host'], agents: ['gardenbot'], calibration: cal } as never
    const h = renderToStaticMarkup(createElement(CardUsageTables, { byLabel, byAgent, plans: [plan] }))
    expect(h).toContain('≈ 3.0% of week') // gardenbot's $3
    expect(weekShare(3, { calibration: null })).toBe('')
    expect(accountFor([plan], 'helperbot')).toBeUndefined()
    expect(html(byLabel, byAgent)).not.toContain('% of week</span>')
  })
})

describe('by where it ran', () => {
  test('one block per agent lists each place with its cost', () => {
    const place = (label: string, costUsd: number, where: CardUsagePlace['where']): CardUsagePlace => ({ where, label, slices: 1, costUsd, tokens: tok })
    const r = report({ by: 'where', agents: [{ agent: 'helperbot', costUsd: 3.3, totalTokens: 2400, places: [place('job on demo-linux', 2.1, { kind: 'job', host: 'demo-linux', worker: 'demo-linux' }), place('session on demo-host', 1.2, { kind: 'session', host: 'demo-host' })] }] })
    const out = renderToStaticMarkup(createElement(WhereTables, { report: r }))
    expect(out).toContain('session on demo-host')
    expect(out).toContain('job on demo-linux')
    expect(out).toContain('$2.10')
  })
  test('no agents: says nothing is costed yet', () => {
    expect(renderToStaticMarkup(createElement(WhereTables, { report: report({ by: 'where' }) }))).toContain('Nothing costed yet.')
  })
})

const NOW = Date.parse('2026-03-10T12:00:00Z')
const jobAt = (id: string, o: Record<string, unknown> = {}) => ({ id, worker: 'demo-linux', status: 'done' as const, createdAt: NOW - 86_400_000, endedAt: NOW - 86_000_000, agent: 'helperbot', ...o })
describe('JobUsageTables', () => {
  const jobHtml = (r: ReturnType<typeof jobUsageReport>) => renderToStaticMarkup(createElement(JobUsageTables, { report: r }))
  test('shows computers, kinds, list-price rows and the no-card line', () => {
    const h = jobHtml(jobUsageReport([jobAt('j-a', { costUsd: 1.5, tokens: { input: 1000, output: 200 } }), jobAt('j-b', { equivCostUsd: 0.4, tokens: { input: 1000, output: 200 }, worker: 'demo-mac' })], { now: NOW, local: 'demo-host' }))
    expect(h).toContain('demo-linux')
    expect(h).toContain('demo-mac')
    expect(h).toContain('≈ $0.40')
    expect(h).toContain('list price')
    expect(h).toContain('on no card')
  })
  test('says so when nothing was reported', () => {
    expect(jobHtml(jobUsageReport([], { now: NOW }))).toContain('No job or clone has reported usage')
  })

  test('a session block shows the agent and where it ran, with the session id only in the tooltip', () => {
    const s = { id: 'abc12345-demo', agent: 'helperbot', label: 'abc12345-demo · main on demo-host', costUsd: 1.5, approxUsd: false, totalTokens: 10, started: '2026-12-01T00:00:00Z', lastActive: '2026-12-02T00:00:00Z', costPerDayUsd: 1, subagentUsd: 0, offCardUsd: 0, cards: [] }
    const html = renderToStaticMarkup(createElement(SessionTables, { report: report({ sessions: [s] }) }))
    expect(html).toContain('helperbot')
    expect(html).toContain('main on demo-host')
    expect(html).toContain('title="Session abc12345-demo"')
    expect(html.replace(/title="[^"]*"/g, '')).not.toContain('abc12345-demo')
  })
})
