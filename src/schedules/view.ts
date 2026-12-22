// How the schedules of a home are shown: the terminal table (`seeyourai schedules`) and the
// day-by-day calendar the dashboard draws. Pure: schedules/list.ts gathers the data.

import { triggerOf } from '../calendar/index.ts'
import type { LastRun } from './runs.ts'
import { localDateKey, parseLocalDate } from '../lib/core/dates.ts'

export interface ScheduleInfo {
  /** schedule id = the file's basename without .md (what `schedule <bot> <name>` takes) */
  name: string
  cron: string | null
  /** Calendar repeat rule (`repeat:`), when that is the trigger instead of cron or at. */
  repeat?: string | null
  /** Local clock the run's window closes (`until:`), when it has one. */
  until?: string | null
  /** One-time schedule target (`at:` in frontmatter), if any. */
  at?: string | null
  /** ISO timestamp when a one-time schedule ran, if done. */
  ran?: string | null
  /** ISO timestamp when a one-time schedule was marked missed (past grace window). */
  missed?: string | null
  /** Optional repeating bounds (`starts:`, `ends:`, `count:`, `runs:`). */
  starts?: string | null
  ends?: string | null
  count?: number | null
  runs?: number | null
  /** True when `ends:` has passed or `runs >= count`. */
  ended?: boolean
  /** Validation error when the file has both `cron:` and `at:` or a malformed `at:`/bounds. */
  invalid?: string | null
  /** plain-English description of the cron or one-time schedule, or "(no cron — manual only)" */
  human: string
  /** ISO timestamps of the next fire times (empty if no/!cron or done/missed) */
  next: string[]
  /** the schedule's instruction body (frontmatter stripped) — what the run does */
  body: string
  /** The file says `enabled: false`: it does not run by itself until resumed. */
  paused?: boolean
  /** Of a bot whose schedules are followed (docs/SCHEDULES.md): its newest run. */
  lastRun?: LastRun
  /** The newest `when:` check, when this schedule has one. `payload` is relative to the seeyourai home. */
  check?: { words: string; payload?: string }
  /** Owner approval status when this schedule has an unapproved `when:` check. */
  checkStatus?: 'pending' | 'declined'
  /** Not a file in the agent's folder: a schedule that seeyourai itself runs. `note` says why it is on, off or skipped. */
  builtIn?: { note: string; enabled: boolean }
  /** It keeps the agent going and nobody plans around it: a heartbeat we wrote, or the nightly memory pass. */
  upkeep?: true
}

export interface BotSchedules {
  bot: string
  dir: string
  running: boolean
  schedules: ScheduleInfo[]
}

// Terminal rendering (default, non-JSON). Compact one-line-per-schedule table.
export function formatSchedulesText(data: BotSchedules[], now = new Date()): string {
  if (!data.length) return 'no agents found (pass --bots-dir DIR or declare agents with `seeyourai agent add`)'
  const lines: string[] = []
  for (const bot of data) {
    lines.push(`${bot.running ? '●' : '○'} ${bot.bot}   ${bot.dir}`)
    if (!bot.schedules.length) {
      lines.push('    (no schedules)')
    } else {
      for (const s of bot.schedules) {
        const whenCol = (s.cron ?? (s.repeat ? 'repeat' : s.at ? 'once' : '—')).padEnd(16)
        const status = s.invalid
          ? `invalid: ${s.invalid}`
          : s.ran
            ? 'done'
            : s.missed
              ? 'missed'
              : s.ended
                ? 'ended'
                : s.paused
                  ? 'paused'
                  : s.next[0]
                    ? `next ${relativeTime(new Date(s.next[0]), now)}`
                    : ''
        lines.push(`    ${s.name.padEnd(20)} ${whenCol} ${s.human}${status ? `  ·  ${status}` : ''}`)
        if (s.lastRun) lines.push(`        last run ${formatRun(s.lastRun)}`)
        if (s.check) lines.push(`        ${s.check.words}${s.check.payload ? `  ·  ${s.check.payload}` : ''}`)
        else if (s.checkStatus === 'pending') lines.push('        check waiting for your OK')
        else if (s.checkStatus === 'declined') lines.push('        check declined')
      }
    }
    lines.push('')
  }
  return lines.join('\n').replace(/\n+$/, '\n')
}

function formatRun(r: LastRun): string {
  const at = new Date(r.at)
  const way = r.way === 'channel' ? 'by channel' : r.way === 'type' ? (r.why ? `typed: ${r.why}` : 'typed') : ''
  return [`${localKey(at)} ${fmtClock(at)}`, r.text, way, r.ackLine ? `"${r.ackLine}"` : ''].filter(Boolean).join('  ·  ')
}

// --- calendar view-model ----------------------------------------------------
// Turns the per-bot schedule data into a day-grouped agenda (Today / Tomorrow /
// date), the shape the web calendar renders. High-frequency routines (every N
// minutes, hourly) are pulled out as "recurring" so they don't flood the
// agenda with hundreds of entries; everything else lands on its day.

export interface CalendarEvent {
  iso: string
  /** When the window closes, if the run has one. Absent for a point in time. */
  endIso?: string
  /** The run started on an earlier day and this row is the rest of the window. */
  continued?: boolean
  bot: string
  schedule: string
  cron: string
  human: string
  body: string
  /** See ScheduleInfo.upkeep. */
  upkeep?: true
  /** This run did not go well. */
  problem?: ProblemOutcome
}

/** The outcomes of a run (history.ts) that an owner should see. */
export type ProblemOutcome = 'missed' | 'error' | 'no-reply' | 'check-error'

/** A run that did not go well. `at` is the minute it was due, or when it came in when that is not known. */
export interface RunProblem {
  bot: string
  schedule: string
  at: string
  outcome: ProblemOutcome
}

export interface CalendarRecurring {
  bot: string
  schedule: string
  cron: string
  human: string
  next: string | null
  // Summary of one representative firing day — the day of the next run, so a
  // seasonal routine (e.g. only during a trip) describes a day it actually
  // fires rather than an empty one. See summarizeDay().
  perDay: number // fires in that whole local day
  sampleDay: string // local YYYY-MM-DD the summary describes
  sampleIsToday: boolean
  firstAt: string | null // "9:15 AM" — first fire of that day
  lastAt: string | null // "11:45 PM" — last fire of that day
  intervalMin: number | null // uniform gap in minutes, or null if irregular
  times: string[] // every trigger time that day, "9:15 AM" formatted
  // Local day keys IN THE CALENDAR WINDOW on which this routine fires at all.
  // A frequent routine can still be day-restricted ("every 5 min on Mondays",
  // or only during a trip), so the UI must not assume "frequent" = "daily".
  daysActive: string[]
  /** See ScheduleInfo.upkeep. */
  upkeep?: true
  /** Its runs that did not go well, counted per local day. `last` and `outcome` are of the newest one. */
  failed?: { day: string; count: number; last: string; outcome: ProblemOutcome }[]
}

export interface CalendarDay {
  key: string // local YYYY-MM-DD
  label: string // "Today" | "Tomorrow" | "Wed"
  weekday: string // "WED"
  day: number // 15
  month: string // "Jul"
  events: CalendarEvent[]
}

export interface Calendar {
  days: CalendarDay[]
  recurring: CalendarRecurring[]
  /** Newest runs that are not done (docs/SCHEDULES.md), of the last week. */
  unfinished: { bot: string; schedule: string; at: string; text: string }[]
}

const WEEKDAYS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const localKey = localDateKey

/**
 * The days of a view a run overlaps. A point occupies its own minute. A window
 * that runs past midnight is `continued` on every later day. One place decides
 * this, for the list and for the week.
 */
export function eventDays(iso: string, endIso: string | undefined, viewFrom: Date, days: number): { key: string; continued: boolean }[] {
  const start = new Date(iso)
  if (!Number.isFinite(start.getTime())) return []
  const endMs = endIso ? new Date(endIso).getTime() : start.getTime() + 1
  if (!Number.isFinite(endMs) || endMs <= start.getTime()) return []
  const viewStart = new Date(viewFrom)
  viewStart.setHours(0, 0, 0, 0)
  const viewEnd = new Date(viewStart)
  viewEnd.setDate(viewStart.getDate() + days)
  const startKey = localKey(start)
  const out: { key: string; continued: boolean }[] = []
  const cursor = new Date(start)
  cursor.setHours(0, 0, 0, 0)
  while (cursor.getTime() < endMs && cursor.getTime() < viewEnd.getTime()) {
    if (cursor.getTime() >= viewStart.getTime()) {
      const key = localKey(cursor)
      out.push({ key, continued: key !== startKey })
    }
    cursor.setDate(cursor.getDate() + 1)
  }
  return out
}

// A routine is "recurring" (summarized, not enumerated) if it fires more than
// this many times in the first 24h — i.e. more often than hourly-ish.
const FREQUENT_PER_DAY = 7

// Cap on trigger times carried in the summary. A per-minute routine would
// otherwise ship 1440 strings per bot; past this the UI shows the interval
// and window instead of an exhaustive list.
const MAX_SUMMARY_TIMES = 60

const fmtClock = (d: Date) => {
  const h = d.getHours()
  const m = String(d.getMinutes()).padStart(2, '0')
  const ampm = h < 12 ? 'AM' : 'PM'
  const h12 = h % 12 === 0 ? 12 : h % 12
  return `${h12}:${m} ${ampm}`
}

// Describes ONE full local day of a frequent routine: how many times it fires,
// the spacing, and the actual trigger times. Uses the day of `anchor` (the next
// run) rather than "today", so a routine that is seasonal or windowed still
// reports a day it genuinely fires on.
function summarizeDay(cron: string, anchor: Date, today: Date) {
  const dayStart = new Date(anchor)
  dayStart.setHours(0, 0, 0, 0)
  const dayEnd = new Date(dayStart)
  dayEnd.setDate(dayStart.getDate() + 1)

  const fires = triggerOf({ cron }).between(dayStart, dayEnd, 2000)
  const times = fires.slice(0, MAX_SUMMARY_TIMES).map(fmtClock)

  // Uniform interval only if EVERY consecutive gap matches; a routine like
  // ":15 and :45 past the hour" is uniform (30m), but "9am + 5pm" is not.
  let intervalMin: number | null = null
  if (fires.length > 1) {
    const gap = Math.round((fires[1]!.getTime() - fires[0]!.getTime()) / 60_000)
    const uniform = fires.every((t, i) =>
      i === 0 || Math.round((t.getTime() - fires[i - 1]!.getTime()) / 60_000) === gap)
    if (uniform) intervalMin = gap
  }

  return {
    perDay: fires.length,
    sampleDay: localKey(dayStart),
    sampleIsToday: localKey(dayStart) === localKey(today),
    firstAt: fires.length ? fmtClock(fires[0]!) : null,
    lastAt: fires.length ? fmtClock(fires[fires.length - 1]!) : null,
    intervalMin,
    times,
  }
}

// Which days of the agenda window this routine actually fires on. One cheap
// probe per day (cap 1) — cheaper than enumerating a per-minute cron's runs.
function activeDays(cron: string, from: Date, days: number): string[] {
  const start = new Date(from)
  start.setHours(0, 0, 0, 0)
  const out: string[] = []
  for (let i = 0; i < days; i++) {
    const dayStart = new Date(start)
    dayStart.setDate(start.getDate() + i)
    const dayEnd = new Date(dayStart)
    dayEnd.setDate(dayStart.getDate() + 1)
    if (triggerOf({ cron }).between(dayStart, dayEnd, 1).length) out.push(localKey(dayStart))
  }
  return out
}

function placeRun(byDay: Map<string, CalendarEvent[]>, t: Date, s: ScheduleInfo, bot: string, cron: string, viewFrom: Date, viewDays: number): void {
  const end = triggerOf({ until: s.until }).window(t)
  const ev: CalendarEvent = {
    iso: t.toISOString(),
    ...(end ? { endIso: end.toISOString() } : {}),
    bot,
    schedule: s.name,
    cron,
    human: s.human,
    body: s.body,
    ...(s.upkeep ? { upkeep: true } : {}),
  }
  for (const day of eventDays(ev.iso, ev.endIso, viewFrom, viewDays)) {
    const row: CalendarEvent = day.continued ? { ...ev, continued: true } : ev
    const arr = byDay.get(day.key)
    if (arr) arr.push(row)
    else byDay.set(day.key, [row])
  }
}

/** A run whose header names no minute belongs to the slot it came in at most this long after. */
const LATE_MS = 15 * 60_000

/** Marks the runs that did not go well: on the run's own row, in an always-on schedule's count, or as a row of its own (run by hand, or its time was changed since). */
function markProblems(problems: readonly RunProblem[], bots: readonly BotSchedules[], byDay: Map<string, CalendarEvent[]>, recurring: readonly CalendarRecurring[], viewFrom: Date, viewDays: number): void {
  const id = (x: { bot: string; schedule: string }) => `${x.bot}\n${x.schedule}`
  const rows = Map.groupBy([...byDay.values()].flat(), id)
  const always = new Map(recurring.map(r => [id(r), r]))
  for (const p of problems) {
    const at = Date.parse(p.at)
    const mine = rows.get(id(p)) ?? []
    const slot = mine.map(e => Date.parse(e.iso)).filter(t => t <= at && at - t < LATE_MS).sort((a, b) => b - a)[0]
    if (slot !== undefined) {
      for (const e of mine) if (Date.parse(e.iso) === slot) e.problem = p.outcome
      continue
    }
    const day = eventDays(p.at, undefined, viewFrom, viewDays)[0]?.key
    if (!day) continue
    const r = always.get(id(p))
    if (r) {
      const had = (r.failed ??= []).find(f => f.day === day)
      if (!had) r.failed.push({ day, count: 1, last: p.at, outcome: p.outcome })
      else {
        had.count++
        if (p.at > had.last) Object.assign(had, { last: p.at, outcome: p.outcome })
      }
      continue
    }
    // Nothing ran then, and nothing is due then any more: the schedule was changed since.
    if (p.outcome === 'missed') continue
    const s = bots.find(b => b.bot === p.bot)?.schedules.find(x => x.name === p.schedule)
    if (!s) continue
    const row: CalendarEvent = { iso: p.at, bot: p.bot, schedule: p.schedule, cron: s.cron ?? '', human: s.human, body: s.body, ...(s.upkeep ? { upkeep: true } : {}), problem: p.outcome }
    byDay.set(day, [...(byDay.get(day) ?? []), row])
  }
}

export function buildCalendar(bots: BotSchedules[], from: Date, days = 7, now: Date = from, problems: readonly RunProblem[] = []): Calendar {
  const dayMs = 86_400_000
  const until = new Date(from.getTime() + days * dayMs)
  // A window that started yesterday can still cover today. Point runs before `from` do not land on a shown day.
  const lookback = new Date(from.getTime() - dayMs)

  const recurring: CalendarRecurring[] = []
  const byDay = new Map<string, CalendarEvent[]>()

  for (const bot of bots) {
    for (const s of bot.schedules) {
      if (s.paused || s.invalid || s.ended) continue
      if (s.at && !s.missed) {
        const t = triggerOf({ at: s.at }).at
        if (t) placeRun(byDay, t, s, bot.bot, 'once', from, days)
        continue
      }
      if (!s.cron && !s.repeat) continue
      const startBound = s.starts ? parseLocalDate(s.starts)?.date : undefined
      const winFrom = startBound && startBound.getTime() > from.getTime() ? startBound : from
      const endLimit = triggerOf({ ends: s.ends }).stops() ?? undefined
      const winUntil = endLimit && endLimit.getTime() < until.getTime() ? endLimit : until
      const scanFrom = startBound && startBound.getTime() > lookback.getTime() ? startBound : lookback
      if (winFrom.getTime() >= winUntil.getTime() && scanFrom.getTime() >= winFrom.getTime()) continue
      const remaining = s.count !== undefined && s.count !== null ? Math.max(0, s.count - (s.runs ?? 0)) : 200
      if (remaining <= 0) continue

      const closes = triggerOf({ until: s.until })
      if (s.repeat && triggerOf({ repeat: s.repeat }).recurs()) {
        const repeat = s.repeat
        const rule = triggerOf({ repeat, starts: s.starts, ends: s.ends })
        const future = winFrom.getTime() < winUntil.getTime() ? rule.between(winFrom, winUntil, Math.min(200, remaining)) : []
        const prior = s.until ? rule.between(scanFrom, winFrom, 50).filter(t => {
          const end = closes.window(t)
          return !!end && end.getTime() > from.getTime()
        }) : []
        for (const t of [...prior, ...future]) placeRun(byDay, t, s, bot.bot, repeat, from, days)
        continue
      }
      if (!s.cron) continue
      const cron = s.cron
      if (winFrom.getTime() >= winUntil.getTime()) continue

      const firstDayEnd = new Date(Math.min(winUntil.getTime(), winFrom.getTime() + dayMs))
      const every = triggerOf({ cron })
      const firstDayFires = every.between(winFrom, firstDayEnd, FREQUENT_PER_DAY + 1)
      if (firstDayFires.length > FREQUENT_PER_DAY && remaining > FREQUENT_PER_DAY) {
        const nx = every.next(new Date(winFrom.getTime() - 60_000), 1)[0]
        recurring.push({
          bot: bot.bot,
          schedule: s.name,
          cron,
          human: s.human,
          next: nx && nx.getTime() < winUntil.getTime() ? nx.toISOString() : null,
          ...summarizeDay(cron, nx ?? winFrom, from),
          daysActive: activeDays(cron, winFrom, Math.max(1, Math.ceil((winUntil.getTime() - winFrom.getTime()) / dayMs))),
          ...(s.upkeep ? { upkeep: true as const } : {}),
        })
        continue
      }
      const future = every.between(winFrom, winUntil, Math.min(200, remaining))
      const prior = s.until ? every.between(scanFrom, winFrom, 50).filter(t => {
        const end = closes.window(t)
        return !!end && end.getTime() > from.getTime()
      }) : []
      for (const t of [...prior, ...future]) placeRun(byDay, t, s, bot.bot, cron, from, days)
    }
  }

  markProblems(problems, bots, byDay, recurring, from, days)

  const start = new Date(from)
  start.setHours(0, 0, 0, 0)
  const todayKey = localKey(now)
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
  const tomorrowKey = localKey(tomorrow)
  const daysOut: CalendarDay[] = []
  for (let i = 0; i < days; i++) {
    const d = new Date(start)
    d.setDate(start.getDate() + i)
    const key = localKey(d)
    const events = (byDay.get(key) ?? []).sort((a, b) => a.iso.localeCompare(b.iso) || a.schedule.localeCompare(b.schedule))
    daysOut.push({
      key,
      label: key === todayKey ? 'Today' : key === tomorrowKey ? 'Tomorrow' : WEEKDAYS[d.getDay()]![0]! + WEEKDAYS[d.getDay()]!.slice(1).toLowerCase(),
      weekday: WEEKDAYS[d.getDay()]!,
      day: d.getDate(),
      month: MONTHS[d.getMonth()]!,
      events,
    })
  }

  recurring.sort((a, b) => a.bot.localeCompare(b.bot) || a.schedule.localeCompare(b.schedule))
  const unfinished = bots
    .flatMap(b => b.schedules.flatMap(s => (s.lastRun && !/^(processed|typed)$/.test(s.lastRun.state) ? [{ bot: b.bot, schedule: s.name, at: s.lastRun.at, text: s.lastRun.text }] : [])))
    .filter(r => from.getTime() - Date.parse(r.at) < 7 * dayMs)
    .sort((a, b) => b.at.localeCompare(a.at))
  return { days: daysOut, recurring, unfinished }
}

// "in 3h 20m" / "in 2d 4h" / "now". Small, dependency-free.
function relativeTime(target: Date, from = new Date()): string {
  let secs = Math.round((target.getTime() - from.getTime()) / 1000)
  if (secs <= 0) return 'now'
  const d = Math.floor(secs / 86400)
  secs -= d * 86400
  const h = Math.floor(secs / 3600)
  secs -= h * 3600
  const m = Math.floor(secs / 60)
  if (d > 0) return `in ${d}d ${h}h`
  if (h > 0) return `in ${h}h ${m}m`
  return `in ${m}m`
}
