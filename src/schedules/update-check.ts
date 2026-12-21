// After an update has restarted the dashboard, wait for one real tick before saying schedules run.
// Replacing the program file once made launchd refuse the every-minute job, and every schedule stopped
// while the update log said a clean "updated". The wait only READS the tick stamps (core/clock-stamp.ts); it
// takes no lock and starts no tick, so it cannot block the tick it waits for. It never fails or rolls
// back an update: the result is one line, a warning when no tick came.
//
// Everything outside the process (clock, sleep, stamps, the job, launchctl) is a parameter.

import { pidAlive } from '../lib/core/proc.ts'
import type { InstalledTick } from '../service/index.ts'

/** How long to wait for a tick after the restart, and for one more after the job was loaded again. */
export const TICK_WAIT_MS = 150_000
export const TICK_WAIT_AFTER_RELOAD_MS = 75_000
const POLL_MS = 3_000

export interface ScheduleCheckDeps {
  /** When the last tick ran (ms since epoch), or null (ops-alert lastTickAt). */
  lastTickAt: () => number | null
  /** Whose every-minute job is installed here (background-watch installedTickServes). */
  installed: () => Promise<InstalledTick>
  /** Load the job again; returns what it did. Absent: nothing is loaded again (the daemon runs schedules; no job is written any more). */
  reload?: () => Promise<string>
  now?: () => number
  sleep?: (ms: number) => Promise<void>
  /** This update runs inside a tick (SEEYOURAI_IN_TICK): that tick stamps only when it ends, after this. */
  inTick?: boolean
  /** Did a tick stamp in the last 5 minutes when the update began (ops-alert tickIsRunning)? */
  wasRunning: boolean
  waitMs?: number
  waitAfterReloadMs?: number
}

export interface ScheduleCheck {
  /** `since`: when the dashboard was healthy again. `daemon`: it was restarted, so the daemon ticks. */
  confirm(since: number, daemon: boolean, say?: (line: string) => void): Promise<ScheduleResult | null>
}

/** `line` is printed; `warn` when schedules are not running. */
export interface ScheduleResult { line: string; warn: boolean }

export const SCHEDULES_NOT_RUNNING_FIX = 'To fix it: seeyourai background on'

/** Was this run started by a tick that is still going? `pid` is SEEYOURAI_IN_TICK; a tick that ended no longer counts. */
export function insideTick(pid: string | undefined, alive: (pid: number) => boolean = pidAlive): boolean {
  return /^[1-9]\d*$/.test(pid ?? '') && alive(Number(pid))
}

export function scheduleCheck(d: ScheduleCheckDeps): ScheduleCheck {
  const now = d.now ?? Date.now
  const sleep = d.sleep ?? (ms => new Promise<void>(r => setTimeout(r, ms)))
  const fresh = (since: number): boolean => { const at = d.lastTickAt(); return at !== null && at > since }
  const waitFor = async (since: number, ms: number): Promise<boolean> => {
    const end = now() + ms
    for (;;) {
      if (fresh(since)) return true
      if (now() >= end) return false
      await sleep(Math.min(POLL_MS, Math.max(1, end - now())))
    }
  }
  return {
    async confirm(since, daemon, say) {
      // Skipped: running inside a tick (waiting would only wait for ourselves), or schedules were not running before.
      if (d.inTick || !d.wasRunning) return null
      if (fresh(since)) return { line: 'Schedules are running.', warn: false }
      const job = await d.installed().catch((): InstalledTick => 'none')
      if (!daemon && job === 'none') return null
      const waited = Math.round((d.waitMs ?? TICK_WAIT_MS) / 1000)
      say?.(`waiting up to ${waited} s for one tick…`)
      if (await waitFor(since, d.waitMs ?? TICK_WAIT_MS)) return { line: 'Schedules are running.', warn: false }
      let reloaded = false
      // Only this home's own job is loaded again, never another home's.
      if (job === 'this' && d.reload) {
        reloaded = await d.reload().then(() => true, () => false)
        if (reloaded && await waitFor(since, d.waitAfterReloadMs ?? TICK_WAIT_AFTER_RELOAD_MS)) return { line: 'Schedules are running (the background job was loaded again).', warn: false }
      }
      return { line: `WARNING: schedules are not running: no tick came in ${waited} s after the restart${reloaded ? ', or in the time after loading the background job again' : ''}. The update itself is done. ${SCHEDULES_NOT_RUNNING_FIX}`, warn: true }
    },
  }
}
