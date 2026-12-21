// A chore: something a piece wants done for an agent every minute. One that fails is said in the log and stops no other.

import type { Logger } from '../lib/core/log.ts'

export interface Chore<Agent, Turn> {
  /** What the log calls it when it fails: "<name> failed". */
  name: string
  run(agent: Agent, turn: Turn): Promise<unknown>
  /** `why` adds the error to that line, `quiet` leaves the line out (the piece says it elsewhere). Default: the line alone. */
  onError?: 'why' | 'quiet'
}

/** Runs them one after another, in order. Never throws. */
export async function runChores<Agent, Turn>(chores: readonly Chore<Agent, Turn>[], agent: Agent, turn: Turn, log: Logger): Promise<void> {
  for (const chore of chores) {
    try {
      await chore.run(agent, turn)
    } catch (e) {
      if (chore.onError === 'quiet') continue
      await log(`${chore.name} failed${chore.onError === 'why' ? `: ${e instanceof Error ? e.message : String(e)}` : ''}`)
    }
  }
}
