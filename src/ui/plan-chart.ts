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

/** The time window the chart spans: the first sample to the later of the last sample and the reset. */
export function timeWindow(points: readonly MeterPoint[], resetsAt: string | null): { t0: number; t1: number } {
  const t0 = Date.parse(points[0]!.at)
  let t1 = Date.parse(points[points.length - 1]!.at)
  const r = resetsAt ? Date.parse(resetsAt) : NaN
  if (Number.isFinite(r) && r > t1) t1 = r
  return { t0, t1: Math.max(t1, t0 + 1) }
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
