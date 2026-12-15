// "This computer lets devices in without signing in": the Home profile's banner (access-banner.ts says
// what), with [Lock it down] and a confirm that never locks the owner out: no PIN yet = set one first;
// not signed in = sign in first; then the real question. Dismissed with ×, remembered in this browser.
// The Access page shows the same panel without the ×.

import { LockOpenIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { api, type AccessInfo } from '../api.ts'
import { askOwnerSignIn, pageIsLocal, refusalFromAccess } from '../owner-signin.ts'
import { BANNER_DISMISS_KEY, bannerLine, lockStep } from '../access-banner.ts'

const readDismissed = (): boolean => { try { return localStorage.getItem(BANNER_DISMISS_KEY) === '1' } catch { return false } }

export function useAccess(): { access: AccessInfo | null; setAccess: (a: AccessInfo) => void } {
  const [access, setAccess] = useState<AccessInfo | null>(null)
  useEffect(() => {
    let live = true
    api.access().then(a => { if (live) setAccess(a) }, () => { /* no banner */ })
    return () => { live = false }
  }, [])
  return { access, setAccess }
}

/** The banner, on Home. `dismissible` false (the Access page): no ×. */
export function AccessBanner({ access, onChanged, dismissible = true }: { access: AccessInfo | null; onChanged: (a: AccessInfo) => void; dismissible?: boolean }) {
  const [dismissed, setDismissed] = useState(dismissible ? readDismissed : () => false)
  const [open, setOpen] = useState(false)
  const line = bannerLine(access)
  if (!line || !access || dismissed) return null
  return (
    <div className="flex items-center gap-2 min-h-11 mb-3 py-1.5 pl-3 pr-0.5 rounded-card border border-warn/50 bg-surface text-sm" data-testid="access-banner" role="status">
      <LockOpenIcon aria-hidden className="size-4 flex-none text-warn" />
      <span className="flex-1 min-w-0 text-fg [overflow-wrap:anywhere]">{line}</span>
      <Button size="sm" className="flex-none" onClick={() => setOpen(true)} data-testid="lock-it-down">Lock it down</Button>
      {dismissible && (
        <Button type="button" variant="ghost" size="icon-lg" className="flex-none text-base" aria-label="Hide this" title="Hide this"
          onClick={() => { try { localStorage.setItem(BANNER_DISMISS_KEY, '1') } catch { /* not remembered */ } setDismissed(true) }}>×</Button>
      )}
      <LockConfirm access={access} open={open} onOpenChange={setOpen} onLocked={a => { setOpen(false); onChanged(a) }} onSignedIn={onChanged} />
    </div>
  )
}

export function LockConfirm({ access, open, onOpenChange, onLocked, onSignedIn }: { access: AccessInfo; open: boolean; onOpenChange: (o: boolean) => void; onLocked: (a: AccessInfo) => void; onSignedIn?: (a: AccessInfo) => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const step = lockStep(access)
  const lock = async () => {
    setBusy(true); setError(null)
    try { onLocked(await api.setProfile('locked')) } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  // Sign in here, on the spot, then ask again what the owner may now answer.
  const signInHere = async () => {
    onOpenChange(false)
    if (await askOwnerSignIn(refusalFromAccess(access, 'lock this computer down', pageIsLocal(location.hostname)))) {
      try { onSignedIn?.(await api.access()) } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    }
    onOpenChange(true)
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-testid="lock-confirm" data-step={step.kind}>
        <DialogHeader>
          <DialogTitle>{step.title}</DialogTitle>
          {step.kind === 'confirm'
            ? <DialogDescription asChild><ul className="list-disc pl-5 space-y-1 text-left">{step.body.map(b => <li key={b}>{b}</li>)}</ul></DialogDescription>
            : <DialogDescription>{step.body}</DialogDescription>}
        </DialogHeader>
        {step.kind === 'set-pin' && <code className="block rounded-md bg-muted px-3 py-2 text-sm">{step.command}</code>}
        {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>{step.kind === 'confirm' ? 'Not now' : 'Close'}</Button>
          {step.kind === 'sign-in' && <Button onClick={() => void signInHere()} data-testid="lock-sign-in">Sign in</Button>}
          {step.kind === 'confirm' && <Button onClick={() => void lock()} disabled={busy} data-testid="confirm-lock">Lock it down</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
