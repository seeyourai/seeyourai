// The plan meter history and its maths (lib/claude/plan-meter.ts). Invented accounts, an injected clock.

import { describe, expect, test } from 'bun:test'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  parseWireSamples, recordRemoteSamples, samplesToSend, MAX_WIRE_SAMPLES, burnAndPace, calibrate, downsample, formatHistory, meterFile, pruneFile, pruneSamples, dropForeignSamples, readSamples, recordSample, reportAccounts, shareOfWeek, shareText,
  type CostBuckets, type MeterSample,
} from '../src/lib/claude/plan-meter.ts'
import { recentUse, recentUseText } from '../src/lib/claude/plan-recent.ts'
import { pacePerDay, pacePerDayWords } from '../src/lib/claude/plan-pace.ts'
import { accountLabel, recordPlanMeter } from '../src/commands/plan-meter-record.ts'
import { mkdtempSync } from './tmp'

const H = 3_600_000
const T0 = Date.parse('2026-03-02T00:00:00Z')
const RESET = '2026-03-09T00:00:00Z'
const ACCT = 'ow•••er@example.com · 1a2b'
const at = (ms: number) => new Date(ms).toISOString()
const sample = (ms: number, pct: number, o: Partial<MeterSample> = {}): MeterSample => ({ at: at(ms), account: ACCT, computer: 'demo-host', fiveHourPct: 10, sevenDayPct: pct, sevenDayResetsAt: RESET, ...o })
/** $1 of work in every 10-minute bucket across [from, to). */
const flatCost = (from: number, to: number, perBucket = 1): CostBuckets => {
  const b: CostBuckets = {}
  for (let k = Math.floor(from / 600_000) * 600_000; k < to; k += 600_000) b[String(k)] = perBucket
  return b
}

describe('calibrate', () => {
  // 12 hours, the meter rises 10 points; 72 buckets of $1 = $72 → $7.2 per 1%
  const samples = [sample(T0, 5), sample(T0 + 6 * H, 10), sample(T0 + 12 * H, 15)]
  const costs = { 'demo-host': flatCost(T0, T0 + 12 * H + 1) }

  test('dollars per 1% = cost over the window / the meter rise over it', () => {
    const { calibration } = calibrate(samples, costs)
    expect(calibration?.risePts).toBe(10)
    expect(calibration?.hours).toBe(12)
    expect(calibration?.samples).toBe(3)
    expect(calibration!.dollarsPer1Pct).toBeCloseTo(73 / 10, 5) // 73 buckets: both end buckets count
  })

  test('hidden under 6 hours of samples, with the reason', () => {
    const r = calibrate([sample(T0, 5), sample(T0 + 5 * H, 20)], costs)
    expect(r.calibration).toBeNull()
    expect(r.note).toContain('Not enough yet')
  })

  test('hidden under a 5-point rise', () => {
    const r = calibrate([sample(T0, 5), sample(T0 + 8 * H, 9)], costs)
    expect(r.calibration).toBeNull()
    expect(r.note).toContain('5 points')
  })

  test('windows never cross a reset: two periods are measured on their own', () => {
    const next = '2026-03-16T00:00:00Z'
    const s = [sample(T0, 5), sample(T0 + 7 * H, 15), sample(T0 + 8 * H, 1, { sevenDayResetsAt: next }), sample(T0 + 15 * H, 11, { sevenDayResetsAt: next })]
    const { calibration } = calibrate(s, { 'demo-host': flatCost(T0, T0 + 16 * H) })
    expect(calibration?.risePts).toBe(20) // the drop at the reset is not a negative rise
    expect(calibration?.hours).toBe(14)
  })

  test('a computer whose usage cannot be seen withholds the estimate and says so', () => {
    const r = calibrate([...samples, sample(T0 + 3 * H, 8, { computer: 'demo-worker' })], costs)
    expect(r.calibration).toBeNull()
    expect(r.note).toContain('demo-worker')
  })
})

describe('burn rate, projection and pace', () => {
  test('a day of 6 points a day projects to the reset', () => {
    const now = T0 + 3 * 86_400_000 // 3 days into the week, 4 to go
    const s = [sample(now - 24 * H, 12), sample(now - 12 * H, 15), sample(now, 18)]
    const r = burnAndPace(s, now)
    expect(r.burnPerDay).toBeCloseTo(6, 5)
    expect(r.projectedAtReset).toBeCloseTo(18 + 6 * 4, 5)
    expect(r.pace?.weekGonePct).toBeCloseTo((3 / 7) * 100, 5)
    expect(r.pace?.ratio).toBeCloseTo(18 / ((3 / 7) * 100), 5)
  })
  test('under an hour of samples has no burn rate, but still a pace', () => {
    const now = T0 + 86_400_000
    const r = burnAndPace([sample(now - 600_000, 4), sample(now, 5)], now)
    expect(r.burnPerDay).toBeNull()
    expect(r.projectedAtReset).toBeNull()
    expect(r.pace?.usedPct).toBe(5)
  })
  test('samples from before the last reset are not in the rate', () => {
    const now = T0 + 6 * H
    const old = sample(now - 20 * H, 90, { sevenDayResetsAt: '2026-03-02T00:00:00Z' })
    const r = burnAndPace([old, sample(now - 4 * H, 0), sample(now, 2)], now)
    expect(r.burnPerDay).toBeCloseTo(12, 5)
  })
})

describe('reportAccounts', () => {
  test('one report per account, others untouched; accounts stay apart', () => {
    const now = T0 + 12 * H
    const other = 'ot•••er@example.com · 9z9z'
    const all = [sample(T0, 5), sample(now, 15), sample(T0, 50, { account: other, computer: 'demo-worker' }), sample(now, 60, { account: other, computer: 'demo-worker' })]
    const rs = reportAccounts(all, { 'demo-host': flatCost(T0, now + 1) }, now)
    expect(rs.map(r => r.account).sort()).toEqual([ACCT, other].sort())
    const mine = rs.find(r => r.account === ACCT)!
    const theirs = rs.find(r => r.account === other)!
    expect(mine.calibration).not.toBeNull()
    expect(theirs.calibration).toBeNull()
    expect(theirs.calibrationNote).toContain('demo-worker')
    expect(formatHistory(rs)).toContain('estimate')
  })
  test('shares of the week come from the calibration', () => {
    const cal = { dollarsPer1Pct: 5, from: '', to: '', hours: 12, risePts: 10, dollars: 50, samples: 3 }
    expect(shareOfWeek(15, cal)).toBe(3)
    expect(shareOfWeek(15, null)).toBeNull()
    expect(shareText(3)).toBe('≈ 3.0% of week')
  })
  test('downsample keeps the ends', () => {
    const d = downsample(Array.from({ length: 1000 }, (_, i) => i), 10)
    expect(d.length).toBe(10)
    expect(d[0]).toBe(0)
    expect(d[9]).toBe(999)
  })
})

describe('the history file', () => {
  const home = () => mkdtempSync(join(tmpdir(), 'plan-meter-'))

  test('a line is written only when something changed, and again after the heartbeat', () => {
    const h = home()
    expect(recordSample(h, sample(T0, 5))).toBe(true)
    expect(recordSample(h, sample(T0 + 60_000, 5))).toBe(false)
    expect(recordSample(h, sample(T0 + 120_000, 6))).toBe(true)
    expect(recordSample(h, sample(T0 + 120_000 + 2 * H, 6))).toBe(true) // heartbeat
    expect(readSamples(h).length).toBe(3)
  })

  test('keeps 60 days: older lines go, newer stay', () => {
    const h = home()
    mkdirSync(join(h, 'usage'), { recursive: true })
    const now = T0 + 100 * 86_400_000
    writeFileSync(meterFile(h), [sample(T0, 1), sample(now - 30 * 86_400_000, 2)].map(s => JSON.stringify(s)).join('\n') + '\n{torn')
    recordSample(h, sample(now, 3), now)
    expect(readSamples(h).map(s => s.sevenDayPct)).toEqual([2, 3])
    expect(pruneSamples([sample(T0, 1), sample(now, 3)], now).length).toBe(1)
    pruneFile(h, now) // nothing left to drop
    expect(readFileSync(meterFile(h), 'utf8').trim().split('\n').length).toBe(2)
  })

  test('archives (plan-meter.archive/) read before the live file; a month past the window is skipped; the prune rewrites only the live file', () => {
    const h = home()
    const arch = join(h, 'usage', 'plan-meter.archive')
    mkdirSync(arch, { recursive: true })
    const now = Date.parse('2026-12-15T00:00:00Z')
    const day = 86_400_000
    const lines = (...ss: MeterSample[]) => ss.map(x => JSON.stringify(x)).join('\n') + '\n'
    writeFileSync(join(arch, '2026-08.jsonl'), lines(sample(Date.parse('2026-08-10T00:00:00Z'), 1)))
    writeFileSync(join(arch, '2026-10.jsonl'), lines(sample(Date.parse('2026-10-20T00:00:00Z'), 2)))
    writeFileSync(join(arch, '2026-11.jsonl'), lines(sample(Date.parse('2026-11-20T00:00:00Z'), 3), sample(Date.parse('2026-11-25T00:00:00Z'), 4)))
    writeFileSync(meterFile(h), lines(sample(now - 2 * day, 5)))
    expect(readSamples(h, now).map(x => x.sevenDayPct)).toEqual([2, 3, 4, 5]) // August ended more than 60 days ago
    const one = mkdtempSync(join(tmpdir(), 'plan-meter-one-'))
    mkdirSync(join(one, 'usage'), { recursive: true })
    writeFileSync(meterFile(one), lines(sample(Date.parse('2026-10-20T00:00:00Z'), 2), sample(Date.parse('2026-11-20T00:00:00Z'), 3), sample(Date.parse('2026-11-25T00:00:00Z'), 4), sample(now - 2 * day, 5)))
    expect(readSamples(h, now)).toEqual(readSamples(one, now))
    // The newest archive's last sample counts as "the last one" for a new file: nothing changed, nothing written.
    writeFileSync(meterFile(h), '')
    expect(recordSample(h, sample(Date.parse('2026-11-25T00:30:00Z'), 4), now)).toBe(false)
    expect(recordSample(h, sample(Date.parse('2026-11-25T00:30:00Z'), 9), now)).toBe(true)
    // The prune never copies an archive's lines into the live file.
    writeFileSync(meterFile(h), lines(sample(now - 90 * day, 7), sample(now - day, 8)))
    pruneFile(h, now)
    expect(readFileSync(meterFile(h), 'utf8').trim().split('\n').map(l => JSON.parse(l).sevenDayPct)).toEqual([8])
  })

  test('the tick hook records the cached reading under the masked account, never an address', async () => {
    const h = home()
    const limits = async () => ({ ok: true as const, fetchedAt: at(T0), fiveHour: { pct: 12, resetsAt: null }, sevenDay: { pct: 33, resetsAt: RESET }, stale: false }) as never
    const wrote = await recordPlanMeter({ home: h, computer: async () => 'demo-host', email: async () => 'owner@example.com', limits, now: () => T0 })
    expect(wrote).toBe(true)
    const text = readFileSync(meterFile(h), 'utf8')
    expect(text).not.toContain('owner@example.com')
    expect(readSamples(h)[0]).toMatchObject({ computer: 'demo-host', sevenDayPct: 33, fiveHourPct: 12 })
    // a stale or failed reading writes nothing
    expect(await recordPlanMeter({ home: h, computer: async () => 'demo-host', limits: async () => ({ ok: false, error: 'x' }) as never, now: () => T0 })).toBe(false)
  })
})

describe('samples from a worker', () => {
  const home = () => mkdtempSync('plan-meter-remote-')
  const wire = (ms: number, pct: number) => ({ at: at(ms), account: ACCT, fiveHourPct: 5, sevenDayPct: pct, sevenDayResetsAt: RESET })

  test('recorded under the worker name, once per (account, sample time)', () => {
    const h = home()
    expect(recordRemoteSamples(h, 'demo-linux', [wire(T0, 5), wire(T0 + 60_000, 6)], T0 + H)).toBe(2)
    expect(recordRemoteSamples(h, 'demo-linux', [wire(T0, 5), wire(T0 + 120_000, 7)], T0 + H)).toBe(1)
    expect(readSamples(h).map(s => [s.computer, s.sevenDayPct])).toEqual([['demo-linux', 5], ['demo-linux', 6], ['demo-linux', 7]])
    // the same instant on another computer is its own sample
    expect(recordRemoteSamples(h, 'demo-host', [wire(T0, 5)], T0 + H)).toBe(1)
  })

  test('the report lists a remote account with its computer', () => {
    const h = home()
    recordRemoteSamples(h, 'demo-linux', [wire(T0, 5), wire(T0 + 2 * H, 8)], T0 + 3 * H)
    const [r] = reportAccounts(readSamples(h), {}, T0 + 3 * H)
    expect(r).toMatchObject({ account: ACCT, computers: ['demo-linux'], nowPct: 8 })
  })

  test('malformed or secret-looking fields are dropped; only meter fields survive', () => {
    const parsed = parseWireSamples([{ ...wire(T0, 5), token: 'sk-secret', computer: 'spoofed', email: 'a@example.com' }, { ...wire(T0, 500) }, { at: 'x', account: 'a', sevenDayPct: 1 }, null, 'text'])
    expect(parsed).toEqual([wire(T0, 5)])
    expect(JSON.stringify(parsed)).not.toContain('sk-secret')
  })

  test('the worker sends only samples after its watermark, oldest first, meter fields only', () => {
    const h = home()
    recordSample(h, sample(T0, 5)); recordSample(h, sample(T0 + 60_000, 6))
    expect(samplesToSend(h, 0, 'demo-host').map(s => s.sevenDayPct)).toEqual([5, 6])
    expect(samplesToSend(h, T0, 'demo-host').map(s => s.sevenDayPct)).toEqual([6])
    expect(Object.keys(samplesToSend(h, 0, 'demo-host')[0]!)).not.toContain('computer')
    expect(samplesToSend(h, T0 + 60_000, 'demo-host')).toEqual([])
  })

  test('the worker never passes on samples another computer sent it, and a backlog goes oldest first, 20 at a time', () => {
    const h = home()
    recordRemoteSamples(h, 'demo-linux', [wire(T0, 7)], T0)
    for (let i = 0; i < 25; i++) recordSample(h, sample(T0 + i * 60_000, i))
    const first = samplesToSend(h, 0, 'demo-host')
    expect(first.map(s => s.sevenDayPct)).toEqual([...Array(MAX_WIRE_SAMPLES).keys()])
    expect(samplesToSend(h, Date.parse(first.at(-1)!.at), 'demo-host').map(s => s.sevenDayPct)).toEqual([20, 21, 22, 23, 24])
  })
})

describe('recentUse', () => {
  const pt = (ms: number, pct: number, resetsAt: string | null = RESET) => ({ at: at(ms), pct, resetsAt })
  const now = T0 + 30 * H

  test('the rise from the sample nearest each cut-off to the latest', () => {
    const s = [pt(T0, 10), pt(now - 24 * H, 20), pt(now - 5 * H, 25), pt(now - 1 * H, 27), pt(now, 28)]
    const r = recentUse(s, now)
    expect(r.map(x => x.points)).toEqual([1, 3, 8])
    expect(r.every(x => !x.sinceReset)).toBe(true)
    expect(recentUseText(r)).toBe('+1% last hour · +3% last 5 h · +8% last 24 h')
  })

  test('a reset inside the span counts only since the reset, and says so', () => {
    const next = '2026-03-16T00:00:00Z'
    const s = [pt(now - 24 * H, 90), pt(now - 5 * H, 95), pt(now - 2 * H, 1, next), pt(now - H, 2, next), pt(now, 4, next)]
    const r = recentUse(s, now)
    expect(r[0]).toEqual({ hours: 1, points: 2, sinceReset: false })
    expect(r[1]).toEqual({ hours: 5, points: 4, sinceReset: true })
    expect(r[2]!.sinceReset).toBe(true)
    expect(recentUseText(r)).toContain('+4% last 5 h (since the reset)')
  })

  test('short history says not enough samples; no samples at all too', () => {
    const s = [pt(now - 2 * H, 10), pt(now - H, 11), pt(now, 12)]
    const r = recentUse(s, now)
    expect(r.map(x => x.points)).toEqual([1, null, null])
    expect(recentUseText(r)).toBe('+1% last hour · last 5 h: not enough samples · last 24 h: not enough samples')
    expect(recentUse([], now).every(x => x.points === null)).toBe(true)
  })

  test('reportAccounts and formatHistory carry it', () => {
    const all = [sample(T0, 5), sample(T0 + 12 * H, 9), sample(T0 + 24 * H, 12)]
    const [r] = reportAccounts(all, {}, T0 + 24 * H)
    expect(r!.recentUse.map(x => x.points)).toEqual([3, 3, 7])
    expect(formatHistory([r!])).toContain('recent use    +3% last hour')
  })
})

describe('pace per day', () => {
  const D = 24 * H
  const reset = T0 + 7 * D
  test('average so far, and what is needed to reach 100% at the reset, against the recent rate', () => {
    const now = T0 + 2 * D // 2 days gone, 5 left
    const p = pacePerDay(20, reset, now, 5)
    expect(p.avgPerDay).toBeCloseTo(10)
    expect(p.neededPerDay).toBeCloseTo(16)
    expect(p.needVsRecent).toBeCloseTo(3.2)
    const w = pacePerDayWords(p, 20)
    expect(w.average).toContain('10%')
    expect(w.needed).toContain('16% per day')
    expect(w.needed).toContain('3.2x the last 24 h')
  })
  test('just reset, under a few hours left, already full, no recent rate', () => {
    expect(pacePerDay(2, reset, T0 + H, 1).state).toBe('just-reset')
    expect(pacePerDay(2, reset, T0 + H, 1).avgPerDay).toBeNull()
    expect(pacePerDayWords(pacePerDay(2, reset, T0 + H, 1), 2).average).toContain('only just begun')
    const ending = pacePerDay(90, reset, reset - H, 4)
    expect(ending.state).toBe('ending')
    expect(ending.neededPerDay).toBeNull()
    expect(pacePerDayWords(ending, 90).needed).toContain('only a few hours to go')
    const full = pacePerDay(100, reset, T0 + 3 * D, 4)
    expect(full.neededPerDay).toBeNull()
    expect(pacePerDayWords(full, 100).needed).toContain('already at 100%')
    expect(pacePerDayWords(pacePerDay(20, reset, T0 + 2 * D, null), 20).needed).not.toContain('last 24 h')
    expect(pacePerDayWords(pacePerDay(20, reset, T0 + 2 * D, 0.1), 20).needed).not.toContain('last 24 h')
  })
  test('burnAndPace and the printed history carry it', () => {
    const now = T0 + 2 * D
    const samples = [sample(now - 24 * H, 10), sample(now, 20)]
    const r = reportAccounts(samples, {}, now)[0]!
    expect(r.pace!.perDay.avgPerDay).toBeCloseTo(10)
    const text = formatHistory([r])
    expect(text).toContain('per day')
    expect(text).toContain('to use it all')
    expect(text).toContain('steady week   ≈ 14.3% per day')
    expect(text).toContain('≈ 16% per day')
  })
})

describe('accounts after a login switch', () => {
  const OTHER = 'ne•••ew@example.com · 9f9f'
  const NEXT = '2026-03-14T00:00:00Z'
  const D = 24 * H
  test('a new account sample filed under the old one is dropped on reading; a genuine reset is not', () => {
    const now = T0 + 2 * D
    const samples = [
      sample(now - 2 * H, 98), sample(now - H, 99),
      sample(now - 30 * 60_000, 8, { sevenDayResetsAt: NEXT }), // the new account's meter, filed under the old one
      sample(now - 20 * 60_000, 99),
    ]
    const [r] = reportAccounts(samples, {}, now)
    expect(r!.nowPct).toBe(99)
    expect(r!.samples).toBe(3)
    // sub-second jitter in the reset time is the same window
    const jitter = [sample(T0, 5), sample(T0 + H, 6, { sevenDayResetsAt: '2026-03-09T00:00:00.400Z' })]
    expect(dropForeignSamples(jitter).dropped.size).toBe(0)
    // after the window ended a new reset time is a real weekly reset
    const week = [sample(T0, 90), sample(Date.parse(RESET) + H, 2, { sevenDayResetsAt: '2026-03-16T00:00:00Z' })]
    expect(dropForeignSamples(week).dropped.size).toBe(0)
  })
  test('a week that resets early is kept once the new reset time has held; a brief wrong label is not', () => {
    const t = T0 + 2 * D
    const early = (m: number, pct: number) => sample(t + m * 60_000, pct, { sevenDayResetsAt: NEXT })
    const now = t + H
    expect(reportAccounts([sample(t - H, 80), early(0, 1), early(20, 2)], {}, now)[0]!.nowPct).toBe(2)
    expect(reportAccounts([sample(t - H, 80), early(0, 1), early(9, 2)], {}, now)[0]!.nowPct).toBe(80)
    expect(reportAccounts([sample(t - H, 80), early(0, 1), early(20, 2), sample(t + 30 * 60_000, 81)], {}, now)[0]!.nowPct).toBe(81)
  })
  test('recording: a stale cached label is replaced when the meter contradicts it', async () => {
    const h = mkdtempSync('plan-meter-switch-')
    const old = async () => 'old@example.com'
    const fresh = async () => 'new@example.com'
    const lim = (pct: number, resets: string, ms: number) => async () => ({ ok: true as const, fetchedAt: at(ms), fiveHour: { pct: 1, resetsAt: null }, sevenDay: { pct, resetsAt: resets }, stale: false }) as never
    await recordPlanMeter({ home: h, computer: async () => 'demo-host', email: old, limits: lim(99, RESET, T0), now: () => T0 })
    // the login switched two minutes later; the label is still cached, the meter is the new account's
    await recordPlanMeter({ home: h, computer: async () => 'demo-host', email: fresh, limits: lim(8, NEXT, T0 + 2 * 60_000), now: () => T0 + 2 * 60_000 })
    const s = readSamples(h)
    expect(s).toHaveLength(2)
    expect(s[0]!.account).not.toBe(s[1]!.account)
    expect(s[1]!.sevenDayPct).toBe(8)
  })
  test('an unknown label is asked for again within a minute', async () => {
    const h = mkdtempSync('plan-meter-unknown-')
    let calls = 0
    const email = async () => (++calls === 1 ? null : 'late@example.com')
    expect(await accountLabel(h, email, T0)).toBe('unknown account')
    expect(await accountLabel(h, email, T0 + 30_000)).toBe('unknown account')
    expect(await accountLabel(h, email, T0 + 61_000)).not.toBe('unknown account')
  })
  test('each account lists only the computers signed in now, and the switch is marked', () => {
    const now = T0 + 3 * D
    const samples = [
      sample(T0 + D, 40, { computer: 'demo-host' }),
      sample(T0 + D, 40, { computer: 'demo-linux' }),
      sample(T0 + 2 * D, 3, { computer: 'demo-linux', account: OTHER, sevenDayResetsAt: NEXT }),
      sample(T0 + 2 * D + H, 5, { computer: 'demo-linux', account: OTHER, sevenDayResetsAt: NEXT }),
      sample(T0 + 2 * D + 2 * H, 41, { computer: 'demo-host' }),
    ]
    const rs = reportAccounts(samples, {}, now)
    const a = rs.find(r => r.account === ACCT)!, b = rs.find(r => r.account === OTHER)!
    expect(a.computers).toEqual(['demo-host'])
    expect(b.computers).toEqual(['demo-linux'])
    expect(b.switches).toEqual([{ at: at(T0 + 2 * D), computer: 'demo-linux' }])
    expect(a.switches).toEqual([])
  })
  test('a worker sends its account label with its samples', () => {
    expect(parseWireSamples([{ at: at(T0), account: ACCT, fiveHourPct: 1, sevenDayPct: 2, sevenDayResetsAt: RESET }])[0]!.account).toBe(ACCT)
  })
})

describe('work per hour', () => {
  const D = 24 * H
  const now = T0 + 5 * D
  const WIN0 = Date.parse(RESET) - 7 * D // the window start
  const at10 = (ms: number, v: number): CostBuckets => ({ [String(ms)]: v })
  const hourOf = (r: { hourly?: { from: number; costs: number[] } }, ms: number) => r.hourly!.costs[Math.floor((ms - r.hourly!.from) / H)]!

  test('hours line up with the window start to the reset, 168 of them, buckets summed per hour', () => {
    const b: CostBuckets = { ...at10(WIN0, 1), ...at10(WIN0 + 600_000, 2), ...at10(WIN0 + 3 * H, 4.5), ...at10(Date.parse(RESET) - 600_000, 7) }
    const [r] = reportAccounts([sample(WIN0, 5), sample(now, 15)], { 'demo-host': b }, now)
    expect(r!.hourly!.costs.length).toBe(168)
    expect(r!.hourly!.from).toBe(WIN0)
    expect(r!.hourly!.costs[0]).toBe(3)
    expect(r!.hourly!.costs[3]).toBe(4.5)
    expect(r!.hourly!.costs[167]).toBe(7)
    expect(r!.hourly!.costs[1]).toBe(0)
  })
  test('a login switch splits one computer between the accounts, by the sample in force at the bucket start', () => {
    const OTHER = 'ne•••ew@example.com · 9f9f'
    const sw = WIN0 + 2 * D
    const b: CostBuckets = { ...at10(sw - 600_000, 1), ...at10(sw, 2), ...at10(sw + H, 3) }
    const all = [sample(WIN0, 5), sample(sw - 1000, 10), sample(sw, 3, { account: OTHER }), sample(now, 20, { account: OTHER })]
    const rs = reportAccounts(all, { 'demo-host': b }, now)
    const old = rs.find(r => r.account === ACCT)!, next = rs.find(r => r.account === OTHER)!
    expect(old.hourly!.costs.reduce((a, c) => a + c, 0)).toBe(1)
    expect(next.hourly!.costs.reduce((a, c) => a + c, 0)).toBe(5)
  })
  test('before the computer first sample, or with no samples, buckets are left out; foreign samples do not count', () => {
    const b: CostBuckets = { ...at10(WIN0 + H, 9), ...at10(T0 + 2 * D, 2) }
    const [r] = reportAccounts([sample(T0 + D, 5), sample(now, 15)], { 'demo-host': b }, now)
    expect(hourOf(r!, T0 + 2 * D)).toBe(2)
    expect(r!.hourly!.costs.reduce((a, c) => a + c, 0)).toBe(2) // the bucket before the first sample (Mar 2 01:00 vs first Mar 3) is not guessed
    // a foreign sample dropped does not take over a bucket
    const foreign = sample(T0 + 2 * D - 30 * 60_000, 8, { sevenDayResetsAt: '2026-03-14T00:00:00Z' })
    const [r2] = reportAccounts([sample(T0, 5), foreign, sample(now, 15)], { 'demo-host': at10(T0 + 2 * D, 2) }, now)
    expect(hourOf(r2!, T0 + 2 * D)).toBe(2)
  })
  test('a computer on the account with no cost data is named and left out', () => {
    const all = [sample(WIN0, 5), sample(now, 15), sample(WIN0, 5, { computer: 'demo-worker' }), sample(now, 15, { computer: 'demo-worker' })]
    const [r] = reportAccounts(all, { 'demo-host': at10(WIN0, 2) }, now)
    expect(r!.hourlyMissing).toEqual(['demo-worker'])
    expect(r!.hourly!.costs[0]).toBe(2)
  })
  test('absent when nothing is known: no costs, no reset time', () => {
    const [none] = reportAccounts([sample(WIN0, 5), sample(now, 15)], { 'demo-host': {} }, now)
    expect(none!.hourly).toBeUndefined()
    const [noreset] = reportAccounts([sample(WIN0, 5, { sevenDayResetsAt: null }), sample(now, 15, { sevenDayResetsAt: null })], { 'demo-host': at10(WIN0, 2) }, now)
    expect(noreset!.hourly).toBeUndefined()
  })
  test('a reset time with sub-second jitter gives the same hour grid', () => {
    const [r] = reportAccounts([sample(WIN0, 5), sample(now, 15, { sevenDayResetsAt: '2026-03-09T00:00:00.400Z' })], { 'demo-host': at10(WIN0, 2) }, now)
    expect(r!.hourly!.from).toBe(WIN0)
    expect(r!.hourly!.costs[0]).toBe(2)
  })
})
