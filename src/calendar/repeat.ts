// Calendar rules a cron line cannot say, and the clock window a run stays open.
//
// `repeat:` is a small RRULE subset (RFC 5545): FREQ WEEKLY or MONTHLY, an optional
// INTERVAL, BYDAY, and one BYHOUR plus BYMINUTE. Time lives in the rule. An every-N
// rule is anchored on `starts:` so the weeks do not drift. Week numbers use the UTC
// day count of the local date, so a daylight-saving change does not move the week.
//
// `until:` is a local clock ("17:00"). The window ends at that clock, or the next day
// when the clock is earlier than the start. A window is at least one minute and under
// 24 hours. `--duration` on the command line is turned into `until:` when the file is
// written; the file keeps one key.

import { runsBetween } from './cron.ts'
import { endsAllows, endsPassed, parseAtDate } from './when.ts'
import { DAY_NAMES, localDateKey, parseLocalDate } from '../lib/core/dates.ts'

const DOW_CODE = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'] as const
const CODE_INDEX: Record<string, number> = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 }
const ORDINALS = ['', 'first', 'second', 'third', 'fourth', 'fifth']

const pad = (n: number) => String(n).padStart(2, '0')
const clock24 = (h: number, m: number) => `${pad(h)}:${pad(m)}`

export interface RepeatDay {
  /** 0 = Sunday … 6 = Saturday. */
  dow: number
  /** Monthly only: 1–4, or -1 for the last weekday of the month. */
  ord?: number
}

export interface RepeatRule {
  freq: 'WEEKLY' | 'MONTHLY'
  /** 1 when the rule omits INTERVAL. Weekly 1–52, monthly 1–12. */
  interval: number
  days: RepeatDay[]
  hour: number
  minute: number
}

/** "5:00 PM", in the computer's local time. Stable: not the locale's clock. */
export function clock12(d: Date): string {
  const h = d.getHours()
  const m = pad(d.getMinutes())
  const h12 = h % 12 === 0 ? 12 : h % 12
  return `${h12}:${m} ${h < 12 ? 'AM' : 'PM'}`
}

/** "5:00 PM" for an `until:` clock, or '' when it is not a clock. */
export function untilClockWords(until: string): string {
  const c = parseUntil(until)
  if (!c) return ''
  return clock12(new Date(2026, 0, 1, c.hour, c.minute, 0, 0))
}

const UNTIL_RE = /^(\d{1,2}):(\d{2})$/

/** A local `HH:MM` clock, or null. */
export function parseUntil(raw: string): { hour: number; minute: number } | null {
  const m = UNTIL_RE.exec(raw.trim())
  if (!m) return null
  const hour = Number(m[1])
  const minute = Number(m[2])
  if (hour > 23 || minute > 59) return null
  return { hour, minute }
}

/** `HH:MM`, or null when it is not a clock. */
export function normalizeUntil(raw: string): string | null {
  const c = parseUntil(raw)
  return c ? clock24(c.hour, c.minute) : null
}

/** Why `until:` cannot be saved, or null. The length check needs the start clock too. */
export function untilProblem(raw: string): string | null {
  if (!raw.trim()) return 'End time is empty.'
  return parseUntil(raw) ? null : 'End time must be a time of day, like 17:00.'
}

/** Minutes in `2h`, `90m`, or `2h30m`. Under 24 hours, at least one minute. Null when it is not. */
export function parseDurationMinutes(raw: string): number | null {
  const m = /^(?:(\d+)h)?(?:(\d+)m)?$/i.exec(raw.trim())
  if (!m || (m[1] === undefined && m[2] === undefined)) return null
  const hours = m[1] === undefined ? 0 : Number(m[1])
  const mins = m[2] === undefined ? 0 : Number(m[2])
  if (m[1] !== undefined && m[2] !== undefined && mins >= 60) return null
  const total = hours * 60 + mins
  if (total < 1 || total >= 24 * 60) return null
  return total
}

/** The `until:` clock a duration lands on, wrapping into the next day. */
export function untilFromDuration(hour: number, minute: number, durMin: number): string | null {
  if (durMin < 1 || durMin >= 24 * 60) return null
  if (hour > 23 || minute > 59 || hour < 0 || minute < 0) return null
  const wrapped = (hour * 60 + minute + durMin) % (24 * 60)
  return clock24(Math.floor(wrapped / 60), wrapped % 60)
}

/** The `until:` a `--duration` (`2h`, `90m`) lands on for a trigger with one start time, or the sentence that says why not. */
export function durationUntil(o: { cron?: string | null; at?: string | null; repeat?: string | null }, duration: string): { until: string } | { problem: string } {
  const mins = parseDurationMinutes(duration)
  if (mins === null) return { problem: 'Duration looks like 2h, 90m, or 2h30m, and must be under 24 hours.' }
  const clock = singleStartClock(o)
  if (!clock) return { problem: 'Duration needs one start time (a single hour and minute).' }
  const until = untilFromDuration(clock.hour, clock.minute, mins)
  return until ? { until } : { problem: 'That duration does not land on a time of day.' }
}

/**
 * The one hour and minute a trigger runs at, or null when it has several
 * (a list, a star, a step). Duration can only be applied to one clock.
 */
export function singleStartClock(o: { cron?: string | null; at?: string | null; repeat?: string | null }): { hour: number; minute: number } | null {
  if (o.repeat) {
    const rule = parseRepeat(o.repeat)
    return rule ? { hour: rule.hour, minute: rule.minute } : null
  }
  if (o.at) {
    const d = parseAtDate(o.at)
    return d ? { hour: d.getHours(), minute: d.getMinutes() } : null
  }
  if (o.cron) {
    const f = o.cron.trim().split(/\s+/)
    if (f.length !== 5) return null
    const [min, hour] = f as [string, string]
    if (!/^\d{1,2}$/.test(min) || !/^\d{1,2}$/.test(hour)) return null
    const h = Number(hour)
    const m = Number(min)
    if (h > 23 || m > 59) return null
    return { hour: h, minute: m }
  }
  return null
}

/**
 * When the window closes. The next day when `until` is at or before the start's
 * clock, which would be a full day: that is refused (null), and so is a clock
 * that is not real. A spring-forward gap (the missing hour) is refused too.
 */
export function windowEnd(start: Date, until: string): Date | null {
  const c = parseUntil(until)
  if (!c) return null
  let end = new Date(start.getFullYear(), start.getMonth(), start.getDate(), c.hour, c.minute, 0, 0)
  if (end.getHours() !== c.hour || end.getMinutes() !== c.minute) return null
  if (end.getTime() <= start.getTime()) {
    end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1, c.hour, c.minute, 0, 0)
    if (end.getHours() !== c.hour || end.getMinutes() !== c.minute) return null
  }
  const dur = end.getTime() - start.getTime()
  if (dur <= 0 || dur >= 24 * 60 * 60_000) return null
  return end
}

/** The sentence added to a start prompt. Leading space, so it follows "Execute them now." */
export function windowStartNote(end: Date): string {
  return ` The window ends at ${clock12(end)}.`
}

/** The wrap-up typed when the window closes. One line, the same shape as a start. */
export function windowEndPrompt(name: string, stamp: string): string {
  return `[scheduled-tick ${stamp}] The window for "${name}" has ended. Wrap up and note where you got to.`
}

/** Note for a start at `start` when the file has `until:`, or undefined. */
export function windowNote(until: string | null | undefined, start: Date): string | undefined {
  if (!until) return undefined
  const end = windowEnd(start, until)
  return end ? windowStartNote(end) : undefined
}

// --- RRULE subset ----------------------------------------------------------------------

function parseByday(raw: string, freq: 'WEEKLY' | 'MONTHLY'): RepeatDay[] | null {
  const bits = raw.split(',').map(s => s.trim()).filter(Boolean)
  if (!bits.length) return null
  const out: RepeatDay[] = []
  const seen = new Set<number>()
  for (const bit of bits) {
    const m = /^(-1|[1-4])?(SU|MO|TU|WE|TH|FR|SA)$/.exec(bit)
    if (!m) return null
    const ord = m[1] === undefined ? undefined : Number(m[1])
    const dow = CODE_INDEX[m[2]!]
    if (dow === undefined) return null
    if (freq === 'WEEKLY' && ord !== undefined) return null
    if (freq === 'MONTHLY' && ord === undefined) return null
    if (seen.has(dow)) return null
    seen.add(dow)
    out.push(ord === undefined ? { dow } : { dow, ord })
  }
  if (freq === 'MONTHLY' && out.length !== 1) return null
  return out
}

/** The rule, or null when it is outside the subset. */
export function parseRepeat(raw: string): RepeatRule | null {
  const s = raw.trim()
  if (!s || s.length > 200 || /[\r\n"'\\]/.test(s)) return null
  const map = new Map<string, string>()
  for (const part of s.split(';')) {
    const piece = part.trim()
    if (!piece) return null
    const eq = piece.indexOf('=')
    if (eq <= 0) return null
    const key = piece.slice(0, eq).trim().toUpperCase()
    const value = piece.slice(eq + 1).trim().toUpperCase()
    if (!value || map.has(key)) return null
    map.set(key, value)
  }
  for (const key of map.keys()) {
    if (key !== 'FREQ' && key !== 'INTERVAL' && key !== 'BYDAY' && key !== 'BYHOUR' && key !== 'BYMINUTE') return null
  }
  const freq = map.get('FREQ')
  if (freq !== 'WEEKLY' && freq !== 'MONTHLY') return null
  const interval = map.has('INTERVAL') ? Number(map.get('INTERVAL')) : 1
  const max = freq === 'WEEKLY' ? 52 : 12
  if (!Number.isInteger(interval) || interval < 1 || interval > max) return null
  const hourRaw = map.get('BYHOUR')
  const minuteRaw = map.get('BYMINUTE')
  if (!hourRaw || !minuteRaw || !/^\d{1,2}$/.test(hourRaw) || !/^\d{1,2}$/.test(minuteRaw)) return null
  const hour = Number(hourRaw)
  const minute = Number(minuteRaw)
  if (hour > 23 || minute > 59) return null
  const days = parseByday(map.get('BYDAY') ?? '', freq)
  if (!days) return null
  return { freq, interval, days, hour, minute }
}

/** The canonical rule (`INTERVAL` omitted when it is 1, clocks zero-padded), or null. */
export function normalizeRepeat(raw: string): string | null {
  const rule = parseRepeat(raw)
  if (!rule) return null
  const days = [...rule.days].sort((a, b) => a.dow - b.dow || (a.ord ?? 0) - (b.ord ?? 0))
  const byday = days.map(d => `${d.ord ?? ''}${DOW_CODE[d.dow]}`).join(',')
  const parts = [`FREQ=${rule.freq}`]
  if (rule.interval !== 1) parts.push(`INTERVAL=${rule.interval}`)
  parts.push(`BYDAY=${byday}`, `BYHOUR=${pad(rule.hour)}`, `BYMINUTE=${pad(rule.minute)}`)
  return parts.join(';')
}

/** Why a repeat rule cannot be saved, or null. Every N weeks or months needs `starts:`. */
export function repeatProblem(raw: string, o: { starts?: string | null } = {}): string | null {
  if (!raw.trim()) return 'A repeat rule is empty.'
  const rule = parseRepeat(raw)
  if (!rule) return 'That repeat rule is not one this calendar understands. Weekly or monthly, with a time: FREQ=MONTHLY;BYDAY=2TU;BYHOUR=09;BYMINUTE=00.'
  if (rule.interval > 1) {
    if (!o.starts?.trim()) return 'Every N weeks or months needs a start date.'
    if (!parseLocalDate(o.starts)) return 'Start date must be a valid date (YYYY-MM-DD).'
  }
  return null
}

/** 1–5: which time this weekday falls in its month. The fifth is only offered as "last". */
export function monthOrdinal(date: Date): number {
  return Math.floor((date.getDate() - 1) / 7) + 1
}

/** True when the same weekday a week later is a different month. */
export function isLastWeekday(date: Date): boolean {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + 7).getMonth() !== date.getMonth()
}

/** "second", "last". */
export function ordinalWord(ord: number): string {
  return ord === -1 ? 'last' : (ORDINALS[ord] ?? String(ord))
}

function dayList(days: number[]): string {
  const names = days.map(d => DAY_NAMES[d] ?? '')
  if (names.length <= 1) return names[0] ?? ''
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

/** "Monthly on the second Tuesday at 09:00". */
export function repeatWords(rule: RepeatRule): string {
  const at = clock24(rule.hour, rule.minute)
  if (rule.freq === 'WEEKLY') {
    const names = dayList([...rule.days].sort((a, b) => a.dow - b.dow).map(d => d.dow))
    const every = rule.interval === 1 ? `Every ${names}` : `Every ${rule.interval} weeks on ${names}`
    return `${every} at ${at}`
  }
  const day = rule.days[0]!
  const every = rule.interval === 1 ? 'Monthly' : `Every ${rule.interval} months`
  return `${every} on the ${ordinalWord(day.ord ?? 1)} ${DAY_NAMES[day.dow]} at ${at}`
}

/** Sunday-based week index of a local date. UTC day numbers, so DST does not shift it. */
function weekIndex(d: Date): number {
  const days = Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000)
  // 1970-01-01 was a Thursday. The Sunday of that week is four days earlier.
  return Math.floor((days + 4) / 7)
}

function monthsBetween(anchor: Date, d: Date): number {
  return (d.getFullYear() - anchor.getFullYear()) * 12 + (d.getMonth() - anchor.getMonth())
}

/** Whether this local minute is a run of the rule. Seconds are ignored. */
export function repeatMatches(rule: RepeatRule, date: Date, starts?: string | null): boolean {
  if (date.getHours() !== rule.hour || date.getMinutes() !== rule.minute) return false
  if (starts) {
    const key = localDateKey(date)
    if (key < starts) return false
  }
  if (rule.freq === 'WEEKLY') {
    if (!rule.days.some(d => d.dow === date.getDay())) return false
    if (rule.interval === 1) return true
    const anchor = starts ? parseLocalDate(starts) : null
    if (!anchor) return false
    const gap = weekIndex(date) - weekIndex(anchor.date)
    return gap >= 0 && gap % rule.interval === 0
  }
  const day = rule.days[0]!
  if (date.getDay() !== day.dow) return false
  if (day.ord === -1) {
    if (!isLastWeekday(date)) return false
  } else if (monthOrdinal(date) !== day.ord) return false
  if (rule.interval === 1) return true
  const anchor = starts ? parseLocalDate(starts) : null
  if (!anchor) return false
  const gap = monthsBetween(anchor.date, date)
  return gap >= 0 && gap % rule.interval === 0
}

/** Runs in [from, until), at most `cap`. One clock a day, so this walks days. */
export function repeatRunsBetween(
  raw: string,
  from: Date,
  until: Date,
  o: { starts?: string | null; ends?: string | null } = {},
  cap = 500,
): Date[] {
  const rule = parseRepeat(raw)
  if (!rule || cap <= 0 || from.getTime() >= until.getTime()) return []
  const out: Date[] = []
  const cursor = new Date(from.getFullYear(), from.getMonth(), from.getDate(), 0, 0, 0, 0)
  const limit = cap * Math.max(rule.interval, 1) * (rule.freq === 'MONTHLY' ? 31 : 7) + 14
  for (let i = 0; i < limit && out.length < cap && cursor.getTime() < until.getTime(); i++) {
    const t = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate(), rule.hour, rule.minute, 0, 0)
    // A spring-forward gap: 2:30 does not exist, and the Date rolled forward. Skip it.
    if (t.getHours() === rule.hour && t.getMinutes() === rule.minute && repeatMatches(rule, t, o.starts)) {
      if (t.getTime() >= from.getTime() && t.getTime() < until.getTime() && endsAllows(o.ends, t)) out.push(t)
    }
    cursor.setDate(cursor.getDate() + 1)
  }
  return out
}

/** The next `count` runs strictly after `from`. */
export function repeatNextRuns(
  raw: string,
  from: Date,
  count: number,
  o: { starts?: string | null; ends?: string | null } = {},
  horizonDays = 366,
): Date[] {
  if (count <= 0) return []
  const start = new Date(from.getTime())
  start.setSeconds(0, 0)
  start.setMinutes(start.getMinutes() + 1)
  return repeatRunsBetween(raw, start, new Date(from.getTime() + horizonDays * 86_400_000), o, count)
}

/** Next runs of a repeat rule, honoring starts, ends, and how many are left. */
export function boundedRepeatNextRuns(
  raw: string,
  now: Date,
  count: number,
  o: { starts?: string | null; ends?: string | null; limit?: number | null; runs?: number | null; days?: number } = {},
): Date[] {
  if (count <= 0) return []
  if (endsPassed(o.ends, now)) return []
  if (o.limit !== null && o.limit !== undefined && (o.runs ?? 0) >= o.limit) return []
  const remaining = o.limit !== null && o.limit !== undefined ? Math.max(0, o.limit - (o.runs ?? 0)) : count
  const want = Math.min(count, remaining)
  if (want <= 0) return []
  let from = now
  if (o.starts) {
    const sd = parseLocalDate(o.starts)
    if (sd && sd.date.getTime() > now.getTime()) from = new Date(sd.date.getTime() - 60_000)
  }
  return repeatNextRuns(raw, from, want, { starts: o.starts, ends: o.ends }, o.days)
}

// --- closing a window ------------------------------------------------------------------

export interface WindowCloseInput {
  now: Date
  until: string
  cron?: string | null
  at?: string | null
  repeat?: string | null
  starts?: string | null
  ends?: string | null
  ran?: string | null
  /** `window_start:`, the last start that was delivered (cron and repeat; a one-time with a check). */
  lastStart?: string | null
  /** A one-time schedule with a `when:` check: `ran` says the check was launched, not that it passed. */
  gated?: boolean
  missed?: string | null
  windowEnded?: string | null
  /** How late a close may still be said. Default 12 hours, the same as a one-time run. */
  graceMs?: number
}

/**
 * The start whose window can be closed, and only one that was delivered.
 * A cron or repeat schedule records each delivered start as `window_start:`
 * (a start that never fired, for a pause, a down machine, a failed `when:`
 * check or a schedule made after the slot, leaves none, so it never closes).
 * A one-time schedule is the `ran` stamp, unless it has a `when:` check:
 * then only a passed check, stamped the same way, counts.
 */
function firedStarts(o: WindowCloseInput, graceMs: number): Date[] {
  const now = o.now
  const stamped = o.lastStart ? new Date(o.lastStart) : null
  const stampedOk = stamped && Number.isFinite(stamped.getTime()) && stamped.getTime() <= now.getTime() ? stamped : null
  if (o.at) {
    if (o.gated) return stampedOk ? [stampedOk] : []
    const start = parseAtDate(o.at)
    if (!start || start.getTime() > now.getTime()) return []
    if (o.missed && !o.ran) return []
    if (!o.ran && now.getTime() - start.getTime() > graceMs) return []
    return [start]
  }
  if (!o.cron && !o.repeat) return []
  return stampedOk ? [stampedOk] : []
}

/**
 * The latest window that should close now: `now` is in [end, end + grace), and
 * `window_ended` is not already this end or a later one. Null when nothing closes.
 * A schedule that has ended (its count used up, or its end date past) still closes
 * the window of a start that did fire.
 */
export function windowCloseDue(o: WindowCloseInput): { start: Date; end: Date } | null {
  if (!parseUntil(o.until)) return null
  const graceMs = o.graceMs ?? 12 * 60 * 60_000
  let best: { start: Date; end: Date } | null = null
  for (const start of firedStarts(o, graceMs)) {
    const end = windowEnd(start, o.until)
    if (!end) continue
    if (o.now.getTime() < end.getTime() || o.now.getTime() >= end.getTime() + graceMs) continue
    if (!best || end.getTime() > best.end.getTime()) best = { start, end }
  }
  if (!best) return null
  if (o.windowEnded) {
    const stamped = Date.parse(o.windowEnded)
    if (Number.isFinite(stamped) && stamped + 30_000 >= best.end.getTime()) return null
  }
  return best
}

/**
 * A window must end before the trigger starts again: with a cron that fires every five minutes and an end at 17:00, a
 * start would land inside a window that is still open, and "one wrap-up per window" has no meaning.
 * Looks at the next two weeks of starts. Null when it is fine.
 */
export function windowOverlapProblem(trigger: { cron?: string | null; repeat?: string | null }, until: string | null | undefined, from = new Date()): string | null {
  if (!until || (!trigger.cron && !trigger.repeat)) return null
  const horizon = new Date(from.getTime() + 14 * 86_400_000)
  const runs = trigger.repeat
    ? repeatRunsBetween(trigger.repeat, from, horizon, {}, 200)
    : trigger.cron
      ? runsBetween(trigger.cron, from, horizon, 400)
      : []
  for (let i = 1; i < runs.length; i++) {
    const end = windowEnd(runs[i - 1]!, until)
    if (end && runs[i]!.getTime() < end.getTime()) return 'That schedule starts again before its window ends. An end time needs a schedule that runs at most once per window.'
  }
  return null
}
