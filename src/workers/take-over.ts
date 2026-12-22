// The WORKER's side of a take over: a small state machine beside the job's runner (worker-run-job.ts). It starts no process and
// reads no file. The runner tells it what each heartbeat's answer said (hear), asks it what to run each time the job's program has
// ended (next), and lets it look at the clock (tick).
//
// While a job is taken over, each message is one run of Claude Code that goes on with the kept session, and between two messages
// nothing runs at all: so the job cannot make a move by itself, and stopping a turn is ending that one program.
// Every way out leads back to work: the owner's word, 10 minutes without a message, or 60 minutes in all, all by this computer's
// own clock, so a job whose primary is gone is never left standing.

import { TAKE_OVER, type BackWhy, type TakeOverOrder, type TakeOverReport } from './take-over-view.ts'

export interface TakeOverControl {
  hear(order: TakeOverOrder | undefined): void
  /** The program ended. What to run now in the same session; null = the job is over. Waits for the owner while it is taken over. */
  next(): Promise<{ text: string; by: 'owner' | 'job' } | null>
  tick(): void
  active(): boolean
  /** The owner has stopped the turn that is being started now. */
  stopping(): boolean
  /** How long the job's time limit has stood still by now. */
  pausedMs(): number
  /** What to say with the next heartbeat; undefined = it was never taken over. */
  report(): TakeOverReport | undefined
  /** The job is being killed: nothing more is run. */
  end(): void
}

/** What the session is told with the owner's first message. */
export const TAKEN_LINE = 'Your owner has taken over this session for now. Do what the message says and answer it, then stop and wait for the next one. Do not go on with your task, and do not call done, until you are told that the session is yours again.'
/** The one line the job goes on with. */
export const HANDED_BACK_LINE = 'Your owner was here, in this session, and has handed it back to you: what the messages above asked for stands. The tool call you were in when it was taken over was stopped, and nothing you had left running in the background runs any more. Go on with your task by yourself now, to its end.'

const fromOwner = (text: string): string => `[message from the owner] ${text.replace(/\0/g, '').trim()}`
const BACK_NOTE: Record<Exclude<BackWhy, 'cannot'>, string> = {
  owner: 'The owner handed the job back: it goes on by itself.',
  quiet: 'No message for 10 minutes: the job goes on by itself.',
  limit: 'Taken over for 60 minutes, the most one job allows: it goes on by itself.',
}

export function createTakeOver(o: {
  /** False: this job's session is not kept, so there is nothing to go on with. */
  can: boolean
  now: () => number
  /** A line for the job's log and its terminal. */
  note: (text: string) => void
  /** The owner's words, for the terminal. */
  said: (text: string) => void
  /** End the program that runs now; next() is asked once it has gone. */
  stop: () => void
  /** There is news: check in soon. */
  poke: () => void
}): TakeOverControl {
  interface Open { at: number; from: number; seen: number; queue: { n: number; text: string }[]; turn?: number; stopped?: true; back?: Exclude<BackWhy, 'cannot'>; told?: true; quietFrom: number }
  let cur: Open | null = null
  let last: TakeOverReport | undefined
  let usedMs = 0
  /** The job is over (or being killed): a take over that comes now is too late. */
  let over = false
  let lastAt = -1
  let wake: (() => void) | null = null
  const wakeUp = () => { const w = wake; wake = null; w?.() }
  const used = () => usedMs + (cur ? Math.max(0, o.now() - cur.from) : 0)
  const stopTurn = (c: Open) => { if (!c.stopped) { c.stopped = true; o.stop() } }

  return {
    hear(order) {
      if (!order || over) return
      if (!cur) {
        // The answer to a heartbeat sent before the job was handed back names one that is over.
        if (order.at <= lastAt) return
        lastAt = order.at
        if (!o.can) {
          last = { at: order.at, state: 'back', read: 0, why: 'cannot' }
          o.note('This job cannot be taken over: its session could not be kept on this computer. It goes on by itself.')
          o.poke()
          return
        }
        cur = { at: order.at, from: o.now(), seen: 0, queue: [], quietFrom: o.now() }
        o.note('The owner took over: the job was stopped where it was, and does nothing by itself now.')
        o.stop()
        o.poke()
      }
      if (order.at !== cur.at) return
      for (const m of order.messages) if (m.n > cur.seen) { cur.seen = m.n; cur.queue.push(m); cur.quietFrom = o.now() }
      if (order.stopTurn !== undefined && order.stopTurn === cur.turn) stopTurn(cur)
      if (order.back) cur.back ??= 'owner'
      wakeUp()
    },
    async next() {
      if (cur?.turn !== undefined) { delete cur.turn; delete cur.stopped; cur.quietFrom = o.now(); o.poke() }
      for (;;) {
        if (over || !cur) { over = true; return null }
        const c: Open = cur
        // Out of time: what still waits is read with the line that hands it back, not worked on one by one.
        const m = c.back === 'limit' ? undefined : c.queue.shift()
        if (m) {
          c.turn = m.n
          o.said(m.text)
          o.poke()
          const text = c.told ? fromOwner(m.text) : `${TAKEN_LINE}\n\n${fromOwner(m.text)}`
          c.told = true
          return { text, by: 'owner' }
        }
        if (c.back) {
          const left = c.queue.map(q => fromOwner(q.text))
          usedMs = used()
          cur = null
          last = { at: c.at, state: 'back', read: c.seen, why: c.back }
          o.note(BACK_NOTE[c.back])
          o.poke()
          return { text: [HANDED_BACK_LINE, ...left].join('\n\n'), by: 'job' }
        }
        await new Promise<void>(r => { wake = r })
      }
    },
    tick() {
      if (!cur || over) return
      if (used() >= TAKE_OVER.totalMs) { cur.back = 'limit'; if (cur.turn !== undefined) stopTurn(cur) } else if (cur.turn === undefined && !cur.queue.length && o.now() - cur.quietFrom >= TAKE_OVER.quietMs) cur.back ??= 'quiet'
      if (cur.back) wakeUp()
    },
    active: () => cur !== null && !over,
    stopping: () => cur?.stopped === true && !over,
    pausedMs: () => Math.min(TAKE_OVER.totalMs, used()),
    report: () => (cur ? { at: cur.at, state: cur.turn !== undefined ? 'turn' : 'waiting', read: cur.seen, ...(cur.turn !== undefined ? { turn: cur.turn } : {}) } : last),
    end() { over = true; wakeUp() },
  }
}
