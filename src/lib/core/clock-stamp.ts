// When this computer's every-minute clock (the tick) last ran, and who ran it.

import { statSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { timestamp } from './log.ts'

export function machineWatchdogDir(seeyouraiHome: string): string {
  return join(seeyouraiHome, '.watchdog')
}

/** A tick that ran within this long ago counts as "the tick is installed and running". */
export const TICK_STALE_MS = 5 * 60_000

/** When the every-minute tick last ran (ms since epoch), or null if it never has. */
export function lastTickAt(seeyouraiHome: string): number | null {
  try {
    return statSync(join(machineWatchdogDir(seeyouraiHome), 'last_tick')).mtimeMs
  } catch {
    return null
  }
}

/** True when the tick has run recently, i.e. it is installed and working. */
export function tickIsRunning(seeyouraiHome: string, now: number = Date.now()): boolean {
  const at = lastTickAt(seeyouraiHome)
  return at !== null && now - at < TICK_STALE_MS
}

// Record that a tick ran. Call in a `finally` so even a failing tick stamps —
// the gap check is about cron/runtime being ALIVE (a tick executed at all), not
// about the tick succeeding. A failing tick is caught by opsAlert separately.
export async function stampTick(seeyouraiHome: string, by: TickSource = 'job'): Promise<void> {
  const dir = machineWatchdogDir(seeyouraiHome)
  await mkdir(dir, { recursive: true })
  const line = `${timestamp()}\n`
  await writeFile(join(dir, 'last_tick'), line)
  // Who ticked, kept apart: the dashboard daemon's own tick must not hide that the background job is gone.
  await writeFile(join(dir, `last_tick_${by}`), line)
}

/** Who runs the every-minute tick: the dashboard daemon, or the background job (LaunchAgent / crontab line). */
export type TickSource = 'daemon' | 'job'

/** True when the daemon's own tick stamped within `ms` (the background job then only has to fall back). */
export function daemonTickedWithin(seeyouraiHome: string, ms: number, now: number = Date.now()): boolean {
  try {
    return now - statSync(join(machineWatchdogDir(seeyouraiHome), 'last_tick_daemon')).mtimeMs < ms
  } catch {
    return false
  }
}

/** Which of the two ticked in the last 5 minutes: 'both', one of them, or null when neither did. */
export function tickedBy(seeyouraiHome: string, now: number = Date.now()): 'both' | TickSource | null {
  const fresh = (by: TickSource) => {
    try {
      return now - statSync(join(machineWatchdogDir(seeyouraiHome), `last_tick_${by}`)).mtimeMs < TICK_STALE_MS
    } catch {
      return false
    }
  }
  const d = fresh('daemon')
  const j = fresh('job')
  return d && j ? 'both' : d ? 'daemon' : j ? 'job' : null
}
