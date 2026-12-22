// The Usage page's plan cards: only the accounts a computer is signed in to now.

import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { PlanMeterAccount } from '../src/ui/api.ts'
import { PlansHourly, PlansSection } from '../src/ui/components/PlansSection.tsx'

const from = Date.parse('2026-12-01T00:00:00Z')
const account = (name: string, computers: string[]): PlanMeterAccount => ({
  account: name, computers, agents: [], switches: [], nowPct: 40, resetsAt: '2026-12-08T00:00:00Z', burnPerDay: null, projectedAtReset: null,
  recentUse: null, pace: null, calibration: null, calibrationNote: null, samples: 2,
  spark: [{ at: '2026-12-01T01:00:00Z', pct: 10 }, { at: '2026-12-03T01:00:00Z', pct: 40 }],
  hourly: { from, costs: [1, 2, 3] },
} as unknown as PlanMeterAccount)

test('an account no computer is signed in to any more has no card and no bars', () => {
  const accounts = [account('s***@example.com', ['demo-mac', 'demo-linux']), account('unknown account', [])]
  const cards = renderToStaticMarkup(<PlansSection accounts={accounts} />)
  expect(cards).toContain('s***@example.com')
  expect(cards).toContain('demo-mac, demo-linux')
  expect(cards).not.toContain('unknown account')
  const bars = renderToStaticMarkup(<PlansHourly accounts={accounts} />)
  expect(bars).toContain('s***@example.com')
  expect(bars).not.toContain('unknown account')
})

test('an account in use whose name could not be read keeps its card', () => {
  expect(renderToStaticMarkup(<PlansSection accounts={[account('unknown account', ['demo-mac'])]} />)).toContain('unknown account')
})

test('nobody signed in is said, not an empty space', () => {
  expect(renderToStaticMarkup(<PlansSection accounts={[account('s***@example.com', [])]} />)).toContain('No computer is signed in to a Claude plan right now.')
  expect(renderToStaticMarkup(<PlansHourly accounts={[account('s***@example.com', [])]} />)).toBe('')
})
