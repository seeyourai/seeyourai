// When a schedule runs, as the simple choices the New schedule form offers, and as the cron line the
// file keeps. Pure: the form and the routes both use it, and `cronToWhen(whenToCron(w))` gives `w`
// back. A cron that is none of the simple choices has no `When` (the form shows it as Advanced).

import { describeCron, nextRuns } from './cron.ts'
import { boundedRepeatNextRuns, normalizeRepeat, normalizeUntil, parseRepeat, repeatProblem, repeatWords, untilClockWords, untilProblem } from './schedule-repeat.ts'

/** Longest prompt saved: a session takes a schedule of about 16 KB at most (docs/SCHEDULES.md), so stay under it. */
export const MAX_PROMPT_BYTES_SAVED = 15_000
/** From here the form says the prompt is long. */
export const WARN_PROMPT_BYTES = 12_000
/** The longest file name's stem, and the longest title. */
export const MAX_NAME_CHARS = 48
export const MAX_TITLE_CHARS = 80

export type When =
  | { kind: 'minutes'; every: number }
  | { kind: 'hourly'; minute: number }
  | { kind: 'daily'; hour: number; minute: number }
  | { kind: 'weekdays'; hour: number; minute: number }
  /** days: 0 = Sunday … 6 = Saturday, sorted, at least one. */
  | { kind: 'weekly'; days: number[]; hour: number; minute: number }
  /** every: 2..31 days of the month (`*\/N`). */
  | { kind: 'everyDays'; every: number; hour: number; minute: number }
  /** day: 1..31 day of the month. */
  | { kind: 'monthly'; day: number; hour: number; minute: number }

/** The "every N minutes" choices: the ones that divide the hour, so the gaps are even. */
export const MINUTE_STEPS = [1, 2, 3, 4, 5, 6, 10, 12, 15, 20, 30] as const

export const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
export const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

const pad = (n: number) => String(n).padStart(2, '0')
const clock = (h: number, m: number) => `${pad(h)}:${pad(m)}`
const isInt = (n: unknown, lo: number, hi: number): n is number => typeof n === 'number' && Number.isInteger(n) && n >= lo && n <= hi

/** Why this is not a usable `When`, or null. */
export function whenProblem(w: When): string | null {
  switch (w.kind) {
    case 'minutes': return (MINUTE_STEPS as readonly number[]).includes(w.every) ? null : 'Pick one of the listed numbers of minutes.'
    case 'hourly': return isInt(w.minute, 0, 59) ? null : 'The minute must be 0 to 59.'
    case 'daily':
    case 'weekdays': return isInt(w.hour, 0, 23) && isInt(w.minute, 0, 59) ? null : 'The time must be a real time of day.'
    case 'weekly':
      if (!isInt(w.hour, 0, 23) || !isInt(w.minute, 0, 59)) return 'The time must be a real time of day.'
      return w.days.length > 0 && w.days.every(d => isInt(d, 0, 6)) ? null : 'Pick at least one day.'
    case 'everyDays':
      if (!isInt(w.hour, 0, 23) || !isInt(w.minute, 0, 59)) return 'The time must be a real time of day.'
      return isInt(w.every, 2, 31) ? null : 'Every N days must be between 2 and 31.'
    case 'monthly':
      if (!isInt(w.hour, 0, 23) || !isInt(w.minute, 0, 59)) return 'The time must be a real time of day.'
      return isInt(w.day, 1, 31) ? null : 'Day of month must be 1 to 31.'
  }
}

/** The cron line for a choice. Throws if the choice is not valid (check `whenProblem` first). */
export function whenToCron(w: When): string {
  const bad = whenProblem(w)
  if (bad) throw new Error(bad)
  switch (w.kind) {
    case 'minutes': return w.every === 1 ? '* * * * *' : `*/${w.every} * * * *`
    case 'hourly': return `${w.minute} * * * *`
    case 'daily': return `${w.minute} ${w.hour} * * *`
    case 'weekdays': return `${w.minute} ${w.hour} * * 1-5`
    case 'weekly': {
      const days = [...new Set(w.days)].sort((a, b) => a - b)
      if (days.length === 7) return `${w.minute} ${w.hour} * * *`
      if (days.join() === '1,2,3,4,5') return `${w.minute} ${w.hour} * * 1-5`
      return `${w.minute} ${w.hour} * * ${days.join(',')}`
    }
    case 'everyDays': return `${w.minute} ${w.hour} */${w.every} * *`
    case 'monthly': return `${w.minute} ${w.hour} ${w.day} * *`
  }
}

const NUM = /^\d{1,2}$/

/** The simple choice a cron line is, or null when it is anything else. */
export function cronToWhen(cron: string): When | null {
  const f = cron.trim().split(/\s+/)
  if (f.length !== 5) return null
  const [min, hour, dom, mon, dow] = f as [string, string, string, string, string]
  if (mon !== '*') return null
  if (dom !== '*') {
    if (dow !== '*' || !NUM.test(min) || !isInt(Number(min), 0, 59) || !NUM.test(hour) || !isInt(Number(hour), 0, 23)) return null
    const minute = Number(min), h = Number(hour)
    if (NUM.test(dom) && isInt(Number(dom), 1, 31)) return { kind: 'monthly', day: Number(dom), hour: h, minute }
    const domStep = /^\*\/(\d{1,2})$/.exec(dom)
    if (domStep) {
      const every = Number(domStep[1])
      if (every === 1) return { kind: 'daily', hour: h, minute }
      if (isInt(every, 2, 31)) return { kind: 'everyDays', every, hour: h, minute }
    }
    return null
  }
  if (min === '*' && hour === '*' && dow === '*') return { kind: 'minutes', every: 1 }
  const step = /^\*\/(\d{1,2})$/.exec(min)
  if (step && hour === '*' && dow === '*') {
    const every = Number(step[1])
    return (MINUTE_STEPS as readonly number[]).includes(every) ? { kind: 'minutes', every } : null
  }
  if (!NUM.test(min) || !isInt(Number(min), 0, 59)) return null
  const minute = Number(min)
  if (hour === '*' && dow === '*') return { kind: 'hourly', minute }
  if (!NUM.test(hour) || !isInt(Number(hour), 0, 23)) return null
  const h = Number(hour)
  if (dow === '*') return { kind: 'daily', hour: h, minute }
  if (dow === '1-5') return { kind: 'weekdays', hour: h, minute }
  const days = dow.split(',')
  if (!days.every(d => /^[0-7]$/.test(d))) return null
  const set = [...new Set(days.map(d => Number(d) % 7))].sort((a, b) => a - b)
  if (set.length === 7) return { kind: 'daily', hour: h, minute }
  if (set.join() === '1,2,3,4,5') return { kind: 'weekdays', hour: h, minute }
  return { kind: 'weekly', days: set, hour: h, minute }
}

/** "Every weekday at 07:30". */
export function whenWords(w: When): string {
  switch (w.kind) {
    case 'minutes': return w.every === 1 ? 'Every minute' : `Every ${w.every} minutes`
    case 'hourly': return w.minute === 0 ? 'Every hour, on the hour' : `Every hour at :${pad(w.minute)}`
    case 'daily': return `Every day at ${clock(w.hour, w.minute)}`
    case 'weekdays': return `Every weekday at ${clock(w.hour, w.minute)}`
    case 'weekly': {
      const names = [...w.days].sort((a, b) => a - b).map(d => DAY_NAMES[d]!)
      const list = names.length === 1 ? `${names[0]}` : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
      return `Every ${list} at ${clock(w.hour, w.minute)}`
    }
    case 'everyDays': return `Every ${w.every} days at ${clock(w.hour, w.minute)}`
    case 'monthly': return `Monthly on day ${w.day} at ${clock(w.hour, w.minute)}`
  }
}

/** The five fields, each of a form a cron line may have; the one check on a typed line. */
const FIELD = (lo: number, hi: number) => {
  const n = `(?:0?\\d{1,2})`
  const range = `${n}(?:-${n})?`
  return { re: new RegExp(`^(?:\\*|${range})(?:/\\d{1,2})?(?:,(?:\\*|${range})(?:/\\d{1,2})?)*$`), lo, hi }
}
const FIELDS = [FIELD(0, 59), FIELD(0, 23), FIELD(1, 31), FIELD(1, 12), FIELD(0, 7)]

/**
 * Why a cron line cannot be saved, or null. The five fields are checked against the forms the
 * matcher (cron.ts) reads (`*`, lists, ranges, steps) and their ranges; then the matcher itself must
 * find a run in the next year, so a line that never fires (31 February) is refused.
 */
export function cronProblem(cron: string, now: Date = new Date()): string | null {
  if (cron.length > 120 || /[\r\n"'\\]/.test(cron)) return 'That is not a cron line.'
  const f = cron.trim().split(/\s+/)
  if (f.length !== 5) return 'A cron line has five parts: minute, hour, day of month, month, day of week.'
  for (const [i, part] of f.entries()) {
    const { re, lo, hi } = FIELDS[i]!
    if (!re.test(part)) return `"${part}" is not something the ${['minute', 'hour', 'day of month', 'month', 'day of week'][i]} part can be.`
    for (const m of part.matchAll(/(?<![/\d])\d+/g)) {
      const v = Number(m[0])
      if (v < lo || v > hi) return `${v} is outside ${lo} to ${hi} for the ${['minute', 'hour', 'day of month', 'month', 'day of week'][i]} part.`
    }
    for (const m of part.matchAll(/(\d+)-(\d+)/g)) if (Number(m[1]) > Number(m[2])) return `"${m[0]}" runs backwards.`
    for (const m of part.matchAll(/\/(\d+)/g)) if (Number(m[1]) < 1) return 'A step must be 1 or more.'
  }
  return nextRuns(cron, now, 1).length ? null : 'That line never comes due in the next year.'
}

/** The cron line in words: a simple choice by its own words, anything else by cron.ts. */
export function cronWords(cron: string): string {
  const w = cronToWhen(cron)
  return w ? whenWords(w) : describeCron(cron)
}

// --- one-time `at:` helpers -------------------------------------------------------------

const AT_LOCAL_RE = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?$/
const AT_TZ_RE = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?(Z|[+-]\d{2}:?\d{2})$/i

function validCalendarDate(year: number, month: number, day: number, hour: number, minute: number, second: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) return false
  const u = new Date(Date.UTC(year, month - 1, day, hour, minute, second, 0))
  return u.getUTCFullYear() === year && u.getUTCMonth() === month - 1 && u.getUTCDate() === day
}

/**
 * Parse a one-time `at:` timestamp. Local ISO-like values (`2026-12-10T08:00` or `2026-12-10 08:00`)
 * are interpreted in the computer's local time zone; values with `Z` or `±HH:MM` use that offset.
 * Returns null if malformed or not a real calendar date/time.
 */
export function parseAtDate(raw: string): Date | null {
  const s = raw.trim()
  const local = AT_LOCAL_RE.exec(s)
  if (local) {
    const [, ys, ms, ds, hs, mis, ss] = local
    const y = Number(ys), m = Number(ms), day = Number(ds), h = Number(hs), min = Number(mis), sec = Number(ss ?? 0)
    if (!validCalendarDate(y, m, day, h, min, sec)) return null
    const d = new Date(y, m - 1, day, h, min, sec, 0)
    return d.getFullYear() === y && d.getMonth() === m - 1 && d.getDate() === day && d.getHours() === h && d.getMinutes() === min ? d : null
  }
  const tz = AT_TZ_RE.exec(s)
  if (!tz) return null
  const [, ys, ms, ds, hs, mis, ss, zone] = tz
  const y = Number(ys), m = Number(ms), day = Number(ds), h = Number(hs), min = Number(mis), sec = Number(ss ?? 0)
  if (!validCalendarDate(y, m, day, h, min, sec)) return null
  let normZone = zone!.toUpperCase()
  if (normZone !== 'Z') {
    const offH = Number(normZone.slice(1, 3))
    const offM = Number(normZone.slice(-2))
    if (offH > 23 || offM > 59) return null
    if (!normZone.includes(':')) normZone = `${normZone.slice(0, 3)}:${normZone.slice(3)}`
  }
  const iso = `${ys}-${ms}-${ds}T${hs}:${mis}:${ss ?? '00'}${normZone}`
  const msVal = Date.parse(iso)
  return Number.isFinite(msVal) ? new Date(msVal) : null
}

/** Normalize a valid `at:` string to ISO-like format (`2026-12-10T08:00` or with offset/Z), or null if invalid. */
export function normalizeAt(raw: string): string | null {
  if (!parseAtDate(raw)) return null
  const s = raw.trim().replace(' ', 'T')
  const tz = /([+-]\d{2})(\d{2})$/.exec(s)
  if (tz) return s.slice(0, -4) + `${tz[1]}:${tz[2]}`
  return s.replace(/z$/, 'Z')
}

/** Why a one-time `at:` value cannot be saved (invalid or in the past), or null. */
export function atProblem(raw: string, now: Date = new Date()): string | null {
  if (!raw.trim()) return 'Pick a date and time.'
  const d = parseAtDate(raw)
  if (!d) return 'That is not a valid date and time (use YYYY-MM-DD HH:MM or 2026-12-10T08:00).'
  if (d.getTime() < now.getTime()) return 'That time is in the past.'
  return null
}

/** "once, Thu Dec 10 8:00 AM" in the computer's local time zone. */
export function onceWords(d: Date): string {
  const h = d.getHours()
  const m = pad(d.getMinutes())
  const ampm = h < 12 ? 'AM' : 'PM'
  const h12 = h % 12 === 0 ? 12 : h % 12
  return `once, ${DAY_SHORT[d.getDay()]} ${MONTH_SHORT[d.getMonth()]} ${d.getDate()} ${h12}:${m} ${ampm}`
}

// --- repeating `starts:` / `ends:` / `count:` / `runs:` helpers ----------------------------

const DATE_YMD_RE = /^(\d{4})-(\d{2})-(\d{2})$/

/** Local `YYYY-MM-DD` for a `Date`. */
export function localDateKey(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** Parse a `YYYY-MM-DD` calendar date in local time; null if malformed or impossible (e.g. Feb 30). */
export function parseLocalDate(raw: string): { year: number; month: number; day: number; date: Date } | null {
  const m = DATE_YMD_RE.exec(raw.trim())
  if (!m) return null
  const year = Number(m[1]), month = Number(m[2]), day = Number(m[3])
  if (!validCalendarDate(year, month, day, 0, 0, 0)) return null
  const date = new Date(year, month - 1, day, 0, 0, 0, 0)
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day
    ? { year, month, day, date }
    : null
}

/** Parse a positive integer (`>= 1`) for `count:`, or null. */
export function parseCountValue(raw: string | number | null | undefined): number | null {
  if (raw === null || raw === undefined) return null
  if (typeof raw === 'number') return Number.isInteger(raw) && raw >= 1 ? raw : null
  const s = raw.trim()
  if (!/^\d+$/.test(s)) return null
  const n = Number(s)
  return Number.isSafeInteger(n) && n >= 1 ? n : null
}

/** Parse a non-negative integer (`>= 0`) for `runs:`, or null. */
export function parseRunsValue(raw: string | number | null | undefined): number | null {
  if (raw === null || raw === undefined) return null
  if (typeof raw === 'number') return Number.isInteger(raw) && raw >= 0 ? raw : null
  const s = raw.trim()
  if (!/^\d+$/.test(s)) return null
  const n = Number(s)
  return Number.isSafeInteger(n) && n >= 0 ? n : null
}

/**
 * `ends:` is a calendar day (`2027-01-31`, inclusive) or a moment, written as `at:` is
 * (`2026-12-11T07:00`). A day lets the schedule run through that day; a moment means nothing starts at or after it.
 */
export type EndsBound = { kind: 'day'; key: string } | { kind: 'moment'; at: Date }

export function parseEnds(raw: string | null | undefined): EndsBound | null {
  const s = raw?.trim()
  if (!s) return null
  if (parseLocalDate(s)) return { kind: 'day', key: s }
  const at = parseAtDate(s)
  return at ? { kind: 'moment', at } : null
}

/** An `ends:` value as it is saved: a day stays as it is, a moment is written like `at:`. Null when it is neither. */
export function normalizeEnds(raw: string): string | null {
  const s = raw.trim()
  if (parseLocalDate(s)) return s
  return normalizeAt(s)
}

/** Whether a run due at `t` is still inside `ends:`. A moment is exclusive: the minute it names does not run. */
export function endsAllows(ends: string | null | undefined, t: Date): boolean {
  const e = parseEnds(ends)
  if (!e) return true
  return e.kind === 'day' ? localDateKey(t) <= e.key : t.getTime() < e.at.getTime()
}

/** Whether `ends:` is behind `now`, so nothing more will start. */
export function endsPassed(ends: string | null | undefined, now: Date): boolean {
  const e = parseEnds(ends)
  if (!e) return false
  return e.kind === 'day' ? localDateKey(now) > e.key : now.getTime() >= e.at.getTime()
}

/** The first instant that is no longer inside `ends:` (the next midnight for a day), or null. */
export function endsLimit(ends: string | null | undefined): Date | null {
  const e = parseEnds(ends)
  if (!e) return null
  if (e.kind === 'moment') return e.at
  const p = parseLocalDate(e.key)!
  return new Date(p.year, p.month - 1, p.day + 1, 0, 0, 0, 0)
}

/** Why a new `ends:` cannot be used from `now`: already behind us. Null for a day that is today or later. */
export function endsPastProblem(ends: string | null | undefined, now: Date): string | null {
  if (!ends?.trim()) return null
  return endsPassed(ends, now) ? 'The end is in the past.' : null
}

/** Why `starts:` / `ends:` / `count:` cannot be saved, or null. Both `ends` and `count` together is allowed. */
export function boundsProblem(o: { starts?: string | null; ends?: string | null; count?: number | null }): string | null {
  let startKey: string | null = null
  if (o.starts !== undefined && o.starts !== null && o.starts.trim() !== '') {
    if (!parseLocalDate(o.starts)) return 'Start date must be a valid date (YYYY-MM-DD).'
    startKey = o.starts.trim()
  }
  if (o.ends !== undefined && o.ends !== null && o.ends.trim() !== '') {
    const e = parseEnds(o.ends)
    if (!e) return 'End date must be a valid date (YYYY-MM-DD), or a date and time such as 2026-12-11 07:00.'
    if (startKey) {
      if (e.kind === 'day' && e.key < startKey) return 'End date cannot be before start date.'
      if (e.kind === 'moment' && e.at.getTime() <= parseLocalDate(startKey)!.date.getTime()) return 'The end must be after the start.'
    }
  }
  if (o.count !== undefined && o.count !== null) {
    if (!Number.isInteger(o.count) || o.count < 1) return 'Run count must be at least 1.'
  }
  return null
}

function shortDateWords(ymd: string): string {
  const p = parseLocalDate(ymd)
  return p ? `${MONTH_SHORT[p.month - 1]} ${p.day}` : ymd
}

/** "Dec 11, 7:00 AM" for a moment, "Dec 11" for a day; an unreadable value comes back as it is. */
export function endsWords(ends: string): string {
  const e = parseEnds(ends)
  if (!e) return ends
  if (e.kind === 'day') return shortDateWords(e.key)
  const h = e.at.getHours()
  return `${MONTH_SHORT[e.at.getMonth()]} ${e.at.getDate()}, ${h % 12 === 0 ? 12 : h % 12}:${pad(e.at.getMinutes())} ${h < 12 ? 'AM' : 'PM'}`
}

/** ", from Dec 10 until Jan 31, 5 times" (or any subset). */
export function boundsWords(o: { starts?: string | null; ends?: string | null; count?: number | null }): string {
  const parts: string[] = []
  if (o.starts && o.ends) parts.push(`from ${shortDateWords(o.starts)} until ${endsWords(o.ends)}`)
  else if (o.starts) parts.push(`from ${shortDateWords(o.starts)}`)
  else if (o.ends) parts.push(`until ${endsWords(o.ends)}`)
  if (o.count !== undefined && o.count !== null) parts.push(o.count === 1 ? '1 time' : `${o.count} times`)
  return parts.length ? `, ${parts.join(', ')}` : ''
}

/** Whether a repeating schedule has ended (end passed or run count reached). */
export function isScheduleEnded(o: { ends?: string | null; count?: number | null; runs?: number | null }, now: Date): boolean {
  if (endsPassed(o.ends, now)) return true
  if (o.count !== null && o.count !== undefined && (o.runs ?? 0) >= o.count) return true
  return false
}

/** Next `count` cron fire times respecting `starts`, `ends` (a day is inclusive, a moment is not), and `limit`/`runs`. */
export function boundedNextRuns(
  cron: string,
  now: Date,
  count: number,
  o: { starts?: string | null; ends?: string | null; limit?: number | null; runs?: number | null } = {},
): Date[] {
  if (count <= 0 || isScheduleEnded({ ends: o.ends, count: o.limit, runs: o.runs }, now)) return []
  const remaining = o.limit !== null && o.limit !== undefined ? Math.max(0, o.limit - (o.runs ?? 0)) : count
  const want = Math.min(count, remaining)
  if (want <= 0) return []
  let from = now
  if (o.starts) {
    const sd = parseLocalDate(o.starts)
    if (sd && sd.date.getTime() > now.getTime()) from = new Date(sd.date.getTime() - 60_000)
  }
  const raw = nextRuns(cron, from, want)
  return o.ends ? raw.filter(d => endsAllows(o.ends, d)) : raw
}

export interface TriggerSummary {
  cron: string | null
  at: string | null
  /** A calendar repeat rule (`repeat:`), when that is the trigger. */
  repeat?: string | null
  /** Local clock the run's window closes (`until:`). */
  until?: string | null
  ran: string | null
  missed: string | null
  starts?: string | null
  ends?: string | null
  count?: number | null
  runs?: number | null
  ended?: boolean
  invalid: string | null
  human: string
  next: string[]
}

/** Append ", until 5:00 PM" when `until:` is a clock. An unreadable clock is the invalid reason. */
function withUntil(human: string, until: string | null | undefined, invalid: string | null): { human: string; until?: string; invalid: string | null } {
  if (!until?.trim()) return { human, invalid }
  const bad = untilProblem(until)
  if (bad) return { human, invalid: invalid ?? bad }
  return { human: `${human}, until ${untilClockWords(until)}`, until: normalizeUntil(until)!, invalid }
}

/** Summarize a schedule's trigger: `cron:`, `at:`, or `repeat:`, plus bounds and `until:`. */
export function describeTrigger(i: {
  cron: string | null
  at: string | null
  repeat?: string | null
  until?: string | null
  ran: string | null
  missed: string | null
  starts?: string | null
  ends?: string | null
  count?: number | null
  runs?: number | null
  paused: boolean
  now: Date
  nextCount: number
}): TriggerSummary {
  const repeat = i.repeat?.trim() || null
  const until = i.until?.trim() || null
  if ((i.cron && i.at) || (repeat && (i.cron || i.at))) {
    const both = i.cron && i.at && !repeat
    return {
      cron: i.cron,
      at: i.at,
      ...(repeat ? { repeat } : {}),
      ran: i.ran,
      missed: i.missed,
      invalid: both
        ? 'Has both cron: and at: — a schedule can only have one.'
        : 'Has more than one of cron:, at:, and repeat: — a schedule can only have one.',
      human: both ? 'invalid (both cron and at)' : 'invalid (more than one time)',
      next: [],
    }
  }
  if (i.at) {
    const d = parseAtDate(i.at)
    if (!d) {
      return {
        cron: null,
        at: i.at,
        ran: i.ran,
        missed: i.missed,
        invalid: `Invalid at: date-time (${i.at}).`,
        human: `invalid (${i.at})`,
        next: [],
      }
    }
    const shown = withUntil(onceWords(d), until, null)
    return {
      cron: null,
      at: i.at,
      ...(shown.until ? { until: shown.until } : {}),
      ran: i.ran,
      missed: i.missed,
      invalid: shown.invalid,
      human: shown.human,
      next: !shown.invalid && !i.paused && !i.ran && !i.missed && i.nextCount > 0 ? [d.toISOString()] : [],
    }
  }
  if (repeat) {
    const badRule = repeatProblem(repeat, { starts: i.starts })
    const badBounds = boundsProblem({ starts: i.starts, ends: i.ends, count: i.count })
    const starts = i.starts?.trim() || null
    const ends = i.ends?.trim() || null
    const count = i.count ?? null
    const runs = i.runs ?? null
    const invalid = badRule ?? badBounds
    const ended = !invalid && isScheduleEnded({ ends, count, runs }, i.now)
    const rule = parseRepeat(repeat)
    const suffix = invalid ? '' : boundsWords({ starts, ends, count })
    const shown = withUntil(rule ? `${repeatWords(rule)}${suffix}` : repeat, until, invalid)
    return {
      cron: null,
      at: null,
      repeat: normalizeRepeat(repeat) ?? repeat,
      ...(shown.until ? { until: shown.until } : {}),
      ran: null,
      missed: null,
      ...(starts ? { starts } : {}),
      ...(ends ? { ends } : {}),
      ...(count !== null ? { count } : {}),
      ...(runs !== null ? { runs } : {}),
      ...(ended ? { ended: true } : {}),
      invalid: shown.invalid,
      human: shown.human,
      next: !shown.invalid && !ended && !i.paused && i.nextCount > 0
        ? boundedRepeatNextRuns(repeat, i.now, i.nextCount, { starts, ends, limit: count, runs }).map(d => d.toISOString())
        : [],
    }
  }
  if (i.cron) {
    const badBounds = boundsProblem({ starts: i.starts, ends: i.ends, count: i.count })
    const starts = i.starts?.trim() || null
    const ends = i.ends?.trim() || null
    const count = i.count ?? null
    const runs = i.runs ?? null
    const ended = !badBounds && isScheduleEnded({ ends, count, runs }, i.now)
    const suffix = badBounds ? '' : boundsWords({ starts, ends, count })
    const shown = withUntil(`${describeCron(i.cron)}${suffix}`, until, badBounds)
    return {
      cron: i.cron,
      at: null,
      ...(shown.until ? { until: shown.until } : {}),
      ran: null,
      missed: null,
      ...(starts ? { starts } : {}),
      ...(ends ? { ends } : {}),
      ...(count !== null ? { count } : {}),
      ...(runs !== null ? { runs } : {}),
      ...(ended ? { ended: true } : {}),
      invalid: shown.invalid,
      human: shown.human,
      next: !shown.invalid && !ended && !i.paused && i.nextCount > 0
        ? boundedNextRuns(i.cron, i.now, i.nextCount, { starts, ends, limit: count, runs }).map(d => d.toISOString())
        : [],
    }
  }
  const bare = withUntil('(no cron — manual only)', until, null)
  return {
    cron: null,
    at: null,
    ...(bare.until ? { until: bare.until } : {}),
    ran: null,
    missed: null,
    invalid: bare.invalid,
    human: bare.human,
    next: [],
  }
}
