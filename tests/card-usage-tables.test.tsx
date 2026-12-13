// The Usage page's card cost tables (components/CardUsageTables.tsx). Invented data only.

import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { CardUsageReport } from '../src/ui/api.ts'
import { accountFor, CardUsageTables, weekShare } from '../src/ui/components/CardUsageTables.tsx'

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
