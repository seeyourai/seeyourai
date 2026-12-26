// Whether the computer that serves the dashboard can be reached, for every page. Every read reports
// here (api.ts), and a check of its own asks a cheap path, so a page that is still loading learns it
// too. One slow answer is not enough: the computer counts as unreachable only when two asks got
// nothing, the second sent while the first had long been waiting (or had failed), and no other read
// was answered meanwhile. DOM-free: the probe, the clock, the timers and the store are passed in.

export interface ReachState {
  down: boolean
  /** Something was answered since this page opened: what it shows was really read. */
  seen: boolean
  /** When it last answered (ms), kept on this device; null: not known. */
  lastAt: number | null
  /** Being asked again right now, while down. */
  trying: boolean
}

export interface ReachDeps {
  /** Ask the computer; true when it answered within `ms`. */
  probe: (ms: number) => Promise<boolean>
  now: () => number
  setTimeout: (fn: () => void, ms: number) => unknown
  clearTimeout: (handle: unknown) => void
  store: { get(key: string): string | null; set(key: string, value: string): void }
  /** The page is out of sight: no asking again until it is shown. */
  hidden: () => boolean
  /** It answers again after being unreachable. */
  onBack: () => void
}

/** A check gives its answer within this. */
export const REACH_MS = 10_000
/** When the second ask goes: after this long with no answer, or this long after the first failed. */
export const SECOND_ASK_MS = 5_000
export const SECOND_AFTER_FAIL_MS = 2_000
/** How often an unreachable computer is asked again. */
export const AGAIN_MS = 3_000
export const LAST_KEY = 'sya:last-reached'
const KEEP_EVERY_MS = 15_000

export function createReach(d: ReachDeps) {
  const stored = Number(d.store.get(LAST_KEY))
  let state: ReachState = { down: false, seen: false, lastAt: stored > 0 ? stored : null, trying: false }
  let keptAt = 0
  /** Which check is current: an answer from anywhere ends it. */
  let round = 0
  let checking = false
  let again: unknown = null
  let second: unknown = null
  const listeners = new Set<() => void>()
  const set = (next: Partial<ReachState>) => {
    state = { ...state, ...next }
    for (const l of [...listeners]) l()
  }
  const clear = () => {
    if (again !== null) d.clearTimeout(again)
    if (second !== null) d.clearTimeout(second)
    again = second = null
  }

  function answered(): void {
    const now = d.now()
    const wasDown = state.down
    round++
    checking = false
    clear()
    if (now - keptAt >= KEEP_EVERY_MS || wasDown) { keptAt = now; d.store.set(LAST_KEY, String(now)) }
    // Nothing is drawn differently by a later time while it answers, so no one is told of it.
    if (!wasDown && state.seen) { state = { ...state, lastAt: now }; return }
    set({ down: false, seen: true, trying: false, lastAt: now })
    if (wasDown) d.onBack()
  }

  /** Ask an unreachable computer once more. */
  function ask(): void {
    if (checking) return
    clear()
    checking = true
    const mine = round
    set({ trying: true })
    void d.probe(REACH_MS).then(ok => {
      if (mine !== round) return
      if (ok) return answered()
      checking = false
      set({ trying: false })
      later()
    })
  }
  function later(): void {
    again = d.setTimeout(() => { again = null; if (d.hidden()) later(); else ask() }, AGAIN_MS)
  }

  /** While it counts as reachable: find out whether it still is. */
  function check(): void {
    if (checking || state.down) return
    checking = true
    const mine = round
    const began = d.now()
    let sent = false
    let failed = 0
    const send = (ms: number) => {
      void d.probe(ms).then(ok => {
        if (mine !== round) return
        if (ok) return answered()
        if (++failed === 2) {
          checking = false
          clear()
          set({ down: true })
          later()
        } else if (!sent) {
          if (second !== null) d.clearTimeout(second)
          second = d.setTimeout(sendSecond, SECOND_AFTER_FAIL_MS)
        }
      })
    }
    const sendSecond = () => {
      if (sent || mine !== round) return
      sent = true
      second = null
      send(Math.max(SECOND_ASK_MS, REACH_MS - (d.now() - began)))
    }
    second = d.setTimeout(sendSecond, SECOND_ASK_MS)
    send(REACH_MS)
  }

  return {
    get: () => state,
    subscribe(listener: () => void): () => void {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    answered,
    /** A read got no answer. */
    failed: check,
    check,
    /** The person asked, or the device says its network or the app is back. */
    tryNow: () => (state.down ? ask() : check()),
  }
}

export type Reach = ReturnType<typeof createReach>

/** "3:42 PM", "yesterday at 3:42 PM", "Dec 20 at 3:42 PM". */
export function reachedWhen(at: number, now: number): string {
  const t = new Date(at)
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const days = Math.round((day(new Date(now)) - day(t)) / 86_400_000)
  const time = t.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
  if (days <= 0) return time
  if (days === 1) return `yesterday at ${time}`
  return `${t.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} at ${time}`
}
