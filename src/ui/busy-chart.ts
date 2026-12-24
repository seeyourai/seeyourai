// The maths of the "How busy it is" graphs (components/ComputerBusy.tsx), kept apart from the SVG so it can be tested.
// A time with no point stays empty: every line is cut there.

import { BUSY_SLOT_MS, type BusyDays, type BusyPoint } from '../workers/view.ts'
import { HOUR_MS, hourName } from './plan-chart.ts'

/** One point on screen: 5 minutes, or an hour in the 7 days view. */
export interface BusyDot {
  /** Where it begins, and how long it covers (ms). */
  t: number
  span: number
  cpu?: number
  /** The highest single CPU reading. */
  peak?: number
  memory?: number
  jobs: number
}
export type BusyFigure = 'cpu' | 'memory' | 'jobs'

const highest = (xs: readonly (number | undefined)[]): number | undefined => {
  const known = xs.filter((x): x is number => x !== undefined)
  return known.length ? Math.max(...known) : undefined
}

/** What is drawn: every 5 minutes of 24 hours, or for 7 days one point per hour with that hour's highest 5 minutes, so a short peak stays. */
export function busyDots(points: readonly BusyPoint[], days: BusyDays): BusyDot[] {
  const dots = points.map((p): BusyDot => ({ t: p.t * 1000, span: BUSY_SLOT_MS, jobs: p.j, ...(p.c !== undefined ? { cpu: p.c } : {}), ...(p.h !== undefined ? { peak: p.h } : {}), ...(p.m !== undefined ? { memory: p.m } : {}) }))
  if (days === 1) return dots
  return [...Map.groupBy(dots, d => Math.floor(d.t / HOUR_MS) * HOUR_MS)].map(([t, ds]): BusyDot => {
    const cpu = highest(ds.map(d => d.cpu)), peak = highest(ds.map(d => d.peak)), memory = highest(ds.map(d => d.memory))
    return { t, span: HOUR_MS, jobs: Math.max(...ds.map(d => d.jobs)), ...(cpu !== undefined ? { cpu } : {}), ...(peak !== undefined ? { peak } : {}), ...(memory !== undefined ? { memory } : {}) }
  })
}

/** The dots of one figure in unbroken runs: a missing 5 minutes (or hour) ends one. */
export function busyRuns(dots: readonly BusyDot[], figure: BusyFigure): BusyDot[][] {
  const runs: BusyDot[][] = []
  for (const d of dots) {
    if (d[figure] === undefined) continue
    const run = runs.at(-1), last = run?.at(-1)
    if (last && d.t - last.t === last.span) run!.push(d)
    else runs.push([d])
  }
  return runs
}

export interface Plot { t0: number; t1: number; width: number; height: number; max: number }
export const busyX = (t: number, p: Plot): number => Math.max(0, Math.min(1, (t - p.t0) / (p.t1 - p.t0))) * p.width
export const busyY = (v: number, p: Plot): number => p.height - Math.max(0, Math.min(1, v / p.max)) * p.height

/** The line and the area under it. A percentage goes from the middle of one stretch to the next; jobs are steps. The last one ends now, not in the future. */
export function busyPaths(run: readonly BusyDot[], figure: BusyFigure, p: Plot): { line: string; area: string; end: { x: number; y: number } } {
  const n = (v: number) => v.toFixed(1)
  const at: { x: number; y: number }[] = []
  const x = (t: number) => busyX(Math.min(t, p.t1), p)
  run.forEach((d, i) => {
    const y = busyY(d[figure] ?? 0, p)
    // The ends reach the edges of their stretch, so a run of one point is still a line that can be seen.
    if (figure === 'jobs' || i === 0) at.push({ x: x(d.t), y })
    if (figure !== 'jobs') at.push({ x: x(d.t + d.span / 2), y })
    if (figure === 'jobs' || i === run.length - 1) at.push({ x: x(d.t + d.span), y })
  })
  const line = at.map((q, i) => `${i ? 'L' : 'M'}${n(q.x)} ${n(q.y)}`).join('')
  const end = at.at(-1)!
  return { line, area: `${line}L${n(end.x)} ${n(p.height)}L${n(at[0]!.x)} ${n(p.height)}Z`, end }
}

/** The top of the jobs graph: an even number, so its middle grid line is a whole number of jobs too. */
export const jobsTop = (dots: readonly BusyDot[]): number => { const n = Math.max(2, ...dots.map(d => d.jobs)); return n + n % 2 }

/** Round local times for the axis: hours in a day, days in a week; `room` is how many labels fit. */
export function busyTicks(t0: number, t1: number, days: BusyDays, room: number): { t: number; words: string }[] {
  const every = days === 7 ? 24 : [3, 6, 12].find(h => 24 / h <= room) ?? 12
  const out: { t: number; words: string }[] = []
  const d = new Date(t0)
  d.setMinutes(0, 0, 0)
  // By the wall clock, hour by hour, so a day with a clock change still has its labels on round hours.
  for (let i = 0, t = d.getTime(); t <= t1 && i < 200; i++, t += HOUR_MS) {
    const h = new Date(t)
    if (t < t0 || h.getHours() % every !== 0) continue
    out.push({ t, words: days === 7 ? h.toLocaleDateString(undefined, { weekday: 'short' }) : h.toLocaleTimeString(undefined, { hour: 'numeric' }) })
  }
  return out
}

/** The dot under a time, or null in a gap. */
export const dotAt = (dots: readonly BusyDot[], t: number): BusyDot | null => dots.find(d => t >= d.t && t < d.t + d.span) ?? null

const clock = (t: number, days: BusyDays) => new Date(t).toLocaleString(undefined, { ...(days === 7 ? { weekday: 'short' } as const : {}), hour: 'numeric', minute: '2-digit' })

/** "2:35 PM · CPU 82% · memory 61% · 6 jobs": the moment pointed at, short enough for one line on a phone. */
export function dotWords(at: number, d: BusyDot | null, days: BusyDays): string {
  if (!d) return `${clock(at, days)} · no figures (off, asleep or not connected)`
  const when = d.span === HOUR_MS ? hourName(d.t) : clock(d.t, days)
  // The highest reading only where it says more than the average does.
  const peak = d.cpu !== undefined && d.peak !== undefined && d.peak - d.cpu >= 5 ? ` (peak ${d.peak}%)` : ''
  return [when, d.cpu === undefined ? null : `CPU ${d.cpu}%${peak}`, d.memory === undefined ? null : `memory ${d.memory}%`, `${d.jobs} ${d.jobs === 1 ? 'job' : 'jobs'}`].filter(Boolean).join(' · ')
}
