// "Working right now": does a running bot's screen show a turn under way? One answer for the Home
// list, read off the request path.
//
// The test is the one the rest of the harness already uses to decide busy or idle: showsTurn
// (lib/claude/turn.ts, "esc to interrupt" on the pane, no spinner guess), the same as send-command,
// the app API's `busy` and the restart queue's paneFree. This only caches it. A look is one
// `tmux capture-pane` of the visible screen, at most once per `ttlMs` per bot and only while
// something is asking (a Home poll touches the bot; nothing runs on a timer), and the answer is
// a boolean kept per bot. Never served past `maxAgeMs`: an old look is "unknown", never a guess.

import { showsTurn } from '../claude/turn.ts'

export interface WorkingCacheDeps {
  now: () => number
  /** The bot's visible screen, or null when it cannot be read. */
  capture: (session: string) => Promise<string | null>
  /** How long a look is reused before the next one. */
  ttlMs?: number
  /** How old a look may be and still be answered with. */
  maxAgeMs?: number
}

interface Entry { working: boolean | undefined; at: number; checkedAt: number; inFlight: boolean }

/** Pure: does this screen say a turn is running? null (unreadable) is unknown, not idle. */
export const screenWorking = (pane: string | null): boolean | undefined => (pane === null ? undefined : showsTurn(pane, { spinner: false }))

export function createWorkingCache(d: WorkingCacheDeps) {
  const ttl = d.ttlMs ?? 10_000
  const maxAge = d.maxAgeMs ?? 45_000
  const entries = new Map<string, Entry>()

  function look(session: string, e: Entry): void {
    e.inFlight = true
    d.capture(session).then(
      pane => { e.working = screenWorking(pane); e.at = d.now() },
      () => { e.working = undefined },
    ).finally(() => { e.inFlight = false })
  }

  return {
    /** What the last look found: true or false, or undefined when none yet, too old, or unreadable. Reads nothing. */
    peek(key: string): boolean | undefined {
      const e = entries.get(key)
      return e && d.now() - e.at <= maxAge ? e.working : undefined
    },
    /** Note that `key` (its tmux `session`) is being shown: look again, in the background, if the last look is `ttlMs` old. */
    touch(key: string, session: string): void {
      const now = d.now()
      let e = entries.get(key)
      if (!e) { e = { working: undefined, at: 0, checkedAt: 0, inFlight: false }; entries.set(key, e) }
      if (e.inFlight || now - e.checkedAt < ttl) return
      e.checkedAt = now
      look(session, e)
    },
    /** Forget a bot that is no longer running. */
    drop: (key: string): void => { entries.delete(key) },
  }
}
