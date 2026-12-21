import { describe, expect, test } from 'bun:test'
import { describeCron, nextRuns } from '../src/calendar/cron.ts'

describe('describeCron', () => {
  const cases: [string, string][] = [
    ['* * * * *', 'every minute'],
    ['*/5 * * * *', 'every 5 minutes'],
    ['*/30 * * * *', 'every 30 minutes'],
    ['0 * * * *', 'hourly at :00'],
    ['0 9 * * *', 'at 09:00 daily'],
    ['0 7 * * *', 'at 07:00 daily'],
    ['0 16 * * 5', 'at 16:00 on Fridays'],
    ['0 18 * * 0', 'at 18:00 on Sundays'],
    ['30 12 * * 1-5', 'at 12:30 on weekdays'],
    ['0 0 1 * *', 'at 00:00 on day 1 of the month'],
  ]
  for (const [expr, expected] of cases) {
    test(`${expr} → ${expected}`, () => expect(describeCron(expr)).toBe(expected))
  }

  test('falls back to the raw expression for a malformed cron', () => {
    expect(describeCron('not a cron')).toBe('not a cron')
  })
})

describe('nextRuns', () => {
  test('computes the next N fire times for a daily cron', () => {
    // Wed 2026-01-07 06:00 local
    const from = new Date(2026, 0, 7, 6, 0, 0)
    const runs = nextRuns('0 9 * * *', from, 3)
    expect(runs.length).toBe(3)
    // first is 09:00 the same day
    expect(runs[0]!.getHours()).toBe(9)
    expect(runs[0]!.getMinutes()).toBe(0)
    expect(runs[0]!.getDate()).toBe(7)
    // strictly increasing, 24h apart
    expect(runs[1]!.getDate()).toBe(8)
    expect(runs[2]!.getDate()).toBe(9)
  })

  test('every-5-minutes yields the next slot after `from`', () => {
    const from = new Date(2026, 0, 7, 6, 2, 30) // 06:02:30
    const runs = nextRuns('*/5 * * * *', from, 1)
    expect(runs[0]!.getHours()).toBe(6)
    expect(runs[0]!.getMinutes()).toBe(5)
  })

  test('a Friday-only cron skips to the next Friday', () => {
    const from = new Date(2026, 0, 7, 6, 0, 0) // Wed Jan 7 2026
    const runs = nextRuns('0 16 * * 5', from, 1)
    expect(runs[0]!.getDay()).toBe(5) // Friday
    expect(runs[0]!.getHours()).toBe(16)
  })

  test('returns empty when nothing fires within the horizon', () => {
    // Feb 30 never exists → no runs
    expect(nextRuns('0 0 30 2 *', new Date(2026, 0, 1), 3, 30)).toEqual([])
  })
})
