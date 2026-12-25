// The one quiet line under a clone's thread that says what it is doing, so silence never looks like a crash. Pure (the clock is passed in) so
// the tests compile it. It uses only what the page already has: the clone's record, its thread lines and, for a clone on another computer,
// that computer's connection, plus the server's liveness fields when it sends them (working, waitingForAnswer, lastActivityAt: all optional, so an
// older server just leaves them out). "thinking" without a server signal needs a message to the clone it has not answered yet.

import { limitWords } from '../instances/view.ts'

/** "5m ago", "2h 10m ago", "under a minute ago". */
const seenWords = (ms: number): string => {
  const m = Math.max(0, Math.round(ms / 60_000))
  return m < 1 ? 'under a minute ago' : m < 60 ? `${m}m ago` : `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ''} ago`
}

/** How long an unanswered message is read as "thinking"; past this the line says when it was last active instead. */
export const THINKING_MAX_MS = 10 * 60_000

export interface LiveClone { state: 'running' | 'ended'; created: number; ended?: number; endReason?: string; on?: string; working?: boolean; waitingForAnswer?: boolean; lastActivityAt?: number; planLimit?: { resetsAt?: number }; waiting?: string }
/** A thread line, as far as this needs it: 'in' is a message to the clone, 'out' one from it. */
export interface LiveLine { direction: 'in' | 'out'; ts: string }
/** The clone's computer, when it is another one: absent = not known (never read as down). */
export interface LiveComputer { connected: boolean; lastSeen: number | null }

/** A worker's event this close to a reply is that reply (posting it takes a moment). */
export const REPLY_SETTLE_MS = 10_000

/** Past this a working turn also says for how long. */
export const WORKING_LONG_MS = 2 * 60_000

/** "25m", "1h 5m". */
const spanWords = (ms: number): string => {
  const m = Math.max(0, Math.floor(ms / 60_000))
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ''}`
}

/** The line of a clone that has not started: what it waits for, and that nothing written now is lost. */
export const waitingLine = (why: string): string => `${why.charAt(0).toUpperCase()}${why.slice(1)}. What you write now is kept, and it reads it when it starts.`

/** The quiet line for a message to an idle clone on a worker, which has no pane to wake (its messages reach it at once). */
export const REMOTE_NEXT_TURN = 'will see this at its next turn'

/** The line under the thread, or null for none. An ended clone has none here: the page already shows its ended note. */
export function cloneLiveLine(o: { clone: LiveClone; lines: readonly LiveLine[]; now: number; computer?: LiveComputer | null }): string | null {
  const { clone, lines, now, computer } = o
  if (clone.state === 'ended') return null
  if (clone.waiting) return waitingLine(clone.waiting)
  const times = lines.map(l => ({ dir: l.direction, at: Date.parse(l.ts) })).filter(l => Number.isFinite(l.at))
  const fromClone = times.filter(l => l.dir === 'out')
  const lastOut = fromClone.length ? Math.max(...fromClone.map(l => l.at)) : null
  if (clone.on && computer && !computer.connected) {
    return `${clone.on} is not connected${computer.lastSeen ? ` (last seen ${seenWords(now - computer.lastSeen)})` : ''}.`
  }
  // Blocked by the plan of the login it started with: a restart (the chat offers it) uses the login this computer has now.
  if (clone.planLimit) return limitWords(clone.planLimit, now)
  const unanswered = times.filter(l => l.dir === 'in' && (lastOut === null || l.at > lastOut))
  const since = unanswered.length ? Math.min(...unanswered.map(l => l.at)) : null
  if (clone.waitingForAnswer) return 'waiting for an answer in its terminal'
  // A clone on a worker has no terminal to wake from here: an idle one reads a new message only when its next turn starts.
  if (clone.on && since !== null && clone.working === false) return REMOTE_NEXT_TURN
  // A clone on a worker counts as working for a while after its newest event. When that event was its reply (nothing came after it, and no
  // message waits), it has answered: do not keep saying it works.
  const answered = !!clone.on && since === null && lastOut !== null && typeof clone.lastActivityAt === 'number' && clone.lastActivityAt - lastOut <= REPLY_SETTLE_MS
  if (clone.working === true && !answered) {
    // The turn began at the message it has not answered, when there is one: without it the length is not known.
    return since !== null && now - since > WORKING_LONG_MS ? `working… for ${spanWords(now - since)}` : 'working…'
  }
  if (clone.working === undefined && since !== null && now - since <= THINKING_MAX_MS) return 'thinking…'
  const seen = [lastOut, typeof clone.lastActivityAt === 'number' && Number.isFinite(clone.lastActivityAt) ? clone.lastActivityAt : null].filter((n): n is number => n !== null)
  if (seen.length) return `last active ${seenWords(now - Math.max(...seen))}`
  // No output yet: from its start it is starting; far past that nothing is known, so say so.
  return now - clone.created <= THINKING_MAX_MS ? 'starting…' : `no output yet, started ${seenWords(now - clone.created)}`
}
