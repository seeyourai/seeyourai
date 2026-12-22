// "Updated to vX · Reload": shown when the daemon this page was loaded from now reports a newer version
// (page-heal.ts decides). Non-blocking, one button. The page reloads itself only when it has been left
// alone for a minute with nothing typed (a reload clears unsent drafts, which live in memory).

import { readOnce } from '../api.ts'
import { useEffect, useRef, useState } from 'react'
import { chatDrafts } from '../chat-drafts.ts'
import { onResume } from '../resume.ts'
import { unsavedWords } from '../leave-guard.ts'
import { canAutoReload, healthVersion, noVersionYet, seeVersion, updatedLine, type VersionState } from '../page-heal.ts'
import { Button } from '@/components/ui/button'

const CHECK_MS = 30_000

/** A text field with focus that holds text. */
export const typingNow = (): boolean => {
  const a = document.activeElement as HTMLInputElement | HTMLTextAreaElement | null
  return !!a && (a.tagName === 'TEXTAREA' || a.tagName === 'INPUT') && typeof a.value === 'string' && a.value.trim() !== ''
}

export function UpdateBanner() {
  const [state, setState] = useState<VersionState>(noVersionYet)
  const stateRef = useRef(state)
  const lastUse = useRef(Date.now())

  useEffect(() => {
    let live = true
    const check = (force = false) => {
      if (document.hidden && !force) return
      readOnce('/healthz')
        .then(r => (r.ok ? r.json() : null))
        .then(j => { if (live) { stateRef.current = seeVersion(stateRef.current, healthVersion(j)); setState(stateRef.current) } }, () => { /* the next check tries again */ })
    }
    const used = () => { lastUse.current = Date.now() }
    const events = ['pointerdown', 'keydown', 'touchstart', 'wheel', 'scroll'] as const
    for (const e of events) window.addEventListener(e, used, { passive: true, capture: true })
    const onEvent = () => check()
    const offResume = onResume(() => check(true)) // the app came back to the front: ask now, even if the page still thinks it is hidden
    document.addEventListener('visibilitychange', onEvent)
    window.addEventListener('online', onEvent)
    window.addEventListener('pageshow', onEvent)
    check()
    const timer = setInterval(() => {
      check()
      if (stateRef.current.updatedTo && canAutoReload({ idleMs: Date.now() - lastUse.current, draft: chatDrafts.any() || unsavedWords(), typing: typingNow() })) window.location.reload()
    }, CHECK_MS)
    return () => {
      live = false
      clearInterval(timer)
      for (const e of events) window.removeEventListener(e, used, { capture: true })
      offResume()
      document.removeEventListener('visibilitychange', onEvent)
      window.removeEventListener('online', onEvent)
      window.removeEventListener('pageshow', onEvent)
    }
  }, [])

  if (!state.updatedTo) return null
  return (
    <div className="flex items-center gap-2 min-h-11 mx-3 mt-2 mb-2 py-1.5 pl-3 pr-1.5 rounded-card border border-line-soft bg-surface text-sm" role="status" data-testid="update-banner">
      <span className="flex-1 min-w-0 text-fg [overflow-wrap:anywhere]">{updatedLine(state.updatedTo)}</span>
      <Button type="button" variant="quiet" className="flex-none" onClick={() => window.location.reload()} data-testid="update-reload">Reload</Button>
    </div>
  )
}
