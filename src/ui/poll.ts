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
}

const realTimers: PollTimers = {
  setInterval: (fn, ms) => setInterval(fn, ms),
  clearInterval: h => clearInterval(h as ReturnType<typeof setInterval>),
}

/** Start polling; returns stop. `everyMs <= 0` runs once. With no `page` (no document), it
 *  polls as if always visible. */
export function startPolling(run: () => void, everyMs: number, page?: PollPage, timers: PollTimers = realTimers): () => void {
  if (everyMs <= 0) {
    run()
    return () => {}
  }
  let timer: unknown = null
  const resume = () => {
    if (timer !== null) return
    run()
    timer = timers.setInterval(run, everyMs)
  }
  const pause = () => {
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
    page?.removeEventListener('visibilitychange', onVisibility)
    page?.removeEventListener(RESUME_EVENT, onResumeEvent)
    pause()
  }
}
