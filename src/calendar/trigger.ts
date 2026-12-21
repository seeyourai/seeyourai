// A Trigger: the raw fields of a schedule, read once. Every rule about when it runs lives here: which of cron, at and
// repeat it is, what starts, ends, count and until do to it, and what is wrong with it. Pure: no node: imports, no
// files, so the dashboard's browser code uses it too.

import { localDateKey, parseLocalDate } from '../lib/core/dates.ts'
import { cronMatches, cronRecurs, describeCron, runsBetween } from './cron.ts'
import {
  atProblem, boundedNextRuns, boundsProblem, boundsWords, cronProblem, cronWords, endsLimit, endsPastProblem, isScheduleEnded, normalizeAt, normalizeEnds, onceWords,
  parseAtDate, parseCountValue, parseRunsValue,
} from './when.ts'
import {
  boundedRepeatNextRuns, normalizeRepeat, normalizeUntil, parseRepeat, repeatMatches, repeatProblem, repeatRunsBetween, repeatWords, singleStartClock, untilClockWords,
  untilProblem, windowEnd, windowOverlapProblem, windowStartNote,
} from './repeat.ts'

/** What a schedule file says about when. Everything is optional and may be raw: a count or runs may be text. */
export interface TriggerFields {
  cron?: string | null
  /** A one-time moment: `2026-12-10 08:00` or with a zone. */
  at?: string | null
  /** A calendar rule, a small RRULE: `FREQ=MONTHLY;BYDAY=2TU;BYHOUR=09;BYMINUTE=00`. */
  repeat?: string | null
  /** A local clock the run's window closes, `17:00`. */
  until?: string | null
  /** First day, `YYYY-MM-DD`. */
  starts?: string | null
  /** Last day (inclusive), or a moment (exclusive). */
  ends?: string | null
  count?: number | string | null
  runs?: number | string | null
}

/**
 * The parts of `problem`: `rule` (the cron, at or repeat itself), `bounds` (starts, ends, count), `ended` (an end already behind us),
 * `window` (until), and `fault`: the looser check of a file that comes due, which does not judge until, a past end, or a cron the
 * matcher still reads. With no part, `rule`, `bounds`, `ended` and `window` in that order.
 */
export type ProblemPart = 'rule' | 'bounds' | 'ended' | 'window' | 'fault'

export interface Trigger {
  /** `conflict`: more than one of cron, at and repeat. `none`: manual only. */
  readonly kind: 'cron' | 'at' | 'repeat' | 'none' | 'conflict'
  /** The one-time moment, when `at` reads. */
  readonly at: Date | null
  /** How many runs it may have (`count:`), or null. */
  readonly count: number | null
  /** How many it has had (`runs:`), or null when unsaid or unreadable. */
  readonly runs: number | null
  /** Why this cannot be saved, as a sentence, or null. A whole check, or one `part` of it (so a caller keeps its own order). */
  problem(now?: Date, part?: ProblemPart): string | null
  /** In words: "Every weekday at 07:30, until 5:00 PM". `say` is how a confirmation says a cron; `list` is how a list does. */
  words(how?: 'list' | 'say'): string
  /** The next `n` runs after `now`, with starts, ends and how many are left applied. A one-time `at` is its moment, even a just-passed one. */
  next(now: Date, n: number, days?: number): Date[]
  /** The runs in [from, to), at most `cap`, with starts and ends applied. */
  between(from: Date, to: Date, cap?: number): Date[]
  /** Does this minute match the pattern? Only the pattern: use `active` for the bounds. */
  dueAt(minute: Date): boolean
  /** Is it running at all at `now`: valid, started, and not ended. The clock now decides, not the slot: a late run does not start after the end. */
  active(now: Date): boolean
  /** Its end passed, or its count is used up. Never for a one-time `at`, which has neither. */
  ended(now: Date): boolean
  /** The first instant `ends` no longer lets it run (midnight after an end day), or null. */
  stops(): Date | null
  /** When the window that starts at `start` closes, or null (no `until`, or one that is not a window). */
  window(start: Date): Date | null
  /** The sentence a start prompt gets about its window, or undefined. A one-time `at` is its own start; otherwise `due` is. */
  windowNote(due: Date): string | undefined
  /** The fields as a file keeps them: trimmed and in their one written form. */
  saved(): { cron?: string; at?: string; repeat?: string; until?: string; starts?: string; ends?: string; count?: number }
  /** Does it come again and again? A cron that is not one date of a year, or a repeat rule. */
  recurs(): boolean
}

const text = (v: string | null | undefined): string | null => v?.trim() || null
const MIN = 60_000

const CLOCK_SAME = 'That end time is the same as the start. A window is under 24 hours.'

export function triggerOf(f: TriggerFields = {}): Trigger {
  const cron = text(f.cron)
  const at = text(f.at)
  const repeat = text(f.repeat)
  const until = text(f.until)
  const starts = text(f.starts)
  const ends = text(f.ends)
  const countGiven = f.count !== null && f.count !== undefined
  const count = countGiven ? parseCountValue(f.count) : null
  const countBad = countGiven && count === null
  const runs = parseRunsValue(f.runs)
  const conflict = (cron && at) || (repeat && (cron || at))
  const kind: Trigger['kind'] = conflict ? 'conflict' : repeat ? 'repeat' : cron ? 'cron' : at ? 'at' : 'none'
  const atDate = at ? parseAtDate(at) : null
  const bounds = { starts, ends, count: countBad ? Number.NaN : count }
  const rule = repeat ? parseRepeat(repeat) : null
  const hasRule = kind === 'cron' || kind === 'repeat'

  const conflictWords = () => (cron && at && !repeat ? 'Has both cron: and at: — a schedule can only have one.' : 'Has more than one of cron:, at:, and repeat: — a schedule can only have one.')

  function fault(): string | null {
    switch (kind) {
      case 'conflict': return conflictWords()
      case 'at': return atDate ? null : `Invalid at: date-time (${at}).`
      case 'repeat': return repeatProblem(repeat!, { starts }) ?? boundsProblem(bounds)
      case 'cron': return boundsProblem(bounds)
      default: return null
    }
  }

  function windowProblem(): string | null {
    if (!until) return null
    const bad = untilProblem(until)
    if (bad) return bad
    const overlap = windowOverlapProblem({ cron, repeat }, until)
    if (overlap) return overlap
    const clock = singleStartClock({ cron, at, repeat })
    if (!clock) return null
    return windowEnd(new Date(2026, 0, 1, clock.hour, clock.minute, 0, 0), until) ? null : CLOCK_SAME
  }

  function problem(now: Date = new Date(), part?: ProblemPart): string | null {
    const ruleProblem = () => {
      switch (kind) {
        case 'conflict': return conflictWords()
        case 'at': return atProblem(at!, now)
        case 'repeat': return repeatProblem(repeat!, { starts })
        case 'cron': return cronProblem(cron!, now)
        default:
          // A field that was given but is blank is a problem in its own words.
          if (f.at !== undefined && f.at !== null) return atProblem('', now)
          if (f.repeat !== undefined && f.repeat !== null) return repeatProblem('')
          if (f.cron !== undefined && f.cron !== null) return cronProblem('', now)
          return null
      }
    }
    const boundsCheck = () => (kind === 'at' || kind === 'conflict' ? null : boundsProblem(bounds))
    const endedCheck = () => (kind === 'at' || kind === 'conflict' ? null : endsPastProblem(ends, now))
    if (part === 'fault') return fault()
    if (part === 'rule') return ruleProblem()
    if (part === 'bounds') return boundsCheck()
    if (part === 'ended') return endedCheck()
    if (part === 'window') return windowProblem()
    return ruleProblem() ?? boundsCheck() ?? endedCheck() ?? windowProblem()
  }

  function ended(now: Date): boolean {
    return kind !== 'at' && isScheduleEnded({ ends, count, runs }, now)
  }

  function phrase(how: 'list' | 'say', withBounds: boolean): string {
    const suffix = withBounds ? boundsWords({ starts, ends, count: countGiven ? (countBad ? Number.NaN : count) : null }) : ''
    const untilWords = until && untilProblem(until) === null ? `, until ${untilClockWords(until)}` : ''
    switch (kind) {
      case 'conflict': return cron && at && !repeat ? 'invalid (both cron and at)' : 'invalid (more than one time)'
      case 'cron': return `${how === 'say' ? cronWords(cron!) : describeCron(cron!)}${suffix}${untilWords}`
      case 'repeat': return `${rule ? repeatWords(rule) : repeat}${rule ? suffix : ''}${untilWords}`
      case 'at': return atDate ? `${onceWords(atDate)}${untilWords}` : `invalid (${at})`
      default: return `(no cron — manual only)${untilWords}`
    }
  }

  function between(from: Date, to: Date, cap = 500): Date[] {
    if (kind === 'repeat') return repeatRunsBetween(repeat!, from, to, { starts, ends }, cap)
    if (kind === 'at') return atDate && atDate.getTime() >= from.getTime() && atDate.getTime() < to.getTime() && cap > 0 ? [atDate] : []
    if (kind !== 'cron') return []
    // starts and ends cut the span first, so the cap counts only runs that stay.
    const first = starts ? parseLocalDate(starts)?.date : undefined
    const last = endsLimit(ends)
    const lo = first && first.getTime() > from.getTime() ? first : from
    const hi = last && last.getTime() < to.getTime() ? last : to
    return runsBetween(cron!, lo, hi, cap)
  }

  return {
    kind,
    at: atDate,
    count,
    runs,
    problem,
    words: (how = 'list') => phrase(how, true),
    next(now, n, days) {
      if (kind === 'at') return atDate && n > 0 ? [atDate] : []
      const o = { starts, ends, limit: count, runs, ...(days === undefined ? {} : { days }) }
      if (kind === 'repeat') return boundedRepeatNextRuns(repeat!, now, n, o)
      if (kind === 'cron') return boundedNextRuns(cron!, now, n, o)
      return []
    },
    between,
    dueAt(minute) {
      if (kind === 'cron') return cronMatches(cron!, minute)
      if (kind === 'repeat') return !!rule && repeatMatches(rule, minute, starts)
      if (kind === 'at') return !!atDate && Math.floor(atDate.getTime() / MIN) === Math.floor(minute.getTime() / MIN)
      return false
    },
    active(now) {
      if (kind === 'at') return fault() === null
      if (!hasRule || fault() !== null) return false
      return !(starts && localDateKey(now) < starts) && !ended(now)
    },
    ended,
    stops: () => endsLimit(ends),
    window: start => (until ? windowEnd(start, until) : null),
    windowNote(due) {
      const end = until ? windowEnd(atDate ?? due, until) : null
      return end ? windowStartNote(end) : undefined
    },
    saved() {
      return {
        ...(cron ? { cron } : {}),
        ...(at ? { at: normalizeAt(at) ?? at } : {}),
        ...(repeat ? { repeat: normalizeRepeat(repeat) ?? repeat } : {}),
        ...(until ? { until: normalizeUntil(until) ?? until } : {}),
        ...(starts ? { starts } : {}),
        ...(ends ? { ends: normalizeEnds(ends) ?? ends } : {}),
        ...(count !== null ? { count } : {}),
      }
    },
    recurs() {
      if (kind === 'cron') return cronRecurs(cron!)
      if (kind === 'repeat') return rule !== null
      return false
    },
  }
}

// --- the summary a list or a detail page shows -------------------------------------------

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

/** Summarize a schedule's trigger: `cron:`, `at:`, or `repeat:`, plus bounds and `until:`. */
export function describeTrigger(i: TriggerFields & {
  ran: string | null
  missed: string | null
  paused: boolean
  now: Date
  nextCount: number
}): TriggerSummary {
  const t = triggerOf(i)
  const cron = i.cron ?? null
  const at = i.at ?? null
  const repeat = i.repeat?.trim() || null
  const until = i.until?.trim() || null
  if (t.kind === 'conflict') {
    return {
      cron,
      at,
      ...(repeat ? { repeat } : {}),
      ran: i.ran,
      missed: i.missed,
      invalid: t.problem(i.now, 'fault'),
      human: t.words(),
      next: [],
    }
  }
  // An unreadable until is the reason when nothing else is wrong; it never changes the words.
  const untilBad = until ? untilProblem(until) : null
  const untilSaved = until && !untilBad ? normalizeUntil(until)! : undefined
  if (t.kind === 'at') {
    if (!t.at) return { cron: null, at, ran: i.ran, missed: i.missed, invalid: t.problem(i.now, 'fault'), human: t.words(), next: [] }
    return {
      cron: null,
      at,
      ...(untilSaved ? { until: untilSaved } : {}),
      ran: i.ran,
      missed: i.missed,
      invalid: untilBad,
      human: t.words(),
      next: !untilBad && !i.paused && !i.ran && !i.missed && i.nextCount > 0 ? t.next(i.now, 1).map(d => d.toISOString()) : [],
    }
  }
  if (t.kind === 'repeat' || t.kind === 'cron') {
    const bad = t.problem(i.now, 'fault')
    const starts = i.starts?.trim() || null
    const ends = i.ends?.trim() || null
    const count = i.count === null || i.count === undefined ? null : (t.count ?? Number.NaN)
    const runs = i.runs === null || i.runs === undefined ? null : parseRunsValue(i.runs)
    const ended = !bad && t.ended(i.now)
    const invalid = bad ?? untilBad
    const human = bad ? plainWords(i) : t.words()
    return {
      cron: t.kind === 'cron' ? cron : null,
      at: null,
      ...(t.kind === 'repeat' ? { repeat: normalizeRepeat(repeat!) ?? repeat } : {}),
      ...(untilSaved ? { until: untilSaved } : {}),
      ran: null,
      missed: null,
      ...(starts ? { starts } : {}),
      ...(ends ? { ends } : {}),
      ...(count !== null ? { count } : {}),
      ...(runs !== null ? { runs } : {}),
      ...(ended ? { ended: true } : {}),
      invalid,
      human,
      next: !invalid && !ended && !i.paused && i.nextCount > 0 ? t.next(i.now, i.nextCount).map(d => d.toISOString()) : [],
    }
  }
  return {
    cron: null,
    at: null,
    ...(untilSaved ? { until: untilSaved } : {}),
    ran: null,
    missed: null,
    invalid: untilBad,
    human: t.words(),
    next: [],
  }
}

/** The words when the bounds cannot be trusted: the rule and the clock, but not the bounds. */
function plainWords(i: TriggerFields): string {
  return triggerOf({ cron: i.cron, at: i.at, repeat: i.repeat, until: i.until }).words()
}
