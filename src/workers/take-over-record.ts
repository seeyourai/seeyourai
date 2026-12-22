// A take over as the computer that started the job keeps it, on the job's record: what the owner asked, the messages the worker
// has not taken yet, and what the worker last said. Pure: a record in, a record out. Who may ask is the route's to check
// (job-routes-owner.ts); the shapes and limits are in take-over-view.ts.

import { TAKE_OVER, type TakeOverOrder, type TakeOverReport, type TakeOverView } from './take-over-view.ts'

export interface TakeOver {
  /** When it was asked: its name, and from when the time limit stands still. */
  at: number
  by: string
  state: 'asked' | 'waiting' | 'turn'
  /** The number of the last message. */
  n: number
  messages: { n: number; text: string }[]
  turn?: number
  stopTurn?: number
  back?: true
}

/** The parts of a job's record this reads and changes. */
export interface TakenJob {
  status: string
  takeOver?: TakeOver
  /** Its worker can hand its session over (and has a terminal to show it in). */
  takeable?: true
  /** How long it has been taken over before now, in all. */
  pausedMs?: number
  cancelRequested?: boolean
  turnDone?: true
  doneCall?: unknown
}
type Out<T> = { ok: true; job: T } | { ok: false; error: string; status: number }
const no = (error: string, status = 409): { ok: false; error: string; status: number } => ({ ok: false, error, status })

/** How long the job's time limit has stood still by now: never more than the most one job allows. */
export const pausedMs = (j: Pick<TakenJob, 'takeOver' | 'pausedMs'>, now: number): number =>
  Math.min(TAKE_OVER.totalMs, (j.pausedMs ?? 0) + (j.takeOver ? Math.max(0, now - j.takeOver.at) : 0))

export function askTakeOver<T extends TakenJob>(j: T, by: string, now: number): Out<T> {
  if (j.status !== 'running') return no(j.status === 'queued' || j.status === 'claimed' ? 'it has not started yet: take it over once it runs' : 'it has ended')
  if (j.cancelRequested) return no('it is being cancelled')
  if (j.turnDone || j.doneCall) return no('it has finished its work and ends in a moment')
  if (!j.takeable) return no('this job cannot be taken over: only a Claude Code job on a computer with this release can. Update that computer for the next one')
  if (j.takeOver) return no('it is taken over already')
  if (pausedMs(j, now) >= TAKE_OVER.totalMs) return no('it was taken over for 60 minutes already, the most one job allows')
  return { ok: true, job: { ...j, takeOver: { at: now, by, state: 'asked', n: 0, messages: [] } } }
}

const open = <T extends TakenJob>(j: T): TakeOver | null => (j.status === 'running' && !j.cancelRequested && j.takeOver ? j.takeOver : null)

export function sayToTaken<T extends TakenJob>(j: T, text: string): Out<T> {
  const t = open(j)
  if (!t) return no('it is not taken over (any more): it works by itself')
  if (t.back) return no('it is being handed back')
  if (!text.trim()) return no('write something first', 400)
  if (text.length > TAKE_OVER.chars) return no(`a message is at most ${TAKE_OVER.chars.toLocaleString('en-US')} characters`, 413)
  if (t.messages.length >= TAKE_OVER.waiting) return no('its computer has not taken your last messages yet: try again in a moment')
  const n = t.n + 1
  return { ok: true, job: { ...j, takeOver: { ...t, n, messages: [...t.messages, { n, text }] } } }
}

export function askStopTurn<T extends TakenJob>(j: T): Out<T> {
  const t = open(j)
  if (!t || t.state !== 'turn' || t.turn === undefined) return no('it is not working on a message now')
  return { ok: true, job: { ...j, takeOver: { ...t, stopTurn: t.turn } } }
}

export function askHandBack<T extends TakenJob>(j: T): Out<T> {
  const t = open(j)
  if (!t) return no('it is not taken over (any more): it works by itself')
  return { ok: true, job: { ...j, takeOver: { ...t, back: true as const } } }
}

/**
 * What the worker said with its heartbeat. A report about another take over than the open one is an old one, said again: nothing
 * changes. `unread`: messages it went back to work without having taken (they crossed on the way).
 */
export function heardTakeOver<T extends TakenJob>(j: T, r: TakeOverReport | undefined, now: number): { job: T; unread: string[]; back?: TakeOverReport['why'] } {
  const t = j.takeOver
  if (!t || !r || r.at !== t.at) return { job: j, unread: [] }
  const messages = t.messages.filter(m => m.n > r.read)
  if (r.state === 'back') {
    const { takeOver: _t, ...rest } = j
    // One that could not be taken over never stood still.
    return { job: { ...rest, pausedMs: r.why === 'cannot' ? j.pausedMs ?? 0 : pausedMs(j, now) } as T, unread: messages.map(m => m.text), back: r.why ?? 'owner' }
  }
  const { turn: _u, ...kept } = t
  // Its session is open again, whatever its last turn said: it takes messages once more after it is handed back.
  const { turnDone: _d, ...rest } = j
  return { job: { ...rest, takeOver: { ...kept, state: r.state, messages, ...(r.state === 'turn' && r.turn !== undefined ? { turn: r.turn } : {}) } } as T, unread: [] }
}

/** What the worker is told with each heartbeat's answer. */
export const orderOf = (t: TakeOver): TakeOverOrder => ({ at: t.at, messages: t.messages, ...(t.stopTurn !== undefined ? { stopTurn: t.stopTurn } : {}), ...(t.back ? { back: true as const } : {}) })

/** What a reader of the job's record sees. */
export const viewOf = (t: TakeOver): TakeOverView => ({
  at: t.at, state: t.state, unread: t.messages.length, ...(t.turn !== undefined ? { turn: t.turn } : {}), ...(t.stopTurn !== undefined ? { stopTurn: t.stopTurn } : {}), ...(t.back ? { back: true as const } : {}),
})
