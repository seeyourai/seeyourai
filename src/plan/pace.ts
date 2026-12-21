// Pace per day against the weekly meter, in plain words. The goal it serves: use ALL of the weekly
// plan by its reset. Pure (no clock, no files): the caller gives `now`. All estimates.
//
//   average so far  = % used / days since the week began
//   needed          = % still unused / days left until the reset
//   compared with   = the recent burn rate (last 24 h), when there is one

const DAY_MS = 86_400_000
const WEEK_MS = 7 * DAY_MS
/** Under this long into the week an average per day says nothing yet. */
export const MIN_DAYS_GONE = 0.25
/** Under this long left, a per-day figure to hit 100% would be silly (a few hours). */
export const MIN_DAYS_LEFT = 0.125
/** A recent rate under this (% per day) is too small to compare against. */
const MIN_RECENT = 0.5

export type PaceState = 'normal' | 'just-reset' | 'ending' | 'full'

export interface PacePerDay {
  state: PaceState
  daysGone: number
  daysLeft: number
  /** Null just after the reset. */
  avgPerDay: number | null
  /** Null when already at 100% or under a few hours left. */
  neededPerDay: number | null
  /** neededPerDay / the recent rate; null without a usable recent rate. */
  needVsRecent: number | null
  /** The recent rate it is compared with (null = none). */
  recentPerDay: number | null
}

export function pacePerDay(usedPct: number, resetsMs: number, now: number, recentPerDay: number | null): PacePerDay {
  const daysLeft = Math.max(0, (resetsMs - now) / DAY_MS)
  const daysGone = Math.min(7, Math.max(0, (now - (resetsMs - WEEK_MS)) / DAY_MS))
  const full = usedPct >= 100
  const state: PaceState = full ? 'full' : daysGone < MIN_DAYS_GONE ? 'just-reset' : daysLeft < MIN_DAYS_LEFT ? 'ending' : 'normal'
  const avgPerDay = daysGone >= MIN_DAYS_GONE ? usedPct / daysGone : null
  const neededPerDay = !full && daysLeft >= MIN_DAYS_LEFT ? Math.max(0, 100 - usedPct) / daysLeft : null
  const recent = recentPerDay !== null && recentPerDay >= MIN_RECENT ? recentPerDay : null
  return { state, daysGone, daysLeft, avgPerDay, neededPerDay, needVsRecent: neededPerDay !== null && recent !== null ? neededPerDay / recent : null, recentPerDay }
}

const r1 = (n: number): string => `${Math.round(n * 10) / 10}%`
const days = (n: number): string => `${Math.round(n * 10) / 10} day${Math.round(n * 10) / 10 === 1 ? '' : 's'}`

/** A steady week, in words: the same share every day uses exactly 100% by the reset. */
export const STEADY_WEEK = `≈ ${r1(100 / 7)} per day (100% over 7 days)`

/** Two short lines: what the week has averaged, and what it takes to use all of it. */
export function pacePerDayWords(p: PacePerDay, usedPct: number): { average: string; needed: string } {
  const average = p.avgPerDay === null ? 'the week has only just begun' : `≈ ${r1(p.avgPerDay)} per day (${r1(usedPct)} in ${days(p.daysGone)})`
  if (p.state === 'full') return { average, needed: 'already at 100%' }
  if (p.neededPerDay === null) return { average, needed: `${r1(100 - usedPct)} left, and only a few hours to go` }
  const x = p.needVsRecent
  const versus = x === null ? '' : x >= 1.2 ? `: ${Math.round(x * 10) / 10}x the last 24 h` : x <= 0.85 ? ': less than the last 24 h' : ': about the same as the last 24 h'
  return { average, needed: `≈ ${r1(p.neededPerDay)} per day (${r1(100 - usedPct)} left, ${days(p.daysLeft)} to go)${versus}` }
}
