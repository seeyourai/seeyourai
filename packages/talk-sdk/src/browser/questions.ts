// QUESTIONS — what was sent to the bot and not answered yet. Pure.
//
// The thread does not say which line a reply answers; only the order does. So live
// talk sends one line at a time: the next one waits until every earlier one was
// answered (or has waited too long), whoever sent it. That is what keeps a late
// answer from being taken as the reply to the next line. Not its own lines, though
// (live-chat.ts): somebody who talks on while the bot thinks is adding to what they
// said, and that goes at once, in its order; the answer then answers all of it.

import type { ChatLine } from './conversation.ts'

/** No answer after this long: stop waiting (a late answer still shows). */
export const GIVE_UP_MS = 3 * 60_000
/** A line that may not get an answer at all (typed in the chat view) is waited for this long. */
export const QUIET_WAIT_MS = 20_000
/** The bot only reacted (👍): that is its answer, unless words follow within this. */
export const REACTED_WAIT_MS = 10_000

export type Outcome = 'answered' | 'reacted' | 'timeout' | 'dropped'
export interface Question {
  /** Null until the host has it. */
  id: string | null
  /** When to stop waiting. */
  until: number
  reacted: boolean
  readonly waitMs: number
  /** Null while it is waited for. */
  outcome: Outcome | null
}

export interface QuestionClock {
  now(): number
  setTimeout(fn: () => void, ms: number): unknown
  clearTimeout(t: unknown): void
}

export function createQuestions(clock: QuestionClock) {
  let open: Question[] = []
  let waiters: (() => void)[] = []

  const nudge = () => { const w = waiters; waiters = []; for (const fn of w) fn() }
  const close = (q: Question, outcome: Outcome) => {
    if (q.outcome) return
    q.outcome = outcome
    open = open.filter(x => x !== q)
    nudge()
  }
  const sweep = () => { for (const q of open) if (clock.now() >= q.until) close(q, q.reacted ? 'reacted' : 'timeout') }

  /** Something changed, `ms` passed, or `signal` was aborted. */
  const change = (ms: number, signal: AbortSignal): Promise<void> => new Promise(resolve => {
    const done = () => {
      clock.clearTimeout(timer)
      signal.removeEventListener('abort', done)
      waiters = waiters.filter(w => w !== done)
      resolve()
    }
    const timer = clock.setTimeout(done, Math.max(0, ms))
    signal.addEventListener('abort', done)
    waiters.push(done)
    if (signal.aborted) done()
  })

  return {
    /** Call it when the line is about to be sent. */
    ask(quiet = false): Question {
      const waitMs = quiet ? QUIET_WAIT_MS : GIVE_UP_MS
      const q: Question = { id: null, until: clock.now() + waitMs, reacted: false, waitMs, outcome: null }
      open.push(q)
      return q
    },
    sent(q: Question, id: string): void { q.id = id; q.until = clock.now() + q.waitMs },
    /** It was not sent, or does not matter any more. */
    drop(q: Question): void { close(q, 'dropped') },
    /** The bot changed. */
    reset(): void { for (const q of open) close(q, 'dropped') },
    /** The thread: a line of the bot's after a question answers it. */
    lines(lines: readonly ChatLine[]): void {
      if (!open.length) return
      let last = -1
      lines.forEach((l, i) => { if (l.direction === 'out') last = i })
      for (const q of open) {
        const at = q.id === null ? -1 : lines.findIndex(l => l.id === q.id)
        if (at < 0) continue
        if (last > at) close(q, 'answered')
        else if (!q.reacted && lines[at]!.reactions?.some(r => r.by.includes('bot'))) {
          q.reacted = true
          q.until = Math.min(q.until, clock.now() + REACTED_WAIT_MS)
          nudge()
        }
      }
    },
    /** Is this one still waited for? */
    waits(q: Question): boolean { sweep(); return q.outcome === null },
    get open(): boolean { sweep(); return open.length > 0 },
    /** Is any waited for, besides those in `skip`? */
    waitsBesides(skip: ReadonlySet<Question>): boolean { sweep(); return open.some(q => !skip.has(q)) },
    /** Resolves when nothing (besides those in `skip`) is waited for any more, or `signal` was aborted. */
    async settled(signal: AbortSignal, skip: ReadonlySet<Question> = new Set()): Promise<void> {
      for (;;) {
        sweep()
        const left = open.filter(q => !skip.has(q))
        if (!left.length || signal.aborted) return
        await change(Math.min(...left.map(q => q.until)) - clock.now(), signal)
      }
    },
    /** How it ended; null when `signal` was aborted first. */
    async outcome(q: Question, signal: AbortSignal): Promise<Outcome | null> {
      for (;;) {
        sweep()
        if (signal.aborted) return null
        if (q.outcome) return q.outcome
        await change(q.until - clock.now(), signal)
      }
    },
  }
}
export type Questions = ReturnType<typeof createQuestions>
