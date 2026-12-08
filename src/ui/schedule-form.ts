// What the schedule form holds, and how it becomes the cron line the daemon is sent. Pure: the form
// (components/ScheduleForm.tsx) draws it, and the tests drive it without a browser.

import { MAX_PROMPT_BYTES_SAVED, MINUTE_STEPS, WARN_PROMPT_BYTES, cronProblem, cronToWhen, whenProblem, whenToCron, whenWords, type When } from '../lib/bot/schedule-when.ts'

export type Kind = When['kind']

export const KIND_LABELS: Record<Kind, string> = {
  minutes: 'Every few minutes',
  hourly: 'Every hour',
  daily: 'Every day',
  weekdays: 'Every weekday',
  weekly: 'On chosen days',
}

export interface FormState {
  bot: string
  title: string
  kind: Kind
  /** Every N minutes. */
  every: number
  /** Minute past the hour, for "every hour". */
  minute: number
  /** "HH:MM", for the kinds that run at a time of day. */
  time: string
  days: number[]
  /** The Advanced switch: the cron line below is what is saved. */
  advanced: boolean
  cron: string
  prompt: string
}

export function blankForm(bot: string): FormState {
  return { bot, title: '', kind: 'daily', every: 15, minute: 0, time: '09:00', days: [1], advanced: false, cron: '0 9 * * *', prompt: '' }
}

const pad = (n: number) => String(n).padStart(2, '0')

/** The form for an existing schedule's cron: a simple choice when it is one, else Advanced. */
export function formFromCron(base: FormState, cron: string | null): FormState {
  if (!cron) return { ...base, advanced: true, cron: '' }
  const w = cronToWhen(cron)
  if (!w) return { ...base, advanced: true, cron }
  const next: FormState = { ...base, kind: w.kind, advanced: false, cron }
  if (w.kind === 'minutes') next.every = w.every
  else if (w.kind === 'hourly') next.minute = w.minute
  else next.time = `${pad(w.hour)}:${pad(w.minute)}`
  if (w.kind === 'weekly') next.days = w.days
  return next
}

/** The choice the form's simple controls make, or why they do not make one. */
export function formWhen(f: FormState): When | string {
  const [h, m] = f.time.split(':').map(Number) as [number, number]
  const w: When =
    f.kind === 'minutes' ? { kind: 'minutes', every: f.every }
    : f.kind === 'hourly' ? { kind: 'hourly', minute: f.minute }
    : f.kind === 'weekly' ? { kind: 'weekly', days: f.days, hour: h, minute: m }
    : { kind: f.kind, hour: h, minute: m }
  return whenProblem(w) ?? w
}

/** The cron line the form saves, or the problem with it. */
export function formCron(f: FormState, now: Date = new Date()): { cron: string; words: string } | { problem: string } {
  if (f.advanced) {
    const cron = f.cron.trim().replace(/\s+/g, ' ')
    const bad = cronProblem(cron, now)
    return bad ? { problem: bad } : { cron, words: cronToWhen(cron) ? whenWords(cronToWhen(cron)!) : cron }
  }
  const w = formWhen(f)
  if (typeof w === 'string') return { problem: w }
  return { cron: whenToCron(w), words: whenWords(w) }
}

/** The Advanced switch turned on or off: on keeps the line the simple choices make; off goes back to them when the line is one. */
export function setAdvanced(f: FormState, on: boolean): FormState {
  if (on) {
    const c = formCron({ ...f, advanced: false })
    return { ...f, advanced: true, cron: 'cron' in c ? c.cron : f.cron }
  }
  const back = cronToWhen(f.cron)
  return back ? formFromCron({ ...f, advanced: false }, f.cron) : { ...f, advanced: false }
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
  const c = formCron(f, now)
  if ('problem' in c) return c.problem
  if (!f.prompt.trim()) return 'Write what the agent should do.'
  if (promptSize(f.prompt).tone === 'over') return 'The prompt is too long to save.'
  return null
}

export { MINUTE_STEPS }
