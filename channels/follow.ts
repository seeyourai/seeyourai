/**
 * How a channel server keeps watch: on the folder its messages land in, and on the
 * session that started it. Shared by the web, mail and scheduler servers.
 *
 * Both run on timers, and each timer can be set from the environment, so that a test can
 * run a real server without waiting out a production interval (the tests wait on what the
 * server says, never on the clock):
 *   CHANNEL_SWEEP_MS         the fallback sweep of the folder (default 15 s)
 *   CHANNEL_ORPHAN_CHECK_MS  how often it checks that its session is still there (default 5 s)
 */
import { watch as fsWatch } from 'fs'

const ms = (v: string | undefined, fallback: number) => (Number(v) > 0 ? Number(v) : fallback)

/** The fallback sweep for missed watch events. */
export const SWEEP_MS = ms(process.env.CHANNEL_SWEEP_MS, 15_000)
/** How often a server checks that its session is still there. */
export const ORPHAN_CHECK_MS = ms(process.env.CHANNEL_ORPHAN_CHECK_MS, 5_000)
/** Events that come together (a write, then its rename) make one drain. */
export const DEBOUNCE_MS = 50

export interface FollowDeps {
  watch?: (dir: string, onChange: () => void) => unknown
  setTimeout?: (fn: () => void, ms: number) => unknown
  setInterval?: (fn: () => void, ms: number) => unknown
  sweepMs?: number
}

const unref = (t: unknown) => (t as { unref?: () => void } | null)?.unref?.()

/**
 * Call `drain` whenever something lands in `dir`: on an fs.watch event (debounced), and on
 * a slow sweep, which is what delivers a file whose event was lost (it happens on a loaded
 * Linux box, and to a watch that macOS has only just started).
 *
 * The watch is in place when this returns, so a caller's first drain must come AFTER it: a
 * file that lands between a drain and a watch started later is seen by neither, and waits
 * for the sweep.
 */
export function followDir(dir: string, drain: () => void, say: (s: string) => void, d: FollowDeps = {}): void {
  const later = d.setTimeout ?? setTimeout
  let pending = false
  const soon = () => {
    if (pending) return
    pending = true
    later(() => {
      pending = false
      drain()
    }, DEBOUNCE_MS)
  }
  try {
    ;(d.watch ?? ((p, f) => fsWatch(p, f)))(dir, soon)
  } catch (e) {
    say(`fs.watch failed (${e}); relying on the fallback sweep`)
  }
  unref((d.setInterval ?? setInterval)(drain, d.sweepMs ?? SWEEP_MS))
}

/**
 * Exit once the session that started this server is gone. A server can outlive its session,
 * reparented to launchd/init, and go on claiming messages for nobody (the orphaned mail
 * servers did). A changed parent pid means the session is gone.
 */
export function exitWhenOrphaned(say: (s: string) => void): void {
  const owner = process.ppid
  const check = () => {
    if (process.ppid === owner) return
    say(`its session ${owner} is gone (reparented to ${process.ppid}); exiting`)
    process.exit(0)
  }
  unref(setInterval(check, ORPHAN_CHECK_MS))
}
