// The page side of read-report.ts: when the person uses the page, how it is sent, and this browser's own notifications of what
// was read (sw.js shows them), here or on another device.

import { useEffect } from 'react'
import { THREAD } from '../../packages/talk-sdk/src/browser/conversation.ts'
import type { ReadMark } from '../notifications/view.ts'
import { api, ApiError } from './api.ts'
import { createReadReporter, isRead, type ReadReporter } from './read-report.ts'
import { onResume } from './resume.ts'
import { useBots } from './useBotList.ts'
import { useAllClones } from './useClones.ts'

let reporter: ReadReporter | null = null

/** The page's one reporter, listening for the person from its first use on. */
export function readReport(): ReadReporter {
  if (reporter) return reporter
  const r = reporter = createReadReporter({
    now: () => performance.now(),
    post: async marks => {
      try {
        void closeRead((await api.markRead(marks.map(({ bot, thread, id }) => ({ bot, thread, id })))).marks)
        return true
      } catch (e) {
        // A refusal (an older server, a device that may not) stays one; a dashboard that did not answer is asked again.
        return e instanceof ApiError && e.status >= 400 && e.status < 500
      }
    },
  })
  if (typeof window === 'undefined') return r
  const used = () => r.used()
  for (const t of ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const) window.addEventListener(t, used, { capture: true, passive: true })
  // A browser also reports a "move" when the page changes under a still pointer: only one that went somewhere counts.
  let at = ''
  window.addEventListener('pointermove', e => { const to = `${e.screenX},${e.screenY}`; if (at && to !== at) used(); at = to }, { capture: true, passive: true })
  document.addEventListener('visibilitychange', () => { if (!document.hidden) used() })
  onResume(used)
  // Opening the page is using it; a page that reloaded itself (an update) says nothing of a person.
  const nav = performance.getEntriesByType?.('navigation')[0] as PerformanceNavigationTiming | undefined
  if (!document.hidden && nav?.type === 'navigate' && performance.now() < 60_000) used()
  return r
}

/** Take away this browser's notifications of messages these marks cover. */
export async function closeRead(marks: readonly ReadMark[]): Promise<void> {
  if (!marks.length || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return
  try {
    const open = (await (await navigator.serviceWorker.getRegistration('/'))?.getNotifications()) ?? []
    for (const n of open) if (isRead(n.data, marks)) n.close()
  } catch { /* they stay */ }
}

/** Mount once: when the lists say something was read on another device, its notification here goes too. */
export function useCloseRead(): void {
  const bots = useBots().data?.bots
  const clones = useAllClones().data?.instances
  const marks = [
    ...(bots ?? []).flatMap(b => (b.read ? [{ bot: b.bot, thread: THREAD, ...b.read }] : [])),
    ...(clones ?? []).flatMap(c => (c.read ? [{ bot: c.agent, thread: c.thread, ...c.read }] : [])),
  ]
  const key = marks.map(m => m.id).join(',')
  useEffect(() => { void closeRead(marks) }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
}
