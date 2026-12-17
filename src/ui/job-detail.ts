// What the job detail view says, from the record only (components/JobDetail.tsx draws it). Pure, so the tests compile it.

import { waitingQuestions, type JobEventView, type JobFull } from '../lib/jobs/run-record.ts'

const FINAL = ['done', 'failed', 'cancelled']
export const jobEnded = (j: Pick<JobFull, 'status'>): boolean => FINAL.includes(j.status)

/** The questions still waiting for an answer (one the job superseded by asking again, answered, is not). */
export const openQuestions = (j: Pick<JobFull, 'questions'>) => waitingQuestions(j)

/** Can a message be sent to it now: a job that reads its inbox, still open, with its turn not over. */
export const canSay = (j: Pick<JobFull, 'status' | 'steerable' | 'instance' | 'turnDone' | 'cancelRequested'>): boolean =>
  !jobEnded(j) && !j.cancelRequested && !j.turnDone && !!(j.steerable || j.instance)

/** One event as a line of the log. */
export function eventText(e: JobEventView): string {
  switch (e.type) {
    case 'link': return `link: ${e.url}${e.label ? ` (${e.label})` : ''}`
    case 'tool': return `tool: ${e.text}`
    case 'error': return `error: ${e.text}`
    default: return e.text
  }
}

/** A path as one shell word: left bare when it is plain, else in single quotes. */
export const shellWord = (s: string): string => (/^[A-Za-z0-9_@%+=:,./~-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`)

/** The command that lands a repo job's commits as branch job/<id> in a checkout (no browser button writes to disk). */
export const fetchCommandFor = (id: string, checkout: string): string => `seeyourai job fetch ${id} --into ${checkout.trim() ? shellWord(checkout.trim()) : '<checkout>'}`

/** "3 commits" for the line above the command. */
export const commitsWords = (n: number): string => `${n} commit${n === 1 ? '' : 's'}`

/** When a clone last replied (ms): the newest line the clone itself wrote in its thread (not the owner's, not a side message to its original). Null = none yet. */
export function cloneLastReply(lines: readonly { direction: string; ts: string; side?: string }[]): number | null {
  let best: number | null = null
  for (const l of lines) {
    if (l.direction !== 'out' || l.side) continue
    const t = Date.parse(l.ts)
    if (!Number.isNaN(t) && (best === null || t > best)) best = t
  }
  return best
}

/** Where the dashboard reads a file a job brought back (same reach as its log); `download` asks for it as an attachment. */
export const jobFileUrl = (id: string, name: string, download = false): string =>
  `/api/jobs/${encodeURIComponent(id)}/files/${encodeURIComponent(name)}${download ? '?download=1' : ''}`
