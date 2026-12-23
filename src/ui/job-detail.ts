// What a job's page says, from the record and its terminal (components/JobPage.tsx and JobTerminal.tsx draw it). Pure, so the tests compile it.

import { QUIET_MS, terminalSpan, type JobFull, type RunningTool, type TerminalEntry, type TerminalPage } from '../workers/view.ts'

const FINAL = ['done', 'failed', 'cancelled']
export const jobEnded = (j: Pick<JobFull, 'status'>): boolean => FINAL.includes(j.status)

/** A job's own page. */
export const jobHref = (id: string): string => `/job/${encodeURIComponent(id)}`

/** The questions still waiting for an answer. */
export const openQuestions = (j: Pick<JobFull, 'questions'>) => (j.questions ?? []).filter(q => q.answer === undefined)

/** Can a message be sent to it now: a job that reads its inbox, still open, with its turn not over. One that is taken over has its own box. */
export const canSay = (j: Pick<JobFull, 'status' | 'steerable' | 'instance' | 'turnDone' | 'cancelRequested' | 'takeOver'>): boolean =>
  !jobEnded(j) && !j.takeOver && !j.cancelRequested && !j.turnDone && !!(j.steerable || j.instance)

/** Where the dashboard reads a file a job brought back (same reach as its log); `download` asks for it as an attachment. */
export const jobFileUrl = (id: string, name: string, download = false): string =>
  `/api/jobs/${encodeURIComponent(id)}/files/${encodeURIComponent(name)}${download ? '?download=1' : ''}`

/** The terminal as this page holds it: what came so far, and where to read on. */
export interface TerminalState {
  entries: TerminalEntry[]
  next: number
  earlier: boolean
  running: RunningTool[]
  mayStop: boolean
  /** The computer's clock minus this browser's (ms), so a wrong clock here does not change how long a command has run. */
  ahead: number
}

/** Entries the page keeps: over it the oldest go (the computer still has them). */
export const TERMINAL_SHOWN = 3_000

/** Add an answer of the terminal route to what the page holds. Null = the job started over on another computer: read it again from the end. */
export function addTerminalPage(had: TerminalState | null, page: TerminalPage, here: number): TerminalState | null {
  if (had && page.next < had.next) return null
  // Entries between the last read and this one were dropped for size: say so rather than join what does not belong together.
  const gap = !!had && page.next - page.entries.length > had.next
  // An answer that starts before what is held (two reads crossed) adds only its new part.
  const fresh = had && !gap ? page.entries.slice(Math.max(0, had.next - (page.next - page.entries.length))) : page.entries
  const all = had && !gap ? (fresh.length ? [...had.entries, ...fresh] : had.entries) : fresh
  const over = all.length > TERMINAL_SHOWN
  return {
    entries: over ? all.slice(-TERMINAL_SHOWN) : all, next: page.next, earlier: over || (had && !gap ? had.earlier : page.earlier),
    running: page.running, mayStop: page.mayStop, ahead: page.now - here,
  }
}

/** A stop with no effect for this long can be asked for again: the worker checks in every 10 seconds, and a stop takes a few. */
export const STOP_RETRY_MS = 20_000

/** Is a stop asked for at `at` still on its way (`now` on the same clock)? */
export const stopPending = (at: number | null | undefined, now: number): boolean => typeof at === 'number' && now - at < STOP_RETRY_MS

/** What the line on what it does now says, and the command the Stop button stops. */
export interface NowLine { text: string; span?: string; more?: number; stuck?: true; stop?: RunningTool }

/** What the job is doing now (`now` on the computer's clock): the command that has run longest, else another tool, else that it is between commands. */
export function nowLine(job: Pick<JobFull, 'status' | 'worker' | 'takeOver' | 'away'>, running: readonly RunningTool[], now: number): NowLine {
  if (jobEnded(job)) return { text: 'Ended. This is what its terminal showed.' }
  if (job.away && job.status !== 'queued') return { text: `Waiting for ${job.worker} to be heard from again.` }
  if (job.status === 'queued' || job.status === 'claimed') return { text: 'Waiting to start.' }
  const byAge = [...running].sort((a, b) => a.at - b.at)
  const r = byAge.find(x => x.stop) ?? byAge[0]
  if (!r && job.takeOver && job.takeOver.state !== 'turn') return { text: 'Nothing is running.' }
  if (!r) return { text: 'No command is running: the agent is thinking or writing.' }
  const ran = Math.max(0, now - r.at)
  return { text: r.text, span: terminalSpan(ran), ...(running.length > 1 ? { more: running.length - 1 } : {}), ...(r.stop ? { stop: r } : {}), ...(r.stop && ran > QUIET_MS ? { stuck: true as const } : {}) }
}
