// Saving every agent's folder: a few repos at once, never one repo by two ticks at once, and none started late, so a slow
// push holds nothing else.

import { createHash } from 'node:crypto'
import { join } from 'node:path'
import type { Logger } from '../lib/core/log.ts'
import { tryMachineLock } from '../lib/core/machine-lock.ts'

/** How many repos are saved (commit and push) at once; agents that share a repo go one after another. */
export const SYNC_LANES = 3
/** No save starts later than this into the saving; the agents left are saved by the next tick. */
export const SYNC_BUDGET_MS = 40_000

/** Held while a tick saves one repo, so a second tick never saves it at the same time. */
function saveLockPath(home: string, repo: string): string {
  return join(home, '.watchdog', 'save-locks', `${createHash('sha256').update(repo).digest('hex').slice(0, 16)}.lock`)
}

/** `list` starting at another place each minute, so the ones the time runs out on are not always the same. Pure. */
export function turnBy<T>(list: readonly T[], ms: number): T[] {
  const at = list.length ? Math.floor(ms / 60_000) % list.length : 0
  return [...list.slice(at), ...list.slice(0, at)]
}

/** Every agent's save, SYNC_LANES repos at once. A repo another tick is saving is left to the next tick. */
export async function saveAll<A extends { botName: string }>(
  home: string,
  agents: readonly A[],
  o: { save: (agent: A) => Promise<void>; repoOf: (agent: A) => Promise<string>; log: Logger; clock: () => number },
): Promise<void> {
  const { save, repoOf, log, clock } = o
  const lanes = new Map<string, A[]>()
  for (const ctx of agents) {
    const key = await repoOf(ctx)
    lanes.set(key, [...(lanes.get(key) ?? []), ctx])
  }
  const started = clock()
  const queue = turnBy([...lanes], started).map(([repo, ctxs]) => [repo, turnBy(ctxs, started)] as const)
  const lane = async (): Promise<void> => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const [repo, ctxs] = next
      let release: (() => void) | null
      try {
        release = tryMachineLock(saveLockPath(home, repo))
      } catch {
        release = () => {} // no lock can be made: save as before there was one (git has its own)
      }
      if (!release) {
        await log(`autosync of ${ctxs.map(c => c.botName).join(', ')} left for the next tick: the last tick is still saving that repo`)
        continue
      }
      try {
        for (const ctx of ctxs) {
          if (clock() - started > SYNC_BUDGET_MS) {
            await log(`autosync of ${ctx.botName} left for the next tick: this tick's saving is out of time`)
            continue
          }
          try {
            await save(ctx)
          } catch {
            await log(`autosync failed for ${ctx.botName}`)
          }
        }
      } finally {
        release()
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(SYNC_LANES, queue.length) }, lane))
}
