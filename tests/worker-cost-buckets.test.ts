// Cost buckets a worker sends so the plan meter can see its usage (lib/claude/plan-meter.ts). Invented data, an injected clock.

import { describe, expect, test } from 'bun:test'
import { existsSync, readdirSync, utimesSync } from 'node:fs'
import { join } from 'node:path'
import { bucketsToSend, calibrate, MAX_WIRE_BUCKETS, parseWireBuckets, forgetRemoteBuckets, readRemoteBuckets, recordRemoteBuckets, STALE_BUCKETS_MS, type CostBuckets, type MeterSample } from '../src/lib/claude/plan-meter.ts'
import { mkdtempSync } from './tmp'

const H = 3_600_000
const B = 600_000
const NOW = Date.parse('2026-03-05T12:00:00Z')
const flat = (from: number, to: number, c = 1): CostBuckets => { const b: CostBuckets = {}; for (let k = Math.ceil(from / B) * B; k < to; k += B) b[String(k)] = c; return b }
const sample = (ms: number, pct: number, computer: string): MeterSample => ({ at: new Date(ms).toISOString(), account: 'ow•••er@example.com · 1a2b', computer, fiveHourPct: 5, sevenDayPct: pct, sevenDayResetsAt: '2026-03-09T00:00:00Z' })

describe('parseWireBuckets', () => {
  test('keeps well-formed numbers only and caps the count', () => {
    const t = Math.floor(NOW / B) * B
    const got = parseWireBuckets({ [String(t)]: 1.5, [String(t - B)]: -1, [String(t - 2 * B)]: 'x', [String(t + 5)]: 2, nope: 3, [String(t + 10 * H)]: 1, [String(t - 100 * 86_400_000)]: 1 }, NOW)
    expect(got).toEqual({ [String(t)]: 1.5 })
    expect(parseWireBuckets([1, 2], NOW)).toEqual({})
    expect(parseWireBuckets(null, NOW)).toEqual({})
    expect(Object.keys(parseWireBuckets(flat(NOW - 5 * 86_400_000, NOW), NOW)).length).toBe(MAX_WIRE_BUCKETS)
  })
})

describe('record and read per worker', () => {
  test('merges (the larger value wins), prunes to the window, keeps workers apart, ignores unsafe names', () => {
    const home = mkdtempSync('buckets-')
    const t = Math.floor(NOW / B) * B
    expect(recordRemoteBuckets(home, 'demo-linux', { [String(t)]: 1 }, NOW)).toBe(1)
    expect(recordRemoteBuckets(home, 'demo-linux', { [String(t)]: 3, [String(t - B)]: 2 }, NOW)).toBe(2)
    expect(recordRemoteBuckets(home, 'demo-linux', { [String(t)]: 2 }, NOW)).toBe(2)
    recordRemoteBuckets(home, 'demo-mac', { [String(t)]: 9 }, NOW)
    expect(recordRemoteBuckets(home, '../escape', { [String(t)]: 9 }, NOW)).toBe(0)
    const all = readRemoteBuckets(home, NOW)
    expect(all['demo-linux']).toEqual({ [String(t)]: 3, [String(t - B)]: 2 })
    expect(all['demo-mac']).toEqual({ [String(t)]: 9 })
    expect(Object.keys(all).sort()).toEqual(['demo-linux', 'demo-mac'])
    expect(existsSync(join(home, 'escape.json'))).toBe(false)
    // sixty-one days later the old buckets are pruned when the worker reports again
    const later = NOW + 61 * 86_400_000
    recordRemoteBuckets(home, 'demo-linux', { [String(Math.floor(later / B) * B)]: 1 }, later)
    expect(Object.keys(readRemoteBuckets(home, later)['demo-linux']!).length).toBe(1)
    expect(readdirSync(join(home, 'usage', 'plan-meter.costs')).sort()).toEqual(['demo-linux.json', 'demo-mac.json'])
  })
})

describe('a stored file longer than one request', () => {
  test('is read whole and keeps taking new buckets after 450', () => {
    const home = mkdtempSync('buckets-')
    const t = Math.floor(NOW / B) * B
    for (let i = 0; i < 3; i++) recordRemoteBuckets(home, 'demo-linux', flat(t - (i + 1) * 400 * B, t - i * 400 * B + B), NOW)
    expect(Object.keys(readRemoteBuckets(home, NOW)['demo-linux']!).length).toBeGreaterThan(MAX_WIRE_BUCKETS)
    recordRemoteBuckets(home, 'demo-linux', { [String(t)]: 7 }, NOW)
    const got = readRemoteBuckets(home, NOW)['demo-linux']!
    expect(got[String(t)]).toBe(7)
    expect(got[String(t - 1200 * B)]).toBe(1)
  })
})

describe('a worker not heard from, or removed', () => {
  test('a worker silent for hours is not visible (and keeps its history for when it returns); a removed one is forgotten', () => {
    const home = mkdtempSync('buckets-')
    const t = Math.floor(NOW / B) * B
    recordRemoteBuckets(home, 'demo-linux', { [String(t - B)]: 1 }, NOW)
    const file = join(home, 'usage', 'plan-meter.costs', 'demo-linux.json')
    const written = (NOW - STALE_BUCKETS_MS - 60_000) / 1000
    utimesSync(file, written, written)
    expect(readRemoteBuckets(home, NOW)).toEqual({})
    recordRemoteBuckets(home, 'demo-linux', { [String(t)]: 2 }, NOW)
    expect(readRemoteBuckets(home, NOW)['demo-linux']).toEqual({ [String(t - B)]: 1, [String(t)]: 2 })
    forgetRemoteBuckets(home, 'demo-linux')
    forgetRemoteBuckets(home, '../x')
    expect(existsSync(file)).toBe(false)
  })
})

describe('bucketsToSend', () => {
  test('only buckets from the last one sent on, oldest first, capped', () => {
    const b = flat(NOW - 5 * 86_400_000, NOW)
    const keys = Object.keys(b).map(Number).sort((x, y) => x - y)
    const after = keys[keys.length - 3]!
    expect(Object.keys(bucketsToSend(b, after)).map(Number)).toEqual(keys.slice(-3))
    expect(Object.keys(bucketsToSend(b, 0)).length).toBe(MAX_WIRE_BUCKETS)
    expect(Object.keys(bucketsToSend(b, 0))[0]).toBe(String(keys[0]))
  })
})

describe('the meter sees a worker that reported', () => {
  const T0 = NOW - 24 * H
  const samples = [sample(T0, 5, 'demo-linux'), sample(T0 + 6 * H, 10, 'demo-linux'), sample(T0 + 12 * H, 15, 'demo-linux')]
  test('blind without buckets, calibrated with them', () => {
    const blind = calibrate(samples, { 'demo-host': {} })
    expect(blind.calibration).toBeNull()
    expect(blind.note).toContain('not visible from here')
    const seen = calibrate(samples, { 'demo-host': {}, 'demo-linux': flat(T0, T0 + 12 * H + 1) })
    expect(seen.note ?? '').not.toContain('not visible from here')
  })
})
