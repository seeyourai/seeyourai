// The AI plans (src/plan/index.ts, cost.ts): the meter's memory across computers, and what work cost. What each provider's limits look
// like is tested where they are read (plan-limits, codex-limits, grok-limits, agy-limits).

import { describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { breakTotal, costParts, hostOfWorker } from '../src/plan/cost.ts'
import { costsToSend, planLeft, planMeterAt } from '../src/plan/index.ts'
import { mkdtempSync } from './tmp'

// The meter drops samples of more than 60 days ago by the real clock, so these are near it.
const NOW = Math.floor(Date.now() / 60_000) * 60_000
const TEN = 10 * 60_000

describe('the meter across computers', () => {
  const sample = { at: new Date(NOW - TEN).toISOString(), account: 'h***@example.com', fiveHourPct: 12, sevenDayPct: 40, sevenDayResetsAt: new Date(NOW + 86_400_000).toISOString() }

  test('what a worker sent is kept under its name, and only what is new is sent on', () => {
    const meter = planMeterAt(mkdtempSync('plan-door-'))
    meter.receiveSamples('demo-linux', [sample])
    expect(meter.samplesToSend(0, 'demo-linux')).toEqual([sample])
    expect(meter.samplesToSend(NOW, 'demo-linux')).toEqual([])
    expect(meter.samplesToSend(0, 'demo-host')).toEqual([])
  })

  test('what is not a sample or a cost is dropped, not stored', () => {
    const home = mkdtempSync('plan-door-')
    const meter = planMeterAt(home)
    for (const junk of [undefined, null, 'x', { a: 1 }, [{ at: 'never' }]]) meter.receiveSamples('demo-linux', junk)
    expect(meter.samplesToSend(0, 'demo-linux')).toEqual([])
    expect(meter.receiveCosts('demo-linux', 'junk', NOW)).toBe(0)
    expect(existsSync(join(home, 'usage'))).toBe(false)
  })

  test('costs: the answer is how many were taken, and a removed worker is forgotten', () => {
    const meter = planMeterAt(mkdtempSync('plan-door-'))
    const key = String(Math.floor((NOW - TEN) / TEN) * TEN)
    expect(meter.receiveCosts('demo-linux', { [key]: 0.5 }, NOW)).toBe(1)
    meter.forget('demo-linux')
    meter.forget('demo-linux')
  })

  test('costs to send: newer than the last time only', () => {
    expect(costsToSend({ [NOW - 2 * TEN]: 1, [NOW]: 2 }, NOW - TEN)).toEqual({ [NOW]: 2 })
  })
})

test('a window that is not used up has no time it comes back', () => {
  const window = (pct: number) => ({ pct, resetsAt: new Date(NOW + 3_600_000).toISOString() })
  const plan = (five: number) => ({ ok: true, fiveHour: window(five), sevenDay: window(10) }) as unknown as Parameters<typeof planLeft.usedUpUntil>[0]
  expect(planLeft.usedUpUntil(plan(50), new Date(NOW).toISOString())).toBeNull()
  expect(planLeft.usedUpUntil(plan(100), new Date(NOW).toISOString())).toBe(new Date(NOW + 3_600_000).toISOString())
})

test('what work cost: the parts add up, a model without a price says so, and a worker has its own place', () => {
  const used = { input_tokens: 1_000_000, output_tokens: 1_000_000 }
  const { parts, priced } = costParts('claude-sonnet-5', used, undefined, undefined)
  expect(priced).toBe(true)
  expect(breakTotal(parts)).toBeCloseTo(parts.input + parts.output, 6)
  expect(parts.output).toBeGreaterThan(parts.input)
  expect(costParts('no-such-model', used, undefined, undefined)).toMatchObject({ priced: false })
  expect(hostOfWorker('demo-linux', 'demo-host')).toBe('demo-linux')
})
