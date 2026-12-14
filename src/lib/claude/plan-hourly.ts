// Work per hour for one account's meter window: the equivalent API cost already recorded in 10-minute buckets
// per computer, put into one-hour slots from the window start to the reset. The meter itself moves in whole
// percents, too coarse per hour, so the bars come from the cost. Each bucket belongs to the account its computer
// was signed in to when the bucket began (that computer's own samples); where that is unknown the bucket is left out.

import type { CostBuckets, MeterSample } from './plan-meter.ts'

const HOUR_MS = 3_600_000
const BUCKET_MS = 10 * 60_000
export const HOURS = 168

/** Hourly work over the window: `from` is the first hour's start (epoch ms), `costs` one dollar amount per hour (0 = nothing). */
export interface HourlyWork { from: number; costs: number[] }

const t = (iso: string): number => Date.parse(iso)

/**
 * `samples` are the sound ones (foreign ones already dropped). Returns the hours plus the computers on this account
 * that have no cost data here (their work is not in the bars). `hourly` is null when no bucket could be placed.
 */
export function hourlyWork(account: string, samples: readonly MeterSample[], costs: Readonly<Record<string, CostBuckets>>, resetsAt: string | null): { hourly: HourlyWork | null; missing: string[] } {
  const reset = resetsAt ? t(resetsAt) : NaN
  if (!Number.isFinite(reset)) return { hourly: null, missing: [] }
  // The grid starts on a whole minute: the API's reset time carries sub-second jitter that would otherwise show in the labels.
  const from = Math.round((reset - HOURS * HOUR_MS) / 60_000) * 60_000
  const to = from + HOURS * HOUR_MS
  const byComputer = new Map<string, MeterSample[]>()
  for (const s of samples) byComputer.set(s.computer, [...(byComputer.get(s.computer) ?? []), s])
  const out = new Array<number>(HOURS).fill(0)
  let any = false
  const missing: string[] = []
  for (const [computer, list] of byComputer) {
    const sorted = list.sort((a, b) => t(a.at) - t(b.at))
    if (sorted.some(s => s.account === account && t(s.at) >= from) && !costs[computer]) { missing.push(computer); continue }
    const b = costs[computer]
    if (!b) continue
    let i = 0, inForce: MeterSample | null = null
    for (const k of Object.keys(b).map(Number).filter(k => Number.isFinite(k) && k >= from - BUCKET_MS && k < to).sort((x, y) => x - y)) {
      while (i < sorted.length && t(sorted[i]!.at) <= k) inForce = sorted[i++]!
      if (!inForce || inForce.account !== account) continue
      const slot = Math.floor((k - from) / HOUR_MS)
      const v = b[String(k)]!
      if (slot < 0 || slot >= HOURS || !(v > 0)) continue
      out[slot]! += v
      any = true
    }
  }
  return { hourly: any ? { from, costs: out.map(v => Math.round(v * 100) / 100) } : null, missing: missing.sort() }
}
