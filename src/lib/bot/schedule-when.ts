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
