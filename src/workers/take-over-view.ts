// TAKING OVER A JOB: its owner drives the job's own session, message by message, then hands it back. The shapes, the limits and
// the words only, free of Node: the worker (take-over.ts), the computer that started the job (take-over-record.ts) and the
// dashboard's page read one definition. The whole design is in docs/design/job-take-over.md.

export const TAKE_OVER = {
  /** With no message for this long (and nothing being worked on) the job is handed back by itself. */
  quietMs: 10 * 60_000,
  /** A job's time limit stands still while it is taken over, for this long at most over its whole life; then it is handed back. */
  totalMs: 60 * 60_000,
  /** One message (characters), and how many may wait to be read. */
  chars: 8_000,
  waiting: 20,
  /** How often the worker checks in while its job is taken over (else every 10 seconds). */
  beatMs: 2_000,
} as const

/** What the owner wants, as the worker hears it with each heartbeat's answer. `at` names this one take over. */
export interface TakeOverOrder {
  at: number
  /** Messages the worker has not said it read, in order. */
  messages: { n: number; text: string }[]
  /** Stop working on this message. */
  stopTurn?: number
  /** Go on by yourself once the messages are done. */
  back?: true
}

/** Why a job went back to working by itself: the owner said so, wrote nothing for a while, used up the time, or it could not be taken over at all. */
export type BackWhy = 'owner' | 'quiet' | 'limit' | 'cannot'

/** What the worker says with each heartbeat once it heard of a take over. */
export interface TakeOverReport {
  at: number
  /** waiting = for the owner's next message; turn = working on message `turn`; back = it works by itself again. */
  state: 'waiting' | 'turn' | 'back'
  /** The highest message it holds. */
  read: number
  turn?: number
  why?: BackWhy
}

/** A take over as the page sees it (never the messages: other readers of the job's record see this too). */
export interface TakeOverView {
  at: number
  /** asked = the worker has not said yet that it heard. */
  state: 'asked' | 'waiting' | 'turn'
  turn?: number
  stopTurn?: number
  back?: true
  /** Messages its computer has not taken yet. */
  unread: number
}

const whole = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0

/** An order as it came over the wire, checked, or undefined. */
export function cleanOrder(raw: unknown): TakeOverOrder | undefined {
  const r = raw as Record<string, unknown> | null | undefined
  if (!r || typeof r !== 'object' || !whole(r.at)) return undefined
  const messages = (Array.isArray(r.messages) ? r.messages.slice(0, TAKE_OVER.waiting) : []).flatMap(m => {
    const x = m as { n?: unknown; text?: unknown } | null
    return x && whole(x.n) && typeof x.text === 'string' ? [{ n: x.n, text: x.text.slice(0, TAKE_OVER.chars) }] : []
  })
  return { at: r.at, messages, ...(whole(r.stopTurn) ? { stopTurn: r.stopTurn } : {}), ...(r.back === true ? { back: true as const } : {}) }
}

/** A worker's report, checked, or undefined. */
export function cleanReport(raw: unknown): TakeOverReport | undefined {
  const r = raw as Record<string, unknown> | null | undefined
  if (!r || typeof r !== 'object' || !whole(r.at) || !whole(r.read) || (r.state !== 'waiting' && r.state !== 'turn' && r.state !== 'back')) return undefined
  const why = (['owner', 'quiet', 'limit', 'cannot'] as const).find(w => w === r.why)
  return { at: r.at, state: r.state, read: r.read, ...(whole(r.turn) ? { turn: r.turn } : {}), ...(why ? { why } : {}) }
}

/** The one line the page says about a job that is taken over. */
export function takeOverLine(t: TakeOverView): string {
  if (t.state === 'asked') return 'Taking over: the job is being stopped where it is. This takes up to 10 seconds.'
  if (t.state === 'turn') {
    if (t.stopTurn !== undefined && t.stopTurn === t.turn) return 'Stopping what it is doing now.'
    return t.back ? 'It is working on your message. When that is done, it goes on with its task by itself.' : 'It is working on your message, and then waits for the next one.'
  }
  if (t.back) return 'Handing it back: it goes on with its task by itself in a moment.'
  if (t.unread) return 'Your message is on its way.'
  return 'You have taken over. It does nothing until you write. After 10 minutes without a message it goes on by itself.'
}

/** What the page offers for a job that is not taken over: the button, why there is none, or nothing to say. */
export function takeOverOffer(j: { status: string; runner?: string; harness?: string; worker: string; terminal?: true; takeable?: true; takeOver?: unknown; turnDone?: true; cancelRequested?: boolean; pausedMs?: number; instance?: string; clone?: unknown }): { can: true } | { can: false; why: string } | null {
  if (j.status !== 'running' || j.takeOver || j.turnDone || j.cancelRequested || j.instance || j.clone) return null
  if ((j.harness ?? 'claude') !== 'claude' || j.runner === 'agent-sdk') return null
  if (!j.takeable) return { can: false, why: `To take over a job there, update ${j.worker} first.` }
  if ((j.pausedMs ?? 0) >= TAKE_OVER.totalMs) return { can: false, why: 'This job was taken over for 60 minutes already, the most one job allows.' }
  return { can: true }
}
