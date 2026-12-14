// How many points of the 7-day plan meter went in the last 1 h / 5 h / 24 h, worked out from the
// meter's samples. Pure (no file access) so the dashboard and the CLI share it. All estimates.
//
// For each span: the difference between the newest sample and the meter at the cut-off (the sample
// nearest it, the last one at or before). A reset
// inside the span counts only what was used since it (the meter starts again from 0), and says so. A
// history that does not reach back to the cut-off gives no number ("not enough samples").

export const RECENT_SPANS_H = [1, 5, 24] as const

export interface RecentUseSpan {
  hours: number
  /** Meter points used in the span; null when the samples do not reach back that far. */
  points: number | null
  /** The meter reset inside the span, so `points` counts only since the reset. */
  sinceReset: boolean
}

export interface MeterPoint { at: string; pct: number; resetsAt: string | null }

const HOUR = 3_600_000
const ms = (iso: string): number => Date.parse(iso)
const resetKey = (iso: string | null): number | null => (iso && Number.isFinite(ms(iso)) ? Math.round(ms(iso) / HOUR) : null)

export function recentUse(samples: readonly MeterPoint[], now: number, spans: readonly number[] = RECENT_SPANS_H): RecentUseSpan[] {
  const sorted = samples.filter(s => ms(s.at) <= now).sort((a, b) => ms(a.at) - ms(b.at))
  const last = sorted[sorted.length - 1]
  return spans.map(hours => {
    const none: RecentUseSpan = { hours, points: null, sinceReset: false }
    if (!last) return none
    const cut = now - hours * HOUR
    // The history must reach back to the cut-off, give or take a quarter of the span (at most 30 min).
    const tol = Math.min(hours * HOUR * 0.25, 30 * 60_000)
    if (ms(sorted[0]!.at) > cut + tol) return none
    // The meter is only written when it changes (or hourly), so its value at the cut-off is the last
    // sample at or before it; failing that, the first one just after.
    let ref = 0
    for (let i = 1; i < sorted.length && ms(sorted[i]!.at) <= cut; i++) ref = i
    // A reset after the reference: a lower meter, or a new reset time.
    let resetAt = -1
    for (let i = ref + 1; i < sorted.length; i++) {
      const a = sorted[i - 1]!, b = sorted[i]!
      if (b.pct < a.pct || (resetKey(a.resetsAt) !== null && resetKey(b.resetsAt) !== null && resetKey(a.resetsAt) !== resetKey(b.resetsAt))) resetAt = i
    }
    if (resetAt >= 0) return { hours, points: Math.max(0, last.pct), sinceReset: true }
    return { hours, points: Math.max(0, last.pct - sorted[ref]!.pct), sinceReset: false }
  })
}

const pts = (n: number): string => `${Math.round(n * 10) / 10}%`
const label = (h: number): string => (h === 1 ? 'last hour' : `last ${h} h`)

/** "+1% last hour · +3% last 5 h · +8% last 24 h"; a span without enough samples says so. */
export function recentUseText(spans: readonly RecentUseSpan[]): string {
  return spans.map(s => s.points === null ? `${label(s.hours)}: not enough samples` : `+${pts(s.points)} ${label(s.hours)}${s.sinceReset ? ' (since the reset)' : ''}`).join(' · ')
}
