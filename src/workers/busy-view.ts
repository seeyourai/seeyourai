// How busy a computer is, for the pages: the shape of its figures, when it counts as full, and the one sentence about its
// history. Pure (no files, no Node). What keeps the history is busy-history.ts.

import type { JobSpace } from './job-space-view.ts'

/** One point of the history covers this long. */
export const BUSY_SLOT_MS = 5 * 60_000
/** The most points kept for one computer: 7 days of them. */
export const BUSY_MAX_POINTS = 7 * 24 * 12
/** CPU counts as full from here, and memory as short from here (percent, averaged over 5 minutes). */
export const FULL_CPU_PCT = 95
export const FULL_MEMORY_PCT = 90
/** Fewer points than this (an hour of them) say nothing yet. */
export const BUSY_ENOUGH = 12

/** One line of a history file, 5 minutes of one computer. Percentages are whole numbers; a figure that was not measured is absent. */
export interface BusyPoint {
  /** When the 5 minutes began, in seconds. */
  t: number
  /** CPU in use: the average, and the highest single reading. */
  c?: number
  h?: number
  /** Memory in use, the average. */
  m?: number
  /** The most jobs running at once. */
  j: number
  /** Disk free, in GB to one decimal; absent when no reading of it came in those 5 minutes. */
  d?: number
}

/** A computer now: the average of its readings of the last 5 minutes. */
export interface BusyNow {
  at: number
  cpuPct?: number
  memoryPct: number
  memoryTotalBytes: number
  cores: number
}

/** GET /api/workers/<name>/busy */
export interface BusyAnswer {
  /** Null: nothing was heard from it lately. */
  now: BusyNow | null
  /** Jobs running there now, and how many it takes at once (null: it takes none). */
  jobs: number
  atOnce: number | null
  /** Where it stops taking new jobs; null when it goes by a fixed number of jobs. */
  limits: { cpuPct: number; memoryPct: number } | null
  /** What its job folders take and keep; absent from an older worker, and until it has been measured. */
  jobSpace?: JobSpace
  /** Oldest first. A time with no point is a time with no figures: it was off, asleep or not connected. */
  points: BusyPoint[]
}

export type BusyDays = 1 | 7

export const cpuFull = (pct: number | undefined): boolean => pct !== undefined && pct >= FULL_CPU_PCT
export const memoryFull = (pct: number | undefined): boolean => pct !== undefined && pct >= FULL_MEMORY_PCT

export const COLLECTING = 'Collecting: the graph fills in as it runs.'

const HOUR_POINTS = 12
/** "7", "1.5": a number of points in hours, to the half hour. */
const hours = (points: number): string => String(Math.round(points / HOUR_POINTS * 2) / 2)
const minutes = (points: number): string => `${points * 5} minutes`
const jobsWords = (n: number): string => `${n} ${n === 1 ? 'job' : 'jobs'}`

/** "7 of the last 24 hours", "25 minutes of the last 24 hours", "2 of the 9 hours recorded". */
function share(points: number, recorded: number, days: BusyDays): string {
  const all = days * 24 * HOUR_POINTS
  // Nearly all of it was recorded: said of the whole time. Else only of what there is.
  const whole = recorded >= all * 0.95
  const of = whole ? (days === 1 ? 'the last 24 hours' : 'the last 7 days') : `the ${hours(recorded)} hours recorded`
  if (points >= recorded) return `all of ${of}`
  if (points < HOUR_POINTS) return `${minutes(points)} of ${of}`
  const n = hours(points)
  return whole && days === 7 || n === '1' ? `${n} ${n === '1' ? 'hour' : 'hours'} of ${of}` : `${n} of ${of}`
}

/** What the points show, in one or two short sentences. It says what was, never why. */
export function busySentence(points: readonly BusyPoint[], days: BusyDays): string {
  if (points.length < BUSY_ENOUGH) return COLLECTING
  const cpu = points.filter(p => p.c !== undefined)
  const memory = points.filter(p => p.m !== undefined)
  const out: string[] = []
  if (cpu.length) {
    const full = cpu.filter(p => cpuFull(p.c))
    if (full.length) {
      const least = Math.min(...full.map(p => p.j)), most = Math.max(...full.map(p => p.j))
      const jobs = most === 0 ? 'with no jobs running' : least === most ? `each time with ${jobsWords(most)} running` : `with ${least} to ${most} jobs running`
      out.push(`CPU was full for ${share(full.length, cpu.length, days)}, ${jobs}.`)
    } else out.push(`CPU was never full: ${Math.max(...cpu.map(p => p.c!))}% at most.`)
  }
  if (memory.length) {
    const short = memory.filter(p => memoryFull(p.m))
    out.push(short.length ? `Memory ran short for ${share(short.length, memory.length, days)}.` : 'Memory never ran short.')
  }
  return out.join(' ') || COLLECTING
}
