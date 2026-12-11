// When a dashboard view polls: now, then every N ms, but only while the page is visible. A
// hidden tab polls nothing, and showing it again polls at once and restarts the interval, so
// a dashboard left open in the background costs the daemon nothing. DOM-free on purpose (the
// page and the timers are passed in), so it is testable without a browser.

import { RESUME_EVENT } from './resume.ts'

/** The slice of `document` this needs. */
export interface PollPage {
  readonly hidden: boolean
  addEventListener(type: 'visibilitychange' | typeof RESUME_EVENT, fn: () => void): void
  removeEventListener(type: 'visibilitychange' | typeof RESUME_EVENT, fn: () => void): void
}

export interface PollTimers {
  setInterval(fn: () => void, ms: number): unknown
  clearInterval(handle: unknown): void
  /** Only needed when `run` can report a failure (retry after a failed read). */
  setTimeout?(fn: () => void, ms: number): unknown
  clearTimeout?(handle: unknown): void
}

/** Waits before each retry after a failed read: 2 s, 5 s, 10 s, then 30 s for every try after. */
export const RETRY_MS = [2_000, 5_000, 10_000, 30_000] as const

/** The wait before retry number `failures` (1 = the first retry after one failure). */
export function retryDelay(failures: number): number {
  return RETRY_MS[Math.min(Math.max(failures, 1), RETRY_MS.length) - 1]!
}

const realTimers: PollTimers = {
  setInterval: (fn, ms) => setInterval(fn, ms),
  clearInterval: h => clearInterval(h as ReturnType<typeof setInterval>),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: h => clearTimeout(h as ReturnType<typeof setTimeout>),
}

/** Start polling; returns stop. `everyMs <= 0` runs once. With no `page` (no document), it
 *  polls as if always visible. `run` may return a promise of `false` when the read failed: the
 *  next try then comes after a short, growing wait (retryDelay) instead of the full interval,
 *  until a read works. Showing the page again always tries at once. A `run` that returns a
 *  promise is not run again until it settles: a slow dashboard is not asked again behind itself,
 *  so its load does not pile up, and a phone does not hold a stack of open requests. */
export function startPolling(run: () => unknown, everyMs: number, page?: PollPage, timers: PollTimers = realTimers): () => void {
  let failures = 0
  let retry: unknown = null
  let stopped = false
  let busy = false
  const clearRetry = () => {
    if (retry !== null) timers.clearTimeout?.(retry)
    retry = null
  }
  const attempt = () => {
    if (busy) return
    clearRetry()
    const r = run() as Promise<boolean | void> | undefined
    if (!r || typeof r.then !== 'function') return
    busy = true
    void r.then(ok => {
      busy = false
      if (stopped) return
      if (ok === false) {
        failures++
        if (page?.hidden || !timers.setTimeout) return // a hidden tab waits until it is shown
        clearRetry()
        retry = timers.setTimeout(attempt, retryDelay(failures))
      } else {
        failures = 0
        clearRetry()
      }
    }, () => { busy = false })
  }
  if (everyMs <= 0) {
    attempt()
    return () => { stopped = true; clearRetry() }
  }
  let timer: unknown = null
  const resume = () => {
    if (timer !== null) return
    attempt()
    timer = timers.setInterval(attempt, everyMs)
  }
  const pause = () => {
    clearRetry()
    if (timer === null) return
    timers.clearInterval(timer)
    timer = null
  }
  const onVisibility = () => (page?.hidden ? pause() : resume())
  // The app came back to the front: poll now and start the interval over, whatever the page believes
  // about its own visibility.
  const onResumeEvent = () => { pause(); resume() }
  page?.addEventListener('visibilitychange', onVisibility)
  page?.addEventListener(RESUME_EVENT, onResumeEvent)
  onVisibility() // a view mounted in a hidden tab waits until it is shown
  return () => {
    stopped = true
    page?.removeEventListener('visibilitychange', onVisibility)
    page?.removeEventListener(RESUME_EVENT, onResumeEvent)
    pause()
  }
}
