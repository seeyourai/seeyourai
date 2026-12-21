// The old way tick decided "does this schedule start at this minute" next to the Trigger's way, over many generated
// schedules and minutes. Same answers, or the move to the Trigger changed behaviour.

import { expect, test } from 'bun:test'
import { cronMatches } from '../src/calendar/cron.ts'
import { triggerOf } from '../src/calendar/index.ts'
import { parseRepeat, repeatMatches, repeatProblem } from '../src/calendar/repeat.ts'
import { endsPassed, parseCountValue, parseEnds, parseRunsValue } from '../src/calendar/when.ts'
import { localDateKey, parseLocalDate } from '../src/lib/core/dates.ts'

interface Fields { cron?: string; repeat?: string; starts?: string; ends?: string; count?: string; runs?: string }

/** What tick did before the Trigger: null = skipped as invalid, else whether this minute starts a run. */
function oldWay(f: Fields, now: Date, minute: Date): boolean | null {
  const starts = f.starts?.trim() || null
  const ends = f.ends?.trim() || null
  let count: number | null = null
  if (starts && !parseLocalDate(starts)) return null
  if (ends && !parseEnds(ends)) return null
  if (f.count !== undefined) {
    count = parseCountValue(f.count)
    if (count === null) return null
  }
  const runs = parseRunsValue(f.runs ?? null) ?? 0
  if (f.repeat && repeatProblem(f.repeat, { starts })) return null
  const within = !(starts && localDateKey(now) < starts) && !endsPassed(ends, now) && !(count !== null && runs >= count)
  if (!within) return false
  if (f.repeat) {
    const rule = parseRepeat(f.repeat)
    return rule ? repeatMatches(rule, minute, starts) : false
  }
  return cronMatches(f.cron!, minute)
}

function newWay(f: Fields, now: Date, minute: Date): boolean | null {
  const t = triggerOf({ ...f, until: null })
  if (t.problem(now, 'fault')) return null
  return t.active(now) && t.dueAt(minute)
}

// A small, repeatable generator (no randomness between runs).
let seed = 20261220
const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n }
const pick = <T>(xs: readonly T[]): T => xs[rnd(xs.length)]!

const CRONS = ['* * * * *', '*/5 * * * *', '30 7 * * 1-5', '0 9 * * 1', '15 3 31 * *', '0 0 29 2 *', '0 12 1,15 * *', '45 23 * * 0,6', '0 9 1 * 1', '5 4 * * *']
const REPEATS = [
  'FREQ=WEEKLY;BYDAY=MO,WE;BYHOUR=09;BYMINUTE=00',
  'FREQ=WEEKLY;INTERVAL=2;BYDAY=TU;BYHOUR=09;BYMINUTE=30',
  'FREQ=MONTHLY;BYDAY=2TU;BYHOUR=09;BYMINUTE=00',
  'FREQ=MONTHLY;BYDAY=-1FR;BYHOUR=17;BYMINUTE=00',
  'FREQ=MONTHLY;INTERVAL=3;BYDAY=1MO;BYHOUR=08;BYMINUTE=15',
  'FREQ=DAILY;BYHOUR=09;BYMINUTE=00',
]
const DAYS = ['2026-03-08', '2026-03-29', '2026-10-25', '2026-11-01', '2026-12-01', '2026-12-18', '2026-12-31', '2027-01-15', '2026-02-30', 'soon']
const ENDS = ['2026-12-10', '2026-12-31', '2027-02-01', '2026-12-18T09:00', '2026-12-18 07:30', '2026-13-01', 'never']

function generate(): Fields[] {
  const out: Fields[] = []
  for (let i = 0; i < 160; i++) {
    const f: Fields = rnd(3) === 0 ? { repeat: pick(REPEATS) } : { cron: pick(CRONS) }
    if (rnd(2)) f.starts = pick(DAYS)
    if (rnd(2)) f.ends = pick(ENDS)
    if (rnd(3) === 0) f.count = pick(['3', '1', '0', 'x', '12'])
    if (rnd(3) === 0) f.runs = pick(['0', '2', '3', '12', 'y'])
    out.push(f)
  }
  return out
}

test('tick and the Trigger agree on every generated schedule and minute', () => {
  const nows = [new Date(2026, 2, 8, 2, 30), new Date(2026, 9, 25, 1, 30), new Date(2026, 11, 18, 9, 0), new Date(2026, 11, 31, 23, 59), new Date(2027, 0, 15, 12, 0)]
  let compared = 0
  let decided = 0
  for (const f of generate()) {
    for (const now of nows) {
      for (let k = 0; k < 8; k++) {
        const minute = new Date(now.getTime() + (k - 4) * 60_000 * pick([1, 7, 60, 600, 1440]))
        const a = oldWay(f, now, minute)
        const b = newWay(f, now, minute)
        const why = JSON.stringify({ f, now: now.toISOString(), minute: minute.toISOString() })
        // Skipped as invalid stays skipped. The one new refusal is an end before the start: it never ran, and now says why.
        if (a === null) expect(b, why).toBeNull()
        else expect(b === true, why).toBe(a)
        compared++
        if (a === true) decided++
      }
    }
  }
  // The generator must reach both answers, or the comparison proves nothing.
  expect(compared).toBeGreaterThan(5000)
  expect(decided).toBeGreaterThan(20)
})
