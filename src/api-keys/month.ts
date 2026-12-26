// The month of an API key (or, with one end date, all its days to that date), and how much of it may be used today. Pure. Days are UTC, as Anthropic counts them.

import type { KeyDate } from './types.ts'

export const DAY_MS = 24 * 3600_000

export const dayOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10)

/** The start of that day (ms), or null when it is no day of the calendar. */
export function dayStart(day: string): number | null {
  const ms = /^20\d\d-\d\d-\d\d$/.test(day) ? Date.parse(`${day}T00:00:00Z`) : NaN
  return Number.isFinite(ms) && dayOf(ms) === day ? ms : null
}

/** The end of day `d` of that month, or of its last day when it is shorter. */
function endOfDay(year: number, month: number, d: number): number {
  const last = new Date(Date.UTC(year, month + 1, 0))
  return Date.UTC(last.getUTCFullYear(), last.getUTCMonth(), Math.min(d, last.getUTCDate())) + DAY_MS
}

/**
 * The month the key is in: the calendar's, or from the day after its repeating date to that date. `end` is the first moment of the next one.
 * With one date that does not repeat there is no next one: its amount is for all the days from `since` to that date.
 */
export function monthOf(now: number, expires?: KeyDate, since?: string): { start: number; end: number } {
  if (expires && !expires.monthly) return { start: (since && dayStart(since)) || 0, end: (dayStart(expires.on) ?? 0) + DAY_MS }
  const t = new Date(now)
  const [y, m] = [t.getUTCFullYear(), t.getUTCMonth()]
  if (!expires) return { start: Date.UTC(y, m, 1), end: Date.UTC(y, m + 1, 1) }
  const d = Number(expires.on.slice(8))
  const here = endOfDay(y, m, d)
  return now < here ? { start: endOfDay(y, m - 1, d), end: here } : { start: here, end: endOfDay(y, m + 1, d) }
}

/** Is its date past? One that repeats never is. */
export const pastDate = (now: number, expires?: KeyDate): boolean => !!expires && !expires.monthly && now >= (dayStart(expires.on) ?? 0) + DAY_MS

/** How a key's use is counted: by its date, `since` the day its amount counts from when it has a single date, and `kept`: a period from before a change of the date, counted from `since` to the end of `until`. */
export interface Counted { expires?: KeyDate; since?: string; kept?: { since: string; until: string } }

/** From when the use counts now, and until when: the period of its date, with what is still kept from before a change. */
export function countedOver(now: number, k: Counted): { start: number; end: number } {
  const own = monthOf(now, k.expires, k.since)
  const kept = k.kept && { start: dayStart(k.kept.since) ?? 0, end: (dayStart(k.kept.until) ?? 0) + DAY_MS }
  return kept && now < kept.end ? { start: Math.min(own.start, kept.start), end: kept.end } : own
}

/**
 * How it is counted from now on, with another date. No change gives fresh money: what counts now goes on counting to the end of the
 * period it was set aside for, or of the new date when that is a single one still to come. Only after a date that is truly past
 * (not one that was past when it was set) does the count begin today.
 */
export function withDate(now: number, k: Counted, expires: KeyDate | undefined): Counted {
  const was = countedOver(now, k)
  const fresh = pastDate(now, k.expires) && now >= was.end
  const since = dayOf(fresh ? now : was.start)
  const end = Math.max(was.end, monthOf(now, k.expires, k.since).end)
  const single = !!expires && !expires.monthly
  return {
    ...(expires ? { expires } : {}), ...(single ? { since } : {}),
    ...(fresh || (single && !pastDate(now, expires)) ? {} : { kept: { since, until: dayOf(end - DAY_MS) } }),
  }
}

/** Today's share of a key that is to be used up: what was left this morning, spread evenly over the days left, this one counted. */
export function shareToday(o: { amountUsd: number; usedBefore: number; now: number; expires?: KeyDate }): number {
  const today = dayStart(dayOf(o.now))!
  return Math.max(0, o.amountUsd - o.usedBefore) / Math.max(1, Math.round((monthOf(o.now, o.expires).end - today) / DAY_MS))
}
