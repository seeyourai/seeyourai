import { describe, expect, test } from 'bun:test'
import { chartLabel, dayTicks, nearest, timeWindow, xFor, yFor } from '../src/ui/plan-chart.ts'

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
