// When a schedule runs, as the simple choices the New schedule form offers, and as the cron line the
// file keeps. Pure: the form and the routes both use it, and `cronToWhen(whenToCron(w))` gives `w`
// back. A cron that is none of the simple choices has no `When` (the form shows it as Advanced).

import { describeCron, nextRuns } from './cron.ts'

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

/** The "every N minutes" choices: the ones that divide the hour, so the gaps are even. */
export const MINUTE_STEPS = [1, 2, 3, 4, 5, 6, 10, 12, 15, 20, 30] as const

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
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
  }
}

const NUM = /^\d{1,2}$/

/** The simple choice a cron line is, or null when it is anything else. */
export function cronToWhen(cron: string): When | null {
  const f = cron.trim().split(/\s+/)
  if (f.length !== 5) return null
  const [min, hour, dom, mon, dow] = f as [string, string, string, string, string]
  if (dom !== '*' || mon !== '*') return null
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

export interface TriggerSummary {
  cron: string | null
  at: string | null
  ran: string | null
  missed: string | null
  invalid: string | null
  human: string
  next: string[]
}

/** Summarize a schedule's `cron:` / `at:` / `ran:` / `missed:` frontmatter for list and detail views. */
export function describeTrigger(i: {
  cron: string | null
  at: string | null
  ran: string | null
  missed: string | null
  paused: boolean
  now: Date
  nextCount: number
}): TriggerSummary {
  if (i.cron && i.at) {
    return {
      cron: i.cron,
      at: i.at,
      ran: i.ran,
      missed: i.missed,
      invalid: 'Has both cron: and at: — a schedule can only have one.',
      human: 'invalid (both cron and at)',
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
    return {
      cron: null,
      at: i.at,
      ran: i.ran,
      missed: i.missed,
      invalid: null,
      human: onceWords(d),
      next: !i.paused && !i.ran && !i.missed && i.nextCount > 0 ? [d.toISOString()] : [],
    }
  }
  if (i.cron) {
    return {
      cron: i.cron,
      at: null,
      ran: null,
      missed: null,
      invalid: null,
      human: describeCron(i.cron),
      next: !i.paused && i.nextCount > 0 ? nextRuns(i.cron, i.now, i.nextCount).map(d => d.toISOString()) : [],
    }
  }
  return {
    cron: null,
    at: null,
    ran: null,
    missed: null,
    invalid: null,
    human: '(no cron — manual only)',
    next: [],
  }
}
