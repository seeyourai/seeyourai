// The Usage page's card cost tables (components/CardUsageTables.tsx). Invented data only.

import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { CardUsageReport } from '../src/ui/api.ts'
import { CardUsageTables } from '../src/ui/components/CardUsageTables.tsx'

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
})
