// What the schedule form holds, and how it becomes the cron line (or one-time `at:`) and
// optional `starts:` / `ends:` / `count:` the daemon is sent. Pure: the form
// (components/ScheduleForm.tsx) draws it, and the tests drive it without a browser.

import {
  DAY_NAMES,
  MAX_PROMPT_BYTES_SAVED,
  MINUTE_STEPS,
  WARN_PROMPT_BYTES,
  atProblem,
  boundsProblem,
  boundsWords,
  cronProblem,
  cronToWhen,
  localDateKey,
  normalizeAt,
  onceWords,
  parseAtDate,
  parseLocalDate,
  whenProblem,
  whenToCron,
  whenWords,
  type When,
} from '../lib/bot/schedule-when.ts'

export type RepeatPreset = 'once' | 'daily' | 'weekdays' | 'weekly' | 'monthly' | 'custom'
export type CustomKind = 'weekly' | 'everyDays' | 'minutes' | 'hourly' | 'cron'
export type EndsMode = 'never' | 'on' | 'after' | 'both'

export const CUSTOM_LABELS: Record<CustomKind, string> = {
  weekly: 'Days of the week',
  everyDays: 'Every N days',
  minutes: 'Every few minutes',
  hourly: 'Every hour',
  cron: 'Cron expression',
}

export interface FormState {
  bot: string
  title: string
  repeat: RepeatPreset
  customKind: CustomKind
  /** Every N minutes (for customKind === 'minutes'). */
  every: number
  /** Every N days (for customKind === 'everyDays'). */
  everyDays: number
  /** Minute past the hour (for customKind === 'hourly'). */
  minute: number
  /** "YYYY-MM-DD": the date for "Does not repeat", or "Starts" for repeating (empty = no start bound). */
  starts: string
  /** "HH:MM", for time-of-day repeating modes and "Does not repeat". */
  time: string
  /** Days of week (0..6) for customKind === 'weekly'. */
  days: number[]
  /** Raw 5-field cron for customKind === 'cron'. */
  cron: string
  /** How the repeating schedule ends. */
  endsMode: EndsMode
  /** "YYYY-MM-DD" when endsMode is 'on' or 'both'. */
  ends: string
  /** Run count limit when endsMode is 'after' or 'both'. */
  count: number
  prompt: string
}

const pad = (n: number) => String(n).padStart(2, '0')
const clock = (h: number, m: number) => `${pad(h)}:${pad(m)}`

function defaultEndDate(starts: string, now: Date): string {
  const base = (starts ? parseLocalDate(starts)?.date : null) ?? now
  const d = new Date(base.getFullYear(), base.getMonth() + 1, base.getDate())
  return localDateKey(d)
}

/** Labels for the Repeat select, with weekday and day-of-month taken from `starts`. */
export function repeatLabels(starts: string, now: Date = new Date()): Record<RepeatPreset, string> {
  const d = (starts ? parseLocalDate(starts)?.date : null) ?? now
  return {
    once: 'Does not repeat',
    daily: 'Daily',
    weekdays: 'Every weekday (Mon–Fri)',
    weekly: `Weekly on ${DAY_NAMES[d.getDay()]!}`,
    monthly: `Monthly on day ${d.getDate()}`,
    custom: 'Custom…',
  }
}

export function blankForm(bot: string, now: Date = new Date()): FormState {
  return {
    bot,
    title: '',
    repeat: 'daily',
    customKind: 'weekly',
    every: 15,
    everyDays: 2,
    minute: 0,
    starts: localDateKey(now),
    time: '09:00',
    days: [now.getDay()],
    cron: '0 9 * * *',
    endsMode: 'never',
    ends: '',
    count: 10,
    prompt: '',
  }
}

/** The form for an existing schedule's cron (and optional bounds): a preset when it fits, else Custom. */
export function formFromCron(
  base: FormState,
  cron: string | null,
  bounds: { starts?: string | null; ends?: string | null; count?: number | null } = {},
): FormState {
  const starts = bounds.starts ?? ''
  const ends = bounds.ends ?? ''
  const count = bounds.count ?? base.count
  const endsMode: EndsMode =
    bounds.ends && bounds.count !== undefined && bounds.count !== null
      ? 'both'
      : bounds.ends
        ? 'on'
        : bounds.count !== undefined && bounds.count !== null
          ? 'after'
          : 'never'

  const common = { ...base, starts, endsMode, ends, count }
  if (!cron) return { ...common, repeat: 'custom', customKind: 'cron', cron: '' }
  const w = cronToWhen(cron)
  if (!w) return { ...common, repeat: 'custom', customKind: 'cron', cron }

  const startParsed = starts ? parseLocalDate(starts) : null
  switch (w.kind) {
    case 'daily':
      return { ...common, repeat: 'daily', time: clock(w.hour, w.minute), cron }
    case 'weekdays':
      return { ...common, repeat: 'weekdays', time: clock(w.hour, w.minute), cron }
    case 'weekly':
      if (w.days.length === 1 && startParsed && startParsed.date.getDay() === w.days[0]) {
        return { ...common, repeat: 'weekly', days: w.days, time: clock(w.hour, w.minute), cron }
      }
      return { ...common, repeat: 'custom', customKind: 'weekly', days: w.days, time: clock(w.hour, w.minute), cron }
    case 'monthly':
      if (startParsed && startParsed.day === w.day) {
        return { ...common, repeat: 'monthly', time: clock(w.hour, w.minute), cron }
      }
      return { ...common, repeat: 'custom', customKind: 'cron', cron }
    case 'everyDays':
      return { ...common, repeat: 'custom', customKind: 'everyDays', everyDays: w.every, time: clock(w.hour, w.minute), cron }
    case 'minutes':
      return { ...common, repeat: 'custom', customKind: 'minutes', every: w.every, cron }
    case 'hourly':
      return { ...common, repeat: 'custom', customKind: 'hourly', minute: w.minute, cron }
  }
}

/** The form for an existing schedule's `cron:` / `at:` / `starts:` / `ends:` / `count:`. */
export function formFromSource(
  base: FormState,
  src: { cron: string | null; at?: string | null; starts?: string | null; ends?: string | null; count?: number | null },
): FormState {
  if (src.at) {
    const d = parseAtDate(src.at)
    return {
      ...base,
      repeat: 'once',
      starts: d ? localDateKey(d) : '',
      time: d ? clock(d.getHours(), d.getMinutes()) : base.time,
      endsMode: 'never',
      ends: '',
    }
  }
  return formFromCron(base, src.cron, { starts: src.starts, ends: src.ends, count: src.count })
}

/** Switch the Repeat select, keeping the cron string and days in sync when entering Custom. */
export function setRepeat(f: FormState, repeat: RepeatPreset, now: Date = new Date()): FormState {
  if (repeat === f.repeat) return f
  if (repeat === 'custom' && f.repeat !== 'once') {
    const c = formCron(f, now)
    const sd = f.starts ? parseLocalDate(f.starts)?.date : null
    const days =
      f.repeat === 'weekdays' ? [1, 2, 3, 4, 5]
      : f.repeat === 'weekly' ? [(sd ?? now).getDay()]
      : f.days
    return { ...f, repeat, days, cron: 'cron' in c ? c.cron : f.cron }
  }
  return { ...f, repeat }
}

/** Switch the Custom sub-kind, keeping the raw cron line synced when entering Cron expression. */
export function setCustomKind(f: FormState, customKind: CustomKind, now: Date = new Date()): FormState {
  if (customKind === f.customKind) return f
  if (customKind === 'cron') {
    const c = formCron(f, now)
    return { ...f, customKind, cron: 'cron' in c ? c.cron : f.cron }
  }
  if (f.customKind === 'cron') {
    const back = cronToWhen(f.cron)
    if (back && (back.kind === 'weekly' || back.kind === 'everyDays' || back.kind === 'minutes' || back.kind === 'hourly')) {
      return formFromCron({ ...f, customKind }, f.cron, { starts: f.starts, ends: f.endsMode === 'on' || f.endsMode === 'both' ? f.ends : null, count: f.endsMode === 'after' || f.endsMode === 'both' ? f.count : null })
    }
  }
  return { ...f, customKind }
}

/** Switch Ends mode, giving `ends` a sensible default date when picking "On date". */
export function setEndsMode(f: FormState, endsMode: EndsMode, now: Date = new Date()): FormState {
  if ((endsMode === 'on' || endsMode === 'both') && !f.ends) {
    return { ...f, endsMode, ends: defaultEndDate(f.starts, now) }
  }
  return { ...f, endsMode }
}

/** The `When` the form's controls make (for non-`once`, non-raw-cron), or an error message. */
export function formWhen(f: FormState, now: Date = new Date()): When | string {
  const [h, m] = f.time ? (f.time.split(':').map(Number) as [number, number]) : [NaN, NaN]
  let w: When
  switch (f.repeat) {
    case 'daily':
      w = { kind: 'daily', hour: h, minute: m }
      break
    case 'weekdays':
      w = { kind: 'weekdays', hour: h, minute: m }
      break
    case 'weekly': {
      const sd = f.starts ? parseLocalDate(f.starts) : null
      if (f.starts && !sd) return 'Start date must be a valid date (YYYY-MM-DD).'
      w = { kind: 'weekly', days: [(sd?.date ?? now).getDay()], hour: h, minute: m }
      break
    }
    case 'monthly': {
      const sd = f.starts ? parseLocalDate(f.starts) : null
      if (f.starts && !sd) return 'Start date must be a valid date (YYYY-MM-DD).'
      w = { kind: 'monthly', day: sd ? sd.day : now.getDate(), hour: h, minute: m }
      break
    }
    case 'custom':
      switch (f.customKind) {
        case 'minutes':
          w = { kind: 'minutes', every: f.every }
          break
        case 'hourly':
          w = { kind: 'hourly', minute: f.minute }
          break
        case 'everyDays':
          w = { kind: 'everyDays', every: f.everyDays, hour: h, minute: m }
          break
        case 'weekly':
          w = { kind: 'weekly', days: f.days, hour: h, minute: m }
          break
        case 'cron':
          return 'Raw cron has no structured When.'
      }
      break
    case 'once':
      return 'Does not repeat has no cron.'
  }
  return whenProblem(w) ?? w
}

/** Extract and validate optional repeating bounds from the form. */
export function formBounds(f: FormState): { starts?: string; ends?: string; count?: number } | { problem: string } {
  const starts = f.starts.trim() || undefined
  const wantEnds = f.endsMode === 'on' || f.endsMode === 'both'
  const wantCount = f.endsMode === 'after' || f.endsMode === 'both'
  if (wantEnds && !f.ends.trim()) return { problem: 'Pick an end date.' }
  const ends = wantEnds ? f.ends.trim() : undefined
  const count = wantCount ? f.count : undefined
  const bad = boundsProblem({ starts, ends, count })
  if (bad) return { problem: bad }
  return { ...(starts ? { starts } : {}), ...(ends ? { ends } : {}), ...(count !== undefined ? { count } : {}) }
}

/** The cron line the form saves, or the problem with it. */
export function formCron(f: FormState, now: Date = new Date()): { cron: string; words: string } | { problem: string } {
  if (f.repeat === 'custom' && f.customKind === 'cron') {
    const cron = f.cron.trim().replace(/\s+/g, ' ')
    const bad = cronProblem(cron, now)
    if (bad) return { problem: bad }
    const w = cronToWhen(cron)
    return { cron, words: w ? whenWords(w) : cron }
  }
  const w = formWhen(f, now)
  if (typeof w === 'string') return { problem: w }
  return { cron: whenToCron(w), words: whenWords(w) }
}

/** The cron line (+ bounds) or one-time `at` the form saves, or the problem with it. */
export function formTarget(
  f: FormState,
  now: Date = new Date(),
): { cron: string; starts?: string; ends?: string; count?: number; words: string } | { at: string; words: string } | { problem: string } {
  if (f.repeat === 'once') {
    if (!f.starts || !f.time) return { problem: 'Pick a date and time.' }
    const raw = `${f.starts}T${f.time}`
    const bad = atProblem(raw, now)
    if (bad) return { problem: bad }
    const d = parseAtDate(raw)!
    return { at: normalizeAt(raw)!, words: onceWords(d) }
  }
  const c = formCron(f, now)
  if ('problem' in c) return c
  const b = formBounds(f)
  if ('problem' in b) return b
  return {
    cron: c.cron,
    ...b,
    words: `${c.words}${boundsWords(b)}`,
  }
}

export type PromptSize = { bytes: number; tone: 'ok' | 'warn' | 'over'; text: string }
/** The counter under the prompt. */
export function promptSize(prompt: string): PromptSize {
  const bytes = new TextEncoder().encode(prompt).length
  const kb = (n: number) => `${(n / 1000).toFixed(1)} KB`
  if (bytes > MAX_PROMPT_BYTES_SAVED) return { bytes, tone: 'over', text: `${kb(bytes)}: over the ${kb(MAX_PROMPT_BYTES_SAVED)} limit, so it cannot be saved. Link to a file in the agent's folder instead.` }
  if (bytes > WARN_PROMPT_BYTES) return { bytes, tone: 'warn', text: `${kb(bytes)} of ${kb(MAX_PROMPT_BYTES_SAVED)}: getting long. A session may not take much more.` }
  return { bytes, tone: 'ok', text: `${kb(bytes)} of ${kb(MAX_PROMPT_BYTES_SAVED)}` }
}

/** What stops the form being saved, as one line, or null. */
export function formProblem(f: FormState, mode: 'create' | 'edit', now: Date = new Date()): string | null {
  if (mode === 'create') {
    if (!f.bot) return 'Pick the agent.'
    if (!f.title.trim()) return 'Give the schedule a title.'
  }
  const c = formTarget(f, now)
  if ('problem' in c) return c.problem
  if (!f.prompt.trim()) return 'Write what the agent should do.'
  if (promptSize(f.prompt).tone === 'over') return 'The prompt is too long to save.'
  return null
}

export { MINUTE_STEPS }
