// The idle nudge: an agent with open cards on its board and no job running gets one short message
// asking it to start the next card. The tick (commands/tick.ts) runs it; the state is in files, so a
// restart of the agent loses nothing. Pure: callers read the board, the jobs, the turn files and the clock.

import { isDone, type BoardTask } from './board-model.ts'
import { notReady } from '../jobs/work-queue.ts'

/** The name the run goes by in the run list. A schedule file of this name is the owner's own: the built-in stands down. */
export const IDLE_NUDGE_NAME = 'built-in-idle-check'
/** An agent's own switch in its .env: `off` turns the nudge off (and, when the default below is off, `on` turns it on). */
export const IDLE_NUDGE_KEY = 'IDLE_NUDGE'
/** Is the idle check on for an agent that does not say? One line to change for every agent. */
export const IDLE_CHECK_DEFAULT_ON = true
/** The last turn must have ended at least this long ago. */
export const IDLE_AFTER_MS = 10 * 60_000
/** The wait between two nudges that changed nothing: 10 minutes, doubled each time, never more than this. */
export const MAX_WAIT_MS = 4 * 3600_000
/** After this many nudges or wakes in a row that changed nothing, it stops until the board or the jobs change. */
export const MAX_FRUITLESS = 3
/** The board is read at most this often for one agent (it can hold over a thousand card files). */
export const BOARD_LOOK_MS = 5 * 60_000

export interface IdleState {
  /** When the last nudge (or wake) was sent. */
  lastAt: number
  /** Nudges and wakes in a row after which neither the board nor the jobs changed. */
  count: number
  /** A hash of the open cards' ids and lanes at the last nudge. */
  hash: string
  /** The last wake counted already: the nudge that follows it does not count again. */
  woke?: true
  /** When the board was last read for this check. */
  checkedAt?: number
  /** The last reason it did not nudge, so a lasting problem is logged once. */
  skip?: string
}

export interface OpenWork { count: number; top: { id: string; title: string } | null; hash: string }

const fnv1a = (s: string): string => {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0
  return h.toString(16)
}

const bare = (a: string) => a.trim().replace(/^@/, '').toLowerCase()
const OPEN_LANE = /^(to[ -]?do|in[ -]?progress)$/i

/** The open cards this agent could work on: not done, in To Do or In Progress, assigned to it or to nobody, not waiting on the owner, blocked or on an open dependency. Ideas (drafts) are not in `tasks` and never count. */
export function openWork(tasks: readonly BoardTask[], statuses: readonly string[], agent: string): OpenWork {
  const done = new Set(tasks.filter(t => isDone(t.status, [...statuses])).map(t => t.id.toLowerCase()))
  const first = statuses[0]?.trim().toLowerCase()
  const mine = tasks.filter(t =>
    !isDone(t.status, [...statuses])
    && (OPEN_LANE.test(t.status.trim()) || t.status.trim().toLowerCase() === first)
    && (t.assignee.length === 0 || t.assignee.some(a => bare(a) === bare(agent)))
    && notReady(t, { statuses, done, anyLane: true }) === null)
  // In Progress first (what is under way), then by position.
  const rank = (t: BoardTask) => (/^in[ -]?progress$/i.test(t.status.trim()) ? 0 : 1)
  const sorted = [...mine].sort((a, b) => rank(a) - rank(b) || (a.ordinal ?? 1e9) - (b.ordinal ?? 1e9) || a.id.localeCompare(b.id))
  const hash = fnv1a(sorted.map(t => `${t.id}:${t.status}`).sort().join('|'))
  const top = sorted[0]
  return { count: sorted.length, top: top ? { id: top.id, title: top.title.replace(/\s+/g, ' ').slice(0, 120) } : null, hash }
}

export interface IdleFacts {
  now: number
  awake: boolean
  work: OpenWork
  /** Is a job of this agent queued, claimed or running? null = the jobs folder could not be read. */
  jobOpen: boolean | null
  turnOpen: boolean
  runInFlight: boolean
  restartPending: boolean
  /** When the newest turn ended; null = unknown. */
  lastTurnMs: number | null
  state: IdleState | null
}

export type IdleDecision =
  | { action: 'nudge' | 'wake'; reason: 'idle'; next: IdleState }
  | { action: 'skip'; reason: string; next: IdleState | null; /** Worth a log line (a problem, not the normal quiet). */ log?: true }

/** The wait after `count` nudges that changed nothing: 10 minutes, doubling, up to MAX_WAIT_MS. */
export const waitAfter = (count: number): number => (count <= 0 ? 0 : Math.min(MAX_WAIT_MS, IDLE_AFTER_MS * 2 ** (count - 1)))

/** Pure: nudge, wake (asleep) or skip, and the state to keep. */
export function decideIdleNudge(f: IdleFacts): IdleDecision {
  const prev = f.state
  const skip = (reason: string, next: IdleState | null = prev, logIt = false): IdleDecision => {
    const keep = next ? { ...next, skip: reason } : logIt ? { lastAt: 0, count: 0, hash: '', skip: reason } : null
    return { action: 'skip', reason, next: keep, ...(logIt && prev?.skip !== reason ? { log: true as const } : {}) }
  }
  // Nothing to start: forget the backoff, so new work is nudged at once when it comes.
  if (f.work.count === 0) return skip('no-work', null)
  if (f.jobOpen === null) return skip('jobs-unreadable', prev, true)
  // A job is running or queued: the agent is delegating. A new start of the count.
  if (f.jobOpen) return skip('job-open', null)
  // Did the board change since the last nudge? Then it is a fresh start.
  const base: IdleState | null = prev && prev.hash === f.work.hash ? prev : null
  const count = base?.count ?? 0
  if (count >= MAX_FRUITLESS) return skip('gave-up', base)
  if (base && f.now - base.lastAt < waitAfter(count)) return skip('backoff', base)
  // A sleeping agent is woken, not nudged. The wake counts towards the same limit, so it can never be woken forever.
  if (!f.awake) return { action: 'wake', reason: 'idle', next: { lastAt: f.now, count: count + 1, hash: f.work.hash, woke: true } }
  // A wake that came before already counted: its nudge is the same attempt.
  const next: IdleState = { lastAt: f.now, count: base?.woke ? count : count + 1, hash: f.work.hash }
  if (f.restartPending) return skip('restart-pending', base)
  if (f.turnOpen) return skip('turn-open', base)
  if (f.runInFlight) return skip('run-in-flight', base)
  if (f.lastTurnMs === null) return skip('last-turn-unknown', base, true)
  if (f.now - f.lastTurnMs < IDLE_AFTER_MS) return skip('recent-turn', base)
  return { action: 'nudge', reason: 'idle', next }
}

/** What is typed to the agent (the command puts the schedule header in front, so the run list can find it). */
export function idleNudgePrompt(work: OpenWork): string {
  const top = work.top ? ` The top one is ${work.top.id}: ${work.top.title}.` : ''
  return `You have ${work.count} open card${work.count === 1 ? '' : 's'} on your board and no job is running.${top} `
    + 'Start the next card now (hand it to a job or an instance if it is big). If a card really waits on the owner, label it needs-you so it stops counting. Say nothing to the owner unless there is something for them.'
}
