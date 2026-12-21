// The clock: once a minute, for every agent, whatever the pieces of the program want done.
//
//   const { fired, failed } = await clockAt(home, { log }).tick({
//     now, agents,
//     each: (agent, turn) => runChores(chores, agent, turn, log),
//     save: agent => ..., repoOf: agent => ...,
//   })
//
// It knows nothing of what is done. What it promises: every minute is fired once, also when a tick ran long or two ran at the
// same time; a long gap is told once; an agent that fails stops no other; and the saves come last and hold nothing up.
// tests/clock-door.test.ts. Only this file is for other code, and gap-text.ts (pure, for the dashboard), and app.ts for the
// program that wires pieces together (tests/layers.test.ts).

import type { Logger } from '../lib/core/log.ts'
import { tryMachineLock } from '../lib/core/machine-lock.ts'
import { tickStamp } from '../lib/core/dates.ts'
import { bootTimeMs, createGapCollector, recordGap, type GapCollector } from './gap-notice.ts'
import { GAP_MIN_MS } from './gap-text.ts'
import { CATCH_UP_MINUTES, lastFiredMinute, minuteOf, minutesToFire, noteFiredMinute, tickLockPath } from './minutes.ts'
import { saveAll } from './saves.ts'

export { type Chore, runChores } from './chores.ts'
export { minuteOf } from './minutes.ts'
export { gapSlots, runsOften } from './gap-notice.ts'

/** What one tick is for one agent. */
export interface Turn {
  now: Date
  /** The minutes to fire, oldest first. Empty = this minute was fired already. */
  minutes: readonly Date[]
  /** The last minute fired (epoch ms), only after a gap too long to replay. */
  gapFrom: number | null
  /** Gathers what was skipped and caught up in a long gap. */
  gap?: GapCollector
}

export interface TickWork<Agent extends { botName: string }> {
  /** One time for all agents, read before the first: a slow agent must not make a later one miss its minute. */
  now: Date
  agents: readonly Agent[]
  each(agent: Agent, turn: Turn): Promise<void>
  save(agent: Agent): Promise<void>
  /** Agents with the same one are saved one after another. */
  repoOf(agent: Agent): Promise<string>
  /** When the computer started (epoch ms); the real one when absent. */
  bootTime?: () => number | null
}

export interface Clock {
  /** One tick. `fired` is false while another tick still fires. `failed` has a line for each agent that threw. */
  tick<Agent extends { botName: string }>(work: TickWork<Agent>): Promise<{ fired: boolean; failed: string[] }>
}

export function clockAt(home: string, o: { log: Logger; now?: () => number }): Clock {
  const { log } = o
  const clock = o.now ?? (() => Date.now())
  return {
    async tick(work) {
      const { now } = work
      const failed: string[] = []
      // A lock that cannot be made (a full disk, say) stops no schedule: this tick fires its own minute without it.
      let release: (() => void) | null
      let unlocked = false
      try {
        release = tryMachineLock(tickLockPath(home))
      } catch (err) {
        await log(`no tick lock (${err instanceof Error ? err.message : String(err)}): firing this minute without it`)
        release = () => {}
        unlocked = true
      }
      if (!release) {
        // The minutes are fired when that tick is done. One stuck for longer than they are kept is said.
        const last = lastFiredMinute(home)
        await log('the last tick is still firing schedules: its minutes are fired after it')
        if (last !== null && now.getTime() - last > CATCH_UP_MINUTES * 60_000) {
          failed.push(`a tick has been still firing schedules since ${tickStamp(new Date(last))}; schedules due since are missed`)
        }
      } else {
        try {
          const lastMinute = lastFiredMinute(home)
          let minutes = minutesToFire(lastMinute, now)
          // A gap longer than the catch-up cap: the minutes in it are not replayed, but daily-or-slower schedules are caught up once.
          const gapFrom = lastMinute !== null && minuteOf(now).getTime() - lastMinute > CATCH_UP_MINUTES * 60_000 ? lastMinute : null
          // Before the firing: a tick that dies halfway does not fire the same minute again. When it cannot be
          // written, only this minute fires: the older ones would fire again on every tick.
          try {
            noteFiredMinute(home, now)
          } catch (err) {
            await log(`the fired minute could not be saved: ${err instanceof Error ? err.message : String(err)}`)
            unlocked = true
          }
          if (unlocked) minutes = minutes.slice(-1)
          const skipped = minutes.length > 1 ? minutes.length - 1 : 0
          if (skipped) await log(`firing ${skipped} minute${skipped === 1 ? '' : 's'} no tick reached`)
          // A gap of 30 minutes or more is told once for the whole computer (clock/gap-notice.ts).
          const gap = !unlocked && lastMinute !== null && gapFrom !== null && now.getTime() - lastMinute >= GAP_MIN_MS ? createGapCollector() : undefined
          for (const ctx of work.agents) {
            try {
              await work.each(ctx, { now, minutes, gapFrom: unlocked ? null : gapFrom, ...(gap ? { gap } : {}) })
            } catch (err) {
              const msg = `${ctx.botName}: ${err instanceof Error ? err.message : String(err)}`
              failed.push(msg)
              await log(`tick failed for ${msg}`)
            }
          }
          if (gap && lastMinute !== null) recordGap(home, { from: lastMinute, to: now.getTime(), bootAt: (work.bootTime ?? (() => bootTimeMs(now.getTime())))(), collected: gap.result() })
        } finally {
          release()
        }
      }

      await saveAll(home, work.agents, { save: work.save, repoOf: work.repoOf, log, clock })
      return { fired: release !== null, failed }
    },
  }
}
