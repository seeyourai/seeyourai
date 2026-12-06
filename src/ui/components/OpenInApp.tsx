// The "Open in app" bar (ui/open-in-app.ts decides): one slim row under the header in an Android phone
// browser, with a plain link to the app's own address and a × that hides it for 30 days. It never
// redirects by itself and does not look for the app: if it is not installed, the tap does nothing.

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { currentSurface } from '../surface.ts'
import { OPEN_IN_APP_KEY, openInAppHref, showOpenInApp } from '../open-in-app.ts'

const read = (): string | null => { try { return localStorage.getItem(OPEN_IN_APP_KEY) } catch { return null } }

/** The bar's markup, from what it is told (the page's facts are gathered by OpenInAppBar). */
export function OpenInAppRow({ href, onDismiss }: { href: string; onDismiss: () => void }) {
  return (
    <div className="flex items-center gap-2 min-h-11 mt-2 mb-3 py-1.5 pl-3 pr-0.5 rounded-card border border-line-soft bg-surface text-[13px]" data-testid="open-in-app">
      <span aria-hidden>📱</span>
      <span className="flex-1 min-w-0 text-dim [overflow-wrap:anywhere]">Open this page in the app</span>
      <Button asChild variant="quiet" size="sm" className="flex-none"><a href={href} data-testid="open-in-app-link">Open in app</a></Button>
      <button type="button" className="flex-none w-11 min-h-11 border-0 bg-[transparent] cursor-pointer text-dim text-[16px]" aria-label="Hide “Open in app” for now" title="Hide this" onClick={onDismiss}>×</button>
    </div>
  )
}

export function OpenInAppBar() {
  const [dismissedAt, setDismissedAt] = useState<string | null>(read)
  const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent
  const href = typeof location === 'undefined' ? null : openInAppHref(location.href)
  if (!href || !showOpenInApp({ surface: currentSurface(), userAgent: ua, dismissedAt, now: Date.now() })) return null
  const dismiss = () => {
    const t = String(Date.now())
    try { localStorage.setItem(OPEN_IN_APP_KEY, t) } catch { /* not remembered */ }
    setDismissedAt(t)
  }
  return <OpenInAppRow href={href} onDismiss={dismiss} />
}
