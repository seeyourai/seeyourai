// The moment every picture is taken. The server, the example data and the browser all read
// the same "now", so "31m ago", "Today WED Dec 2" and the cost of "today" come out the same on
// every run, on any day.

/** A Wednesday afternoon. */
export const NOW = Date.parse('2026-12-02T14:53:00Z')
/** The zone the pages are shown in. UTC, so no machine's own zone shows up. */
export const TZ = 'UTC'

/** "2h4m" -> milliseconds (the seed's dates are written as "ago"). */
const UNIT: Record<string, number> = { d: 86400e3, h: 3600e3, m: 60e3, s: 1e3 }
export const ago = (s: string): number => [...s.matchAll(/(\d+)([dhms])/g)].reduce((n, m) => n + Number(m[1]) * UNIT[m[2]!]!, 0)

/**
 * Make this process's clock read `now` and stand still there, so a time the dashboard prints
 * ("checked 2:53:00 PM") is the same on every run. Only `Date` is changed: timers run as usual.
 */
export function pinClock(now: number): void {
  const Real = Date
  class Pinned extends Real {
    constructor(...a: unknown[]) {
      if (a.length === 0) super(now)
      else super(...(a as [string | number]))
    }
    static override now(): number {
      return now
    }
  }
  globalThis.Date = Pinned as DateConstructor
}
