// Machine-wide launch stagger. Bots on a machine tend to (re)launch at the same instant,
// and their `claude` processes then start the SAME plugin channels out of ONE shared cache
// dir. The loser's channel silently never spawns. So launches are serialized and spaced
// STAGGER_MS apart, with an atomic mkdir (as in repo-lock.ts) and the time of the last launch
// in a file beside it, because each bot has its own watchdog process.

import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import type { Logger } from '../lib/core/log.ts'
import { pidAlive, sleep } from '../lib/core/proc.ts'

/** Gap between any two bot launches. It must exceed the window in which channels claim the
 *  shared cache, which opens a few seconds into `claude` startup: 5s put the next launch
 *  right on it, 15s gives about 3x margin. */
export const STAGGER_MS = 15_000

/** Fail-CLOSED backstop for a lock that is neither dead nor aging past MAX_HOLD_MS: past
 *  this we RECLAIM it and still stagger. Launching anyway would let every bot launch at
 *  once. Above MAX_HOLD_MS, so the ordinary reclaim fires first. */
const MAX_WAIT_MS = 120_000

/** Longest a legitimate holder can hold the gate: STAGGER_MS and a stamp write. Generous,
 *  because breaking a LIVE holder costs the stagger. */
export const MAX_HOLD_MS = 90_000


const gateDir = (seeyouraiHome: string) => join(seeyouraiHome, '.launch-gate.lock')
const stampFile = (seeyouraiHome: string) => join(seeyouraiHome, '.launch-gate.stamp')
const holderFile = (dir: string) => join(dir, 'holder')

export interface GateHolder {
  pid: number
  /** Epoch ms at which the lock was taken. */
  acquiredMs: number
}

/**
 * Should we break this lock? Pure. `holder` is null when the lock has no readable holder
 * file (caught mid-acquire): judged on age alone (`ageMs`), never broken young.
 */
export function isStaleHolder(
  holder: GateHolder | null,
  ageMs: number,
  nowMs: number,
  alive: (pid: number) => boolean = pidAlive,
  maxHoldMs = MAX_HOLD_MS,
): boolean {
  if (!holder) return ageMs > maxHoldMs
  // Past the ceiling counts too: pid reuse can hand us a live stranger.
  if (!alive(holder.pid)) return true
  return nowMs - holder.acquiredMs > maxHoldMs
}

async function readHolder(dir: string): Promise<GateHolder | null> {
  try {
    const [pidLine, atLine] = (await readFile(holderFile(dir), 'utf8')).split('\n')
    const pid = Number.parseInt((pidLine ?? '').trim(), 10)
    const acquiredMs = Number.parseInt((atLine ?? '').trim(), 10)
    if (!Number.isFinite(pid) || !Number.isFinite(acquiredMs)) return null
    return { pid, acquiredMs }
  } catch {
    return null
  }
}

/** Age of the lock itself, for the case where the holder file is unreadable. */
async function lockAgeMs(dir: string, nowMs: number): Promise<number> {
  try {
    return nowMs - (await stat(dir)).mtimeMs
  } catch {
    return 0 // vanished under us — treat as fresh; the next mkdir will win
  }
}

/** Remove the lock directory and anything in it. Best-effort. */
async function breakLock(dir: string): Promise<void> {
  await rm(dir, { recursive: true, force: true }).catch(() => {})
}

/**
 * Release the gate if this process dies while holding it (a restart, a tmux kill);
 * otherwise it stays wedged. The signal handlers CLEAN UP AND RE-RAISE: a plain listener
 * would leave a watchdog that ignores SIGTERM.
 */
function releaseOnDeath(dir: string): () => void {
  const cleanup = () => {
    try {
      rmSync(dir, { recursive: true, force: true })
    } catch {
      // Nothing useful to do while dying.
    }
  }
  const onSignal = (sig: NodeJS.Signals) => () => {
    cleanup()
    process.off('exit', cleanup)
    process.off('SIGTERM', handlers.SIGTERM)
    process.off('SIGINT', handlers.SIGINT)
    process.off('SIGHUP', handlers.SIGHUP)
    process.kill(process.pid, sig) // re-raise, now with the default disposition
  }
  const handlers = {
    SIGTERM: onSignal('SIGTERM'),
    SIGINT: onSignal('SIGINT'),
    SIGHUP: onSignal('SIGHUP'),
  }

  process.once('exit', cleanup)
  process.once('SIGTERM', handlers.SIGTERM)
  process.once('SIGINT', handlers.SIGINT)
  process.once('SIGHUP', handlers.SIGHUP)

  return () => {
    process.off('exit', cleanup)
    process.off('SIGTERM', handlers.SIGTERM)
    process.off('SIGINT', handlers.SIGINT)
    process.off('SIGHUP', handlers.SIGHUP)
  }
}

/** How long to wait, given the last launch and now. Pure. */
export function staggerDelay(lastLaunchMs: number | null, nowMs: number, staggerMs = STAGGER_MS): number {
  if (lastLaunchMs === null) return 0
  // A stamp in the future (clock skew) must not become an unbounded sleep.
  const elapsed = nowMs - lastLaunchMs
  if (elapsed < 0) return staggerMs
  return Math.max(0, staggerMs - elapsed)
}

/**
 * Hold the launch gate until this launch is at least STAGGER_MS after the previous one.
 * Every failure path launches rather than block a bot from starting.
 */
export async function awaitLaunchSlot(
  seeyouraiHome: string,
  log?: Logger,
  staggerMs = STAGGER_MS,
  maxWaitMs = MAX_WAIT_MS,
  /** Run while the gate is HELD, before the stagger wait: work that must be serialized
   *  machine-wide, chiefly preparing the shared plugin cache (plugin-prewarm.ts), whose
   *  collision falls outside the window the stagger covers. Never throws out. */
  onSlot?: () => Promise<void>,
): Promise<void> {
  const dir = gateDir(seeyouraiHome)
  const stamp = stampFile(seeyouraiHome)

  // --- acquire -------------------------------------------------------------
  // FAIL CLOSED: the loop exits only by HOLDING the gate. A holder that is dead or past
  // MAX_HOLD_MS is reclaimed, a live one is waited out. The exception is an unusable lock
  // dir (a filesystem error), where no stagger is possible.
  let held = false
  let gateUsable = true
  const started = Date.now()
  for (;;) {
    try {
      await mkdir(dir)
      await writeFile(holderFile(dir), `${process.pid}\n${Date.now()}\n`).catch(() => {})
      held = true
      break
    } catch (err) {
      // Only EEXIST is contention. Otherwise the lock dir is unusable (e.g. home unwritable):
      // proceed rather than keep the bot offline forever.
      if ((err as NodeJS.ErrnoException)?.code !== 'EEXIST') {
        await log?.(`launch gate: lock dir unusable (${(err as Error)?.message ?? 'unknown error'}) — launching without stagger: ${dir}`)
        gateUsable = false
        break
      }

      const now = Date.now()
      const holder = await readHolder(dir)
      const stale = isStaleHolder(holder, await lockAgeMs(dir, now), now)
      const overCeiling = now - started > maxWaitMs
      if (stale || overCeiling) {
        // The atomic mkdir picks the winner, and the winner STILL staggers below. The loser
        // sees a young live lock and waits.
        await log?.(
          stale
            ? `launch gate: reclaiming a stale lock ` +
                `(${holder ? `holder pid ${holder.pid} is gone or held it >${Math.round(MAX_HOLD_MS / 1000)}s` : 'no holder recorded, older than the max hold'}) ` +
                `and taking a serialized slot: ${dir}`
            : `launch gate: holder still live past the ${Math.round(maxWaitMs / 1000)}s ceiling — ` +
                `reclaiming and taking a serialized slot rather than launching unstaggered: ${dir}`,
        )
        await breakLock(dir)
        continue // retry immediately; the mkdir above decides the winner
      }
      await sleep(250)
    }
  }

  // Unusable gate dir: launch without a slot or a stamp, but still do the slot's work.
  if (!gateUsable) {
    await onSlot?.().catch(() => {})
    return
  }

  const disarm = held ? releaseOnDeath(dir) : () => {}

  try {
    await onSlot?.().catch(() => {})

    const last = await readFile(stamp, 'utf8')
      .then(t => {
        const n = Number.parseInt(t.trim(), 10)
        return Number.isFinite(n) ? n : null
      })
      .catch(() => null)

    const wait = staggerDelay(last, Date.now(), staggerMs)
    if (wait > 0) {
      await log?.(`launch gate: waiting ${wait}ms since this machine's last agent launch`)
      await sleep(wait)
    }

    await writeFile(stamp, `${Date.now()}\n`).catch(() => {})
  } finally {
    disarm()
    // rm -r, not rmdir: the holder file lives inside the lock dir.
    if (held) await breakLock(dir)
  }
}
