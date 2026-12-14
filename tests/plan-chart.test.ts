import { describe, expect, test } from 'bun:test'
import { chartLabel, dayTicks, evenPace, nearest, projection, timeWindow, xFor, yFor } from '../src/ui/plan-chart.ts'

const box = { left: 28, right: 294, top: 6, bottom: 98 }

describe('plan chart scale', () => {
  test('the y scale is a fixed 0-100%', () => {
    expect(yFor(0, box)).toBe(98)
    expect(yFor(100, box)).toBe(6)
    expect(yFor(50, box)).toBe(52)
    expect(yFor(150, box)).toBe(6)
    expect(yFor(-3, box)).toBe(98)
  })
  test('97% renders near the top, whatever the rest of the data does', () => {
    const y = yFor(97, box)
    expect(y).toBeLessThan(52)
    expect(y - box.top).toBeLessThan(0.05 * (box.bottom - box.top))
  })
  test('the time window runs to the reset when it is later than the last sample', () => {
    const pts = [{ at: '2026-12-01T00:00:00Z', pct: 10 }, { at: '2026-12-03T00:00:00Z', pct: 20 }]
    const w = timeWindow(pts, '2026-12-08T00:00:00Z')
    expect(w.t1).toBe(Date.parse('2026-12-08T00:00:00Z'))
    expect(timeWindow(pts, null).t1).toBe(Date.parse('2026-12-03T00:00:00Z'))
    expect(xFor(w.t0, w, box)).toBe(28)
    expect(xFor(w.t1, w, box)).toBe(294)
  })
  test('day ticks sit inside the window and are thinned', () => {
    const w = { t0: Date.parse('2026-12-01T05:00:00Z'), t1: Date.parse('2026-12-08T05:00:00Z') }
    const t = dayTicks(w, 4)
    expect(t.length).toBeGreaterThan(0)
    expect(t.length).toBeLessThanOrEqual(4)
    for (const x of t) { expect(x).toBeGreaterThan(w.t0); expect(x).toBeLessThanOrEqual(w.t1) }
  })
  test('nearest picks the closest sample', () => {
    const pts = [{ at: '2026-12-01T00:00:00Z', pct: 10 }, { at: '2026-12-02T00:00:00Z', pct: 20 }]
    expect(nearest(pts, Date.parse('2026-12-01T20:00:00Z')).pct).toBe(20)
  })
  test('the label says the scale and the range', () => {
    const l = chartLabel([{ at: '2026-12-01T00:00:00Z', pct: 10 }, { at: '2026-12-02T00:00:00Z', pct: 97 }], null)
    expect(l).toContain('0 to 100')
    expect(l).toContain('10%')
    expect(l).toContain('97%')
  })
})

describe('whole-window chart', () => {
  const reset = '2026-12-08T00:00:00Z'
  const pts = [{ at: '2026-12-04T00:00:00Z', pct: 10 }, { at: '2026-12-05T00:00:00Z', pct: 30 }]
  test('the window is the whole 7 days before the reset, however few samples there are', () => {
    const w = timeWindow(pts, reset)
    expect(w.t1).toBe(Date.parse(reset))
    expect(w.t0).toBe(Date.parse('2026-12-01T00:00:00Z'))
    expect(xFor(Date.parse(pts[1]!.at), w, box)).toBeLessThan((box.left + box.right) / 2 + 40)
  })
  test('a meter with its own window length is used', () => {
    const w = timeWindow(pts, reset, 2 * 86_400_000)
    expect(w.t0).toBe(Date.parse('2026-12-06T00:00:00Z'))
  })
  test('even pace is 0% at the start, 50% in the middle, 100% at the reset, clamped outside', () => {
    const w = timeWindow(pts, reset)
    expect(evenPace(w.t0, w)).toBe(0)
    expect(evenPace(Date.parse('2026-12-04T12:00:00Z'), w)).toBe(50)
    expect(evenPace(w.t1, w)).toBe(100)
    expect(evenPace(w.t0 - 1e6, w)).toBe(0)
    expect(evenPace(w.t1 + 1e6, w)).toBe(100)
  })
  test('the projection runs from the last sample to the reset at the burn rate', () => {
    const w = timeWindow(pts, reset)
    const p = projection(pts[1]!, 5, w)!
    expect(p.overCap).toBe(false)
    expect(p.from).toEqual({ t: Date.parse('2026-12-05T00:00:00Z'), pct: 30 })
    expect(p.to.t).toBe(w.t1)
    expect(p.to.pct).toBe(45)
  })
  test('a projection past 100% stops at the top edge', () => {
    const w = timeWindow(pts, reset)
    const p = projection(pts[1]!, 50, w)!
    expect(p.overCap).toBe(true)
    expect(p.to.pct).toBe(100)
    expect(p.to.t).toBe(Date.parse('2026-12-05T00:00:00Z') + 1.4 * 86_400_000)
    expect(p.to.t).toBeLessThan(w.t1)
  })
  test('no projection without a burn rate or after the reset', () => {
    const w = timeWindow(pts, reset)
    expect(projection(pts[1]!, null, w)).toBeNull()
    expect(projection({ at: '2026-12-09T00:00:00Z', pct: 50 }, 5, w)).toBeNull()
  })
})

import { hourAt, hourBars, hourName, hourReadout, hourlyLabel } from '../src/ui/plan-chart.ts'

describe('work per hour strip', () => {
  const HR = 3_600_000
  const t0 = Date.parse('2026-12-01T20:00:00Z'), win = { t0, t1: t0 + 168 * HR }
  const costs = new Array<number>(168).fill(0)
  costs[10] = 4.1; costs[11] = 2.05; costs[100] = 8.2
  const h = { from: t0, costs }
  test('bars share the line x axis, are relative to the busiest hour, and empty hours draw nothing', () => {
    const bars = hourBars(h, win, box, 24)
    expect(bars.map(b => b.i)).toEqual([10, 11, 100])
    expect(bars[0]!.x).toBeCloseTo(xFor(t0 + 10 * HR, win, box), 6)
    expect(bars[2]!.height).toBe(24)
    expect(bars[0]!.height).toBeCloseTo(12, 6)
    expect(hourBars({ from: t0, costs: new Array<number>(168).fill(0) }, win, box, 24)).toEqual([])
  })
  test('a position maps to its hour, and outside the hours to null', () => {
    expect(hourAt(10.5 / 168, h, win)).toBe(10)
    expect(hourAt(1, h, win)).toBe(167)
    expect(hourAt(0.5, { from: t0 + 30 * HR, costs }, win)).toBe(54)
    expect(hourAt(0, { from: t0 + 30 * HR, costs }, win)).toBeNull()
  })
  test('the readout names the hour in local time and the amount', () => {
    const tue2 = Date.parse('2026-12-01T19:00:00Z') // 2 PM New York
    expect(hourName(tue2, 'en-US', 'America/New_York')).toBe('Tue 2-3 PM')
    expect(hourName(Date.parse('2026-12-02T04:00:00Z') - 0, 'en-US', 'America/New_York')).toBe('Tue 11 PM-12 AM')
    expect(hourReadout({ from: tue2, costs: [4.1] }, 0, 'en-US', 'America/New_York')).toBe('Tue 2-3 PM: about $4.10 of work')
    expect(hourReadout({ from: tue2, costs: [0] }, 0, 'en-US', 'America/New_York')).toContain('no work recorded')
    expect(hourlyLabel(h, 'en-US', 'UTC')).toContain('3 active hours')
  })
  test('across a clock change hours stay one real hour: spring forward skips 2 AM', () => {
    const before = Date.parse('2026-03-08T06:00:00Z') // 1 AM EST
    expect(hourName(before, 'en-US', 'America/New_York')).toBe('Sun 1-3 AM') // the next real hour is 3 AM EDT
    expect(hourName(before + HR, 'en-US', 'America/New_York')).toBe('Sun 3-4 AM')
    const fall = Date.parse('2026-11-01T05:00:00Z') // 1 AM EDT, first pass
    expect(hourName(fall, 'en-US', 'America/New_York')).toBe('Sun 1-1 AM')
    expect(hourName(fall + HR, 'en-US', 'America/New_York')).toBe('Sun 1-2 AM')
  })
})
