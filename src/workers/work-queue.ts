// WORK THE QUEUE: the owner leaves a board's ready cards to be worked through as normal Run now jobs, within a
// budget, and hears once at the end (docs/WORKERS.md "Work the queue"). Pure, free of Node: the choices and their
// limits, the window, which card is next, when to stop, and the one summary. The service that runs it, and keeps it
// across a restart, is commands/work-queue.ts.
//
// A card is READY when it is in the To Do lane, is not an idea, is not assigned to the person, is not blocked
// (a label `blocked`, `needs-you` or `stopped-by-you`, or a dependency that is not Done) and carries the label `ready`: nothing runs
// off the queue unless somebody marked it.

import { byPosition, isDone, isHuman, isStoppedByYou, isWaitingOnYou, type BoardTask } from '../lib/core/board-model.ts'
import { computerLabel } from '../lib/core/local-worker.ts'
import { minutesWords, oneLine } from './job-notice.ts'
import { isRunnerChoice, RUNNER_CHOICES, type RunnerChoice } from './job-runner.ts'
import type { Job, JobEvent } from './job-store.ts'
import { isFinal } from './job-store.ts'
import { displayStatus } from './run-record.ts'

export * from './work-queue-defaults.ts'
import type { PlanUse, QueueOptions, QueueJobRef, QueueRun, QueueWait, QueueWindow, StopReason } from './work-queue-defaults.ts'
import { CAP_HOURS, CAP_MAX_JOBS, CAP_MAX_USD, DAY_FROM, DEFAULT_MAX_JOBS, DEFAULT_MAX_USD, DEFAULT_NOW_HOURS, DEFAULT_SLOTS, DEFAULT_STOP_AT_PLAN, MAX_SLOTS, OVERNIGHT } from './work-queue-defaults.ts'
import { READY_LABEL } from './work-queue-defaults.ts'



const num = (v: unknown): number | undefined => {
  const n = typeof v === 'string' && v.trim() ? Number(v.trim()) : v
  return typeof n === 'number' && Number.isFinite(n) ? n : undefined
}

const HHMM = /^([01]?\d|2[0-3]):([0-5]\d)$/
const pad = (s: string) => (s.length === 4 ? `0${s}` : s)
const minutesOf = (hhmm: string): number => { const m = HHMM.exec(hhmm)!; return Number(m[1]) * 60 + Number(m[2]) }

/** `now`, `always`, `overnight`, or `HH:MM-HH:MM` (it may cross midnight). */
export function parseWindow(raw: unknown): QueueWindow | { error: string } {
  const s = typeof raw === 'string' ? raw.trim().toLowerCase() : ''
  if (!s || s === 'overnight') return { kind: 'daily', ...OVERNIGHT }
  if (s === 'now' || s === 'always') return { kind: s }
  const m = /^(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})$/.exec(s)
  if (!m || !HHMM.test(m[1]!) || !HHMM.test(m[2]!)) return { error: 'the window is now, overnight, always, or HH:MM-HH:MM (for example 22:00-07:00)' }
  if (minutesOf(m[1]!) === minutesOf(m[2]!)) return { error: 'the window must start and end at different times' }
  return { kind: 'daily', from: pad(m[1]!), until: pad(m[2]!) }
}

export const windowWords = (w: QueueWindow): string => (w.kind === 'daily' ? `${w.from} to ${w.until}` : w.kind)

/** What the person asked for, checked, with the defaults filled in. An out-of-range number is an error, never silently changed. */
export function parseQueueOptions(raw: Record<string, unknown>, bot: string): { ok: true; options: QueueOptions } | { ok: false; error: string } {
  const slots = raw.slots === undefined ? DEFAULT_SLOTS : num(raw.slots)
  if (slots === undefined || !Number.isInteger(slots) || slots < 1 || slots > MAX_SLOTS) return { ok: false, error: `slots: a whole number from 1 to ${MAX_SLOTS}` }
  const win = parseWindow(raw.window)
  if ('error' in win) return { ok: false, error: win.error }
  const maxJobs = raw.maxJobs === undefined ? DEFAULT_MAX_JOBS : num(raw.maxJobs)
  if (maxJobs === undefined || !Number.isInteger(maxJobs) || maxJobs < 1 || maxJobs > CAP_MAX_JOBS) return { ok: false, error: `max jobs: a whole number from 1 to ${CAP_MAX_JOBS}` }
  const always = win.kind === 'always'
  if (always && raw.maxHours !== undefined) return { ok: false, error: 'max hours: not for a run that stays on until you stop it' }
  let maxHours: number | null = raw.maxHours === undefined ? (win.kind === 'now' ? DEFAULT_NOW_HOURS : null) : (num(raw.maxHours) ?? NaN)
  if (maxHours !== null && !(maxHours > 0 && maxHours <= CAP_HOURS)) return { ok: false, error: `max hours: more than 0 and at most ${CAP_HOURS}` }
  maxHours = maxHours === null ? null : Math.round(maxHours * 100) / 100
  // Money every day, with nobody near, is only ever an amount the owner named.
  const maxUsd = raw.maxUsd === undefined ? (always ? 0 : DEFAULT_MAX_USD) : num(raw.maxUsd)
  if (maxUsd === undefined || !(maxUsd >= 0) || maxUsd > CAP_MAX_USD) return { ok: false, error: `max USD: from 0 to ${CAP_MAX_USD} (what API-key jobs may spend in all)` }
  const stopAtPlan = raw.stopAtPlan === undefined ? DEFAULT_STOP_AT_PLAN : num(raw.stopAtPlan)
  if (stopAtPlan === undefined || !(stopAtPlan >= 1 && stopAtPlan <= 100)) return { ok: false, error: 'stop at plan: a percent from 1 to 100' }
  let runner: RunnerChoice | undefined
  if (raw.runner !== undefined && raw.runner !== '') {
    if (!isRunnerChoice(raw.runner)) return { ok: false, error: `runner must be one of ${RUNNER_CHOICES.join(', ')}` }
    runner = raw.runner
  }
  return { ok: true, options: { bot, slots, window: win, maxJobs, maxHours, maxUsd: Math.round(maxUsd * 100) / 100, stopAtPlan, ...(runner ? { runner } : {}) } }
}

// ---------------------------------------------------------------- the window (local time)

/** When a daily window next opens and closes, around `now`. `open`: now is inside it. */
export function windowAt(w: Extract<QueueWindow, { kind: 'daily' }>, now: number): { open: boolean; opensAt: number; closesAt: number } {
  const f = minutesOf(w.from), u = minutesOf(w.until)
  const len = (u - f + 1440) % 1440 || 1440
  const base = new Date(now)
  let next: { opensAt: number; closesAt: number } | null = null
  for (let d = -1; d <= 1; d++) {
    const start = new Date(base.getFullYear(), base.getMonth(), base.getDate() + d, Math.floor(f / 60), f % 60, 0, 0).getTime()
    const end = new Date(base.getFullYear(), base.getMonth(), base.getDate() + d, Math.floor(f / 60), f % 60 + len, 0, 0).getTime()
    if (start <= now && now < end) return { open: true, opensAt: start, closesAt: end }
    if (start > now && !next) next = { opensAt: start, closesAt: end }
  }
  return { open: false, ...next! }
}

/** When the day that `now` is in began, for a run that stays on. */
export const dayStart = (now: number): number => windowAt({ kind: 'daily', from: DAY_FROM, until: DAY_FROM }, now).opensAt

// ---------------------------------------------------------------- which card

/** Why a card is not ready, in words; null = it is ready. `done`: the ids of the cards that are Done, for dependencies. */
export function notReady(t: BoardTask, o: { statuses: readonly string[]; done: ReadonlySet<string> }): string | null {
  const first = o.statuses[0]?.toLowerCase()
  if (t.status.toLowerCase() !== first && !/^to[ -]?do$/i.test(t.status.trim())) return 'not in To Do'
  if (!t.labels.some(l => l.trim().toLowerCase() === READY_LABEL)) return `no '${READY_LABEL}' label`
  if (t.assignee.some(isHuman)) return 'assigned to you'
  if (isWaitingOnYou(t)) return 'waiting on you'
  if (isStoppedByYou(t)) return 'stopped by you'
  if (t.labels.some(l => l.trim().toLowerCase() === 'blocked')) return 'labelled blocked'
  const open = t.dependencies.filter(d => !o.done.has(d.toLowerCase()))
  if (open.length) return `waiting on ${open.slice(0, 3).join(', ')}`
  return null
}

/** A card id that is safe to put in a message and a command: anything else is left out of the queue. */
const SAFE_ID = /^[A-Za-z0-9._-]{1,40}$/

/** The ready cards, top of the queue first, leaving out the ids in `skip` (open job, already tried). */
export function readyCards(tasks: readonly BoardTask[], statuses: readonly string[], skip: ReadonlySet<string> = new Set()): BoardTask[] {
  const done = new Set(tasks.filter(t => isDone(t.status, [...statuses])).map(t => t.id.toLowerCase()))
  return tasks.filter(t => SAFE_ID.test(t.id) && !skip.has(t.id.toLowerCase()) && notReady(t, { statuses, done }) === null).sort(byPosition)
}

// ---------------------------------------------------------------- the run


export const STOP_WORDS: Record<StopReason, string> = {
  jobs: 'it reached the most jobs it was allowed',
  money: 'the API-key budget was used up',
  hours: 'its hours were used up',
  window: 'the window closed',
  plan: 'the weekly plan reached its limit',
  stopped: 'you stopped it',
  empty: 'no ready card was left',
  access: 'it was no longer allowed to run (the Terminal was turned off, sign-in was turned off, or no owner is signed in)',
  expired: 'its window did not open within a day',
}



const TIME = /^([01]\d|2[0-3]):[0-5]\d$/
const inRange = (n: unknown, lo: number, hi: number, whole = false): n is number => typeof n === 'number' && Number.isFinite(n) && n >= lo && n <= hi && (!whole || Number.isInteger(n))

/** Are these choices what parseQueueOptions could have made? A saved run is checked with it when it is read back: a damaged or edited file is no run. */
export function validQueueOptions(o: unknown): o is QueueOptions {
  if (!o || typeof o !== 'object') return false
  const x = o as Record<string, unknown>
  const w = x.window as Record<string, unknown> | undefined
  const window = !!w && (w.kind === 'now' || (w.kind === 'always' && x.maxHours === null) || (w.kind === 'daily' && typeof w.from === 'string' && typeof w.until === 'string' && TIME.test(w.from) && TIME.test(w.until)))
  return typeof x.bot === 'string' && /^[A-Za-z0-9._-]{1,64}$/.test(x.bot) && window
    && inRange(x.slots, 1, MAX_SLOTS, true) && inRange(x.maxJobs, 1, CAP_MAX_JOBS, true) && inRange(x.maxUsd, 0, CAP_MAX_USD)
    && inRange(x.stopAtPlan, 1, 100) && (x.maxHours === null || inRange(x.maxHours, 0.0001, CAP_HOURS))
}

/** Does it stay on until the owner stops it? */
export const staysOn = (r: Pick<QueueRun, 'options'>): boolean => r.options.window.kind === 'always'

/** Are the day and the cards of a run that stays on what this version writes? Without them it would have no limits. */
export const validDay = (r: Partial<QueueRun>): boolean => Array.isArray(r.tried) && !!r.today && Number.isFinite(r.today.from) && inRange(r.today.jobs, 0, CAP_MAX_JOBS, true) && isIds(r.today.before) && isIds(r.told)

/** A saved list of job ids, or none. */
const isIds = (x: unknown): boolean => x === undefined || (Array.isArray(x) && x.every(id => typeof id === 'string'))

/** Cards that count towards its most jobs: of the day, for a run that stays on. */
const jobsTaken = (r: QueueRun): number => r.today?.jobs ?? r.jobs.length

export const isOpenRun = (r: QueueRun | null | undefined): r is QueueRun => !!r && r.state !== 'ended'

/** What the API-key jobs of this run have spent or may still spend: the reported cost once ended, the cap until then. */
export function usdCommitted(jobs: readonly Job[]): number {
  let t = 0
  for (const j of jobs) {
    if (j.runner !== 'agent-sdk' && j.billing !== 'api-key') continue
    t += isFinal(j.status) ? (j.costUsd ?? j.maxBudgetUsd ?? 0) : (j.maxBudgetUsd ?? 0)
  }
  return Math.round(t * 100) / 100
}

/**
 * Why it must stop taking cards now, or null. In the order the person would read it: stopped, the clock, the number of jobs, the money.
 * The plan is asked for each card, of the computer that would run it (planFull).
 */
export function stopNow(run: QueueRun, now: number, o: { committedUsd: number }): StopReason | null {
  if (run.deadline && now >= run.deadline.at) return run.deadline.reason
  if (jobsTaken(run) >= run.options.maxJobs) return 'jobs'
  if (run.options.maxUsd > 0 && o.committedUsd >= run.options.maxUsd) return 'money'
  return null
}

/** Why the run takes no card that uses this computer's Claude plan now, in words; null = it may. A plan that is not known stops nothing, and the status says so. */
export const planFull = (o: Pick<QueueOptions, 'stopAtPlan'>, p: PlanUse): string | null =>
  p.used !== null && p.used >= o.stopAtPlan ? `the weekly plan on ${computerLabel(p.computer)} is ${Math.round(p.used)}% used, and the run stops at ${o.stopAtPlan}%` : null

/** "this computer 41%, demo-linux not known". */
export const planWords = (plans: readonly PlanUse[]): string => plans.map(p => `${computerLabel(p.computer)} ${p.used === null ? 'not known' : `${Math.round(p.used)}%`}`).join(', ')

/** Where the deadline falls once it begins: the window's close, or its hours, whichever comes first. */
export function deadlineFor(o: QueueOptions, startedWorking: number): { at: number; reason: 'window' | 'hours' } | undefined {
  const byHours = o.maxHours === null ? null : startedWorking + o.maxHours * 3_600_000
  const byWindow = o.window.kind === 'daily' ? windowAt(o.window, startedWorking).closesAt : null
  if (byHours !== null && (byWindow === null || byHours < byWindow)) return { at: byHours, reason: 'hours' }
  return byWindow !== null ? { at: byWindow, reason: 'window' } : undefined
}

// ---------------------------------------------------------------- the one summary

/** The limits that pause a run that stays on. */
const REACHED: Record<Exclude<QueueWait, 'empty'>, string> = {
  jobs: 'reached its most jobs for the day',
  money: 'reached its API-key money for the day',
  plan: 'found the weekly plan at its limit',
}

export interface SummaryJob { ref: QueueJobRef; job: Job | null; events: readonly JobEvent[] }

const SUMMARY_LINES = 20
const SUMMARY_CHARS = 3500
export const SUMMARY_PREFIX = 'Queue summary: '

/**
 * The ONE message at the end of a run (or of the day, for one that stays on): what ran, what is blocked or failed, what was spent, and why it stopped.
 * A job's own words are data and only appear as one short plain line (job-notice.ts oneLine).
 */
export function summaryText(run: QueueRun, jobs: readonly SummaryJob[], o: { spentUsd: number; plans: readonly PlanUse[] }): string {
  const lines: string[] = []
  let done = 0, blocked = 0, failed = 0, stopped = 0
  for (const { ref, job } of jobs) {
    const head = `${oneLine(ref.card, 40)}${ref.title ? ` *${oneLine(ref.title, 70)}*` : ''}`
    if (!job) { lines.push(`- ${head}: no record of the job`); continue }
    const took = minutesWords((job.endedAt ?? job.createdAt) - (job.startedAt ?? job.claimedAt ?? job.createdAt))
    if (!isFinal(job.status)) { lines.push(`- ${head}: ${job.questions?.some(q => !q.answer) ? `still running, waiting for your answer (job ${job.id})` : 'still running'}`); continue }
    const shown = displayStatus(job)
    if (shown === 'cancelled') { stopped++; lines.push(`- ${head}: stopped`); continue }
    if (shown === 'failed') { failed++; lines.push(`- ${head}: failed (${took}). "${oneLine(job.reason ?? job.result ?? 'it did not finish', 160)}"`); continue }
    if (job.outcome === 'blocked') { blocked++; lines.push(`- ${head}: blocked, it needs an answer (job ${job.id}). "${oneLine(job.result ?? '', 200)}"`); continue }
    done++
    lines.push(`- ${head}: done, ready for you to check (${took})`)
  }
  const counts = [done && `${done} done`, blocked && `${blocked} blocked`, failed && `${failed} failed`, stopped && `${stopped} stopped`].filter(Boolean).join(', ')
  const head = jobs.length
    ? `${SUMMARY_PREFIX}${jobs.length} card${jobs.length > 1 ? 's' : ''} worked${counts ? `: ${counts}` : ''}.`
    : `${SUMMARY_PREFIX}no card was worked.`
  const out: string[] = []
  let size = head.length
  for (const l of lines.slice(0, SUMMARY_LINES)) {
    if (size + l.length + 1 > SUMMARY_CHARS - 400) break
    out.push(l)
    size += l.length + 1
  }
  const more = lines.length - out.length
  const skipped = run.skipped.length ? `\nSkipped ${run.skipped.length}: ${run.skipped.slice(0, 5).map(s => `${s.card} (${oneLine(s.reason, 80)})`).join(', ')}${run.skipped.length > 5 ? ' and more' : ''}.` : ''
  const spent = run.apiKey || o.spentUsd > 0 ? `API key spent: $${o.spentUsd.toFixed(2)} of $${run.options.maxUsd.toFixed(2)}${staysOn(run) ? ' a day' : ''}.` : 'Nothing was billed to an API key.'
  const known = o.plans.filter(p => p.used !== null)
  const plan = known.length ? ` Weekly plan used: ${planWords(known)}.` : ''
  const limit = run.waits && run.waits !== 'empty' ? `It ${REACHED[run.waits]}. ` : ''
  const why = staysOn(run) && run.state === 'working' ? `${limit}It stays on until you stop it.` : `Stopped because ${STOP_WORDS[run.stopReason ?? 'stopped']}.`
  return `${head}${out.length ? `\n${out.join('\n')}` : ''}${more > 0 ? `\nand ${more} more` : ''}${skipped}\n${why} ${spent}${plan}`.slice(0, SUMMARY_CHARS)
}

// ---------------------------------------------------------------- the status line


/** What a run that stays on is doing, what it waits for, and the cards it leaves alone (`left`). */
function onWords(run: QueueRun, o: { open: number; committedUsd: number; left?: readonly { card: string; reason: string }[] }): string {
  const w = run.options
  const until = run.waits === 'plan' ? `it stops at ${w.stopAtPlan}% and goes on when the plan has room` : `it goes on at ${DAY_FROM}`
  const head = run.waits && run.waits !== 'empty' ? `Paused: it ${REACHED[run.waits]}; ${until}. On until you stop it` : 'On until you stop it'
  const money = w.maxUsd > 0 ? `, $${o.committedUsd.toFixed(2)} of $${w.maxUsd.toFixed(2)} today` : ''
  const left = o.left ?? []
  const alone = left.length ? ` Left alone: ${left.slice(0, 3).map(l => `${l.card} (${oneLine(l.reason, 160)})`).join(', ')}${left.length > 3 ? ` and ${left.length - 3} more` : ''}.` : ''
  return `${head}: ${o.open} running of ${w.slots}, ${jobsTaken(run)} of ${w.maxJobs} jobs today${money}.${run.waits === 'empty' ? ' Waiting for the next ready card.' : ''}${alone}`
}

/** Why a run that stays on does not take a card it started before. */
export const ALREADY_STARTED = 'it was already started; change what the card says for another try'

export function statusWords(run: QueueRun | null, now: number, o: { open: number; committedUsd: number; left?: readonly { card: string; reason: string }[] }): string {
  if (!run) return 'The queue is not being worked.'
  const w = run.options
  const count = `${jobsTaken(run)} of ${w.maxJobs} jobs${staysOn(run) ? ' today' : ''}`
  if (staysOn(run) && (run.state === 'waiting' || run.state === 'working')) return onWords(run, o)
  switch (run.state) {
    case 'waiting': {
      const at = w.window.kind === 'daily' ? windowAt(w.window, now).opensAt : now
      return `Waiting for the window (${windowWords(w.window)}); it starts at ${new Date(at).toTimeString().slice(0, 5)}.`
    }
    case 'working': {
      const until = run.deadline ? ` until ${new Date(run.deadline.at).toTimeString().slice(0, 5)}` : ''
      const money = w.maxUsd > 0 ? `, $${o.committedUsd.toFixed(2)} of $${w.maxUsd.toFixed(2)}` : ''
      return `Working the queue${until}: ${o.open} running of ${w.slots}, ${count}${money}.`
    }
    case 'ending':
      return `Stopping (${STOP_WORDS[run.stopReason ?? 'stopped']}): ${o.open} job${o.open === 1 ? '' : 's'} finishing, no new card.`
    case 'ended':
      return `The last run ended because ${STOP_WORDS[run.stopReason ?? 'stopped']}: ${count}. ${run.summary === 'held' ? 'The summary comes in the morning.' : run.summary === 'sent' ? 'The summary was sent.' : run.summary === 'unreached' ? 'The summary could not be delivered.' : ''}`.trim()
  }
}
