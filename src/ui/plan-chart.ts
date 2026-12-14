// The maths of a plan meter chart (Usage → Plans), kept apart from the SVG so it can be tested.
// The y scale is always 0-100% (the meter's own scale), never the data's range: a line at 97% sits at the top.

export interface MeterPoint { at: string; pct: number }

export const Y_TICKS = [0, 50, 100] as const
export const Y_GRID = [25, 50, 75] as const

export interface ChartBox { left: number; right: number; top: number; bottom: number }

/** Height in chart units for a percentage on a fixed 0-100 scale: `top` is 100%, `bottom` is 0%. Clamped. */
export function yFor(pct: number, box: Pick<ChartBox, 'top' | 'bottom'>): number {
  const p = Math.max(0, Math.min(100, Number.isFinite(pct) ? pct : 0))
  return box.bottom - (p / 100) * (box.bottom - box.top)
}

/** The usual meter window: 7 days. Used when the data does not carry its own. */
export const DEFAULT_WINDOW_MS = 7 * 86_400_000
const DAY = 86_400_000

/**
 * The time window the chart spans. With a reset time it is the whole meter window: `windowMs` before the reset,
 * up to the reset, whatever samples exist. Without one it falls back to the first to the last sample.
 */
export function timeWindow(points: readonly MeterPoint[], resetsAt: string | null, windowMs = DEFAULT_WINDOW_MS): { t0: number; t1: number } {
  const r = resetsAt ? Date.parse(resetsAt) : NaN
  if (Number.isFinite(r) && windowMs > 0) return { t0: r - windowMs, t1: r }
  const t0 = Date.parse(points[0]!.at)
  const t1 = Date.parse(points[points.length - 1]!.at)
  return { t0, t1: Math.max(t1, t0 + 1) }
}

/** Where an even spend would be at a time: 0% at the window start to 100% at the reset, clamped. */
export function evenPace(t: number, win: { t0: number; t1: number }): number {
  return Math.max(0, Math.min(100, ((t - win.t0) / (win.t1 - win.t0)) * 100))
}

export interface Projection { from: { t: number; pct: number }; to: { t: number; pct: number }; overCap: boolean }

/**
 * The estimate: from the last sample, straight on at `burnPerDay` to the reset. If it would pass 100% the line
 * stops where it meets the top edge (`overCap` is true). Null without a burn rate, or when the last sample is
 * already at or past the reset.
 */
export function projection(last: MeterPoint, burnPerDay: number | null, win: { t0: number; t1: number }): Projection | null {
  const t = Date.parse(last.at)
  if (burnPerDay === null || !Number.isFinite(burnPerDay) || !Number.isFinite(t) || t >= win.t1) return null
  const from = Math.max(t, win.t0)
  const start = Math.min(100, last.pct)
  const end = last.pct + burnPerDay * ((win.t1 - t) / DAY)
  if (end <= 100) return { from: { t: from, pct: start }, to: { t: win.t1, pct: Math.max(0, end) }, overCap: false }
  if (last.pct >= 100) return { from: { t: from, pct: 100 }, to: { t: win.t1, pct: 100 }, overCap: true }
  const hit = t + ((100 - last.pct) / burnPerDay) * DAY
  return { from: { t: from, pct: start }, to: { t: hit, pct: 100 }, overCap: true }
}

/** Where a time falls across the plot, in chart units. */
export function xFor(t: number, win: { t0: number; t1: number }, box: Pick<ChartBox, 'left' | 'right'>): number {
  const f = Math.max(0, Math.min(1, (t - win.t0) / (win.t1 - win.t0)))
  return box.left + f * (box.right - box.left)
}

/** Local midnights inside the window, thinned to at most `max` so the labels fit a phone. */
export function dayTicks(win: { t0: number; t1: number }, max = 4): number[] {
  const all: number[] = []
  const d = new Date(win.t0)
  d.setHours(0, 0, 0, 0)
  for (let i = 0; i < 400; i++) {
    d.setDate(d.getDate() + 1)
    const t = d.getTime()
    if (t > win.t1) break
    all.push(t)
  }
  if (all.length <= max) return all
  const step = Math.ceil(all.length / max)
  return all.filter((_, i) => i % step === 0)
}

/** The sample nearest a time (the hover and tap readout). */
export function nearest(points: readonly MeterPoint[], t: number): MeterPoint {
  let best = points[0]!, bd = Infinity
  for (const p of points) {
    const dd = Math.abs(Date.parse(p.at) - t)
    if (dd < bd) { bd = dd; best = p }
  }
  return best
}

/** What a screen reader hears for the chart. */
export function chartLabel(points: readonly MeterPoint[], resetsAt: string | null): string {
  const first = Math.round(Math.min(100, points[0]!.pct)), last = Math.round(Math.min(100, points[points.length - 1]!.pct))
  const peak = Math.round(Math.min(100, Math.max(...points.map(p => p.pct))))
  const reset = resetsAt ? `, next reset ${new Date(resetsAt).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })}` : ''
  return `The 7-day meter on a 0 to 100 percent scale, from ${first}% to ${last}% (peak ${peak}%)${reset}`
}

// ---- work per hour (the strip of bars under the line) ----

export interface Hourly { from: number; costs: readonly number[] }
export const HOUR_MS = 3_600_000

/** One bar per hour that had work: x and width on the same plot as the line (`win` is the line's window), height as a share of the busiest hour. Empty hours get no bar. */
export function hourBars(h: Hourly, win: { t0: number; t1: number }, box: Pick<ChartBox, 'left' | 'right'>, maxHeight: number): { i: number; x: number; width: number; height: number }[] {
  const peak = Math.max(0, ...h.costs)
  if (!(peak > 0)) return []
  const out: { i: number; x: number; width: number; height: number }[] = []
  h.costs.forEach((c, i) => {
    if (!(c > 0)) return
    const a = h.from + i * HOUR_MS
    const x0 = xFor(a, win, box), x1 = xFor(a + HOUR_MS, win, box)
    if (x1 <= x0) return
    out.push({ i, x: x0, width: Math.max(0.4, x1 - x0 - 0.3), height: Math.max(1, (c / peak) * maxHeight) })
  })
  return out
}

/** The hour under a position across the plot (0..1), or null outside the hours. */
export function hourAt(f: number, h: Hourly, win: { t0: number; t1: number }): number | null {
  const i = Math.floor((win.t0 + Math.max(0, Math.min(1, f)) * (win.t1 - win.t0) - h.from) / HOUR_MS)
  return i >= 0 && i < h.costs.length ? i : i === h.costs.length && f >= 1 ? i - 1 : null
}

/** "Tue 2-3 PM": the hour in local time, from the instants (an hour is an hour of real time, so a clock change is safe). */
export function hourName(startMs: number, locale?: string, timeZone?: string): string {
  const part = (t: number) => {
    const d = new Date(t)
    const ps = new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit', timeZone }).formatToParts(d)
    const onTheHour = ps.find(p => p.type === 'minute')?.value === '00'
    const keep = ps.filter(p => p.type === 'hour' || (!onTheHour && (p.type === 'minute' || p.type === 'literal')))
    return { time: keep.map(p => p.value).join('').trim(), period: ps.find(p => p.type === 'dayPeriod')?.value ?? '' }
  }
  const a = part(startMs), b = part(startMs + HOUR_MS)
  const wd = new Date(startMs).toLocaleDateString(locale, { weekday: 'short', timeZone })
  return `${wd} ${a.time}${a.period && a.period !== b.period ? ` ${a.period}` : ''}-${b.time}${b.period ? ` ${b.period}` : ''}`
}

const dollars = (n: number): string => `$${n >= 100 ? Math.round(n) : n.toFixed(2)}`

/** The readout for an hour: "Tue 2-3 PM: about $4.10 of work", or that there was none. */
export function hourReadout(h: Hourly, i: number, locale?: string, timeZone?: string): string {
  const c = h.costs[i] ?? 0
  const name = hourName(h.from + i * HOUR_MS, locale, timeZone)
  return c > 0 ? `${name}: about ${dollars(c)} of work` : `${name}: no work recorded`
}

/** What a screen reader hears for the strip. */
export function hourlyLabel(h: Hourly, locale?: string, timeZone?: string): string {
  let best = 0
  h.costs.forEach((c, i) => { if (c > (h.costs[best] ?? 0)) best = i })
  const active = h.costs.filter(c => c > 0).length
  return `Work per hour over the week, in equivalent API cost: ${active} active hours, busiest ${hourReadout(h, best, locale, timeZone)}`
}
