// The page's one reach (reach.ts), wired to the browser. Until startReach() runs, reads that report
// to it change nothing (a test, a page drawn to a string).

import { useSyncExternalStore } from 'react'
import { createReach, type Reach, type ReachState } from './reach.ts'
import { fetchWithin } from './fetch-deadline.ts'
import { RESUME_EVENT } from './resume.ts'
import { ACCESS_CHANGED } from './access-state.ts'

/** A proxy in front of a dashboard that is not there answers with these. */
export const noDashboard = (status: number): boolean => status === 502 || status === 504

let reach: Reach | null = null
const IDLE: ReachState = { down: false, seen: false, lastAt: null, trying: false }

export const reportAnswer = (status: number): void => { if (noDashboard(status)) reach?.failed(); else reach?.answered() }
export const reportNoAnswer = (): void => { reach?.failed() }
export const tryReach = (): void => { reach?.tryNow() }

export function useReach(): ReachState {
  return useSyncExternalStore(l => reach?.subscribe(l) ?? (() => {}), () => reach?.get() ?? IDLE, () => IDLE)
}

/** For a test that draws a page: the reach it reads. */
export function useThisReach(r: Reach | null): void { reach = r }

export function startReach(): void {
  if (reach) return
  reach = createReach({
    probe: ms => fetchWithin((u, i) => fetch(u, i), '/healthz', { cache: 'no-store' }, ms)
      // The body is read too: left unread, the request stays open for as long as the page does.
      .then(async r => { await r.arrayBuffer().catch(() => {}); return !noDashboard(r.status) }, () => false),
    now: () => Date.now(),
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: h => clearTimeout(h as ReturnType<typeof setTimeout>),
    store: {
      get: k => { try { return localStorage.getItem(k) } catch { return null } },
      set: (k, v) => { try { localStorage.setItem(k, v) } catch { /* private mode */ } },
    },
    hidden: () => document.hidden,
    // Everything that holds data reads again, as when the app comes back to the front.
    onBack: () => {
      document.dispatchEvent(new Event(RESUME_EVENT))
      window.dispatchEvent(new Event(ACCESS_CHANGED))
    },
  })
  const again = () => { if (!document.hidden) reach?.tryNow() }
  addEventListener('online', again)
  addEventListener('offline', again)
  document.addEventListener(RESUME_EVENT, again)
  document.addEventListener('visibilitychange', again)
  reach.check()
}
