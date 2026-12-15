// The "Open in app" bar (ui/open-in-app.ts decides): one slim row under the header in an Android phone
// browser, with a plain link to the app's own address and a × that hides it for 30 days. It never
// redirects by itself and does not look for the app: if it is not installed, the tap does nothing.

import { SmartphoneIcon } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { currentSurface } from '../surface.ts'
import { OPEN_IN_APP_KEY, openInAppHref, showOpenInApp } from '../open-in-app.ts'

const read = (): string | null => { try { return localStorage.getItem(OPEN_IN_APP_KEY) } catch { return null } }

/** The bar's markup, from what it is told (the page's facts are gathered by OpenInAppBar). */
export function OpenInAppRow({ href, onDismiss }: { href: string; onDismiss: () => void }) {
  return (
    <div className="flex items-center gap-2 min-h-11 mt-2 mb-3 py-1.5 pl-3 pr-0.5 rounded-card border border-line-soft bg-surface text-sm" data-testid="open-in-app">
      <SmartphoneIcon aria-hidden className="size-4 flex-none text-dim" />
      <span className="flex-1 min-w-0 text-dim [overflow-wrap:anywhere]">Open this page in the app</span>
      <Button asChild variant="quiet" size="sm" className="flex-none"><a href={href} data-testid="open-in-app-link">Open in app</a></Button>
      <Button type="button" variant="ghost" size="icon-lg" className="flex-none text-base" aria-label="Hide “Open in app” for now" title="Hide this" onClick={onDismiss}>×</Button>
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
