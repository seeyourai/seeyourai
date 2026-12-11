// "Account", one quiet row in the Other section (sidebar and phone menu): its line says how this browser is signed in,
// and opening it shows "Unlock owner actions" (only when not Owner right now: the same sheet a refused action opens)
// and "Sign out" (only when there is a session). Refusals still open the sheet by themselves (owner-signin.ts).

import { useState } from 'react'
import { api } from '../api.ts'
import { accountLine, showSignOut, showUnlock, UNLOCK_LABEL } from '../access-state.ts'
import { useAccess } from '../hooks.ts'
import { askOwnerSignIn, hasOwnerSignInHost, pageIsLocal, refusalFromAccess } from '../owner-signin.ts'
import { Button } from './ui/button.tsx'

export function AccountItem({ onPick, variant }: { onPick?: () => void; variant: 'sidebar' | 'menu' }) {
  const a = useAccess()
  const [open, setOpen] = useState(false)
  const local = typeof location !== 'undefined' && pageIsLocal(location.hostname)
  const line = accountLine({ ...a, local })
  const unlock = () => {
    onPick?.()
    const here = `${location.pathname}${location.search}`
    if (!hasOwnerSignInHost()) { location.href = `/login?next=${encodeURIComponent(here)}&confirm=1`; return }
    void askOwnerSignIn(refusalFromAccess(a, 'unlock owner actions', local))
  }
  const signOut = () => {
    onPick?.()
    api.logout().catch(() => {}).finally(() => { try { location.href = '/login' } catch { /* */ } })
  }
  const row = variant === 'menu'
    ? 'menu-i h-11 w-full justify-start gap-3 rounded-lg px-3 text-[15px] hover:bg-muted'
    : 'h-10 w-full justify-start gap-3 rounded-lg px-2 text-[14px] text-dim hover:bg-sidebar-accent group-data-[collapsible=icon]:size-11 group-data-[collapsible=icon]:justify-center'
  return (
    <div data-testid="account-item">
      <Button type="button" variant="ghost" className={row} aria-expanded={open} onClick={() => setOpen(o => !o)} data-testid="account-toggle" title="Account">
        <span aria-hidden className={`${variant === 'sidebar' ? 'w-10' : 'w-[22px]'} flex-none text-center group-data-[collapsible=icon]:w-auto`}>👤</span>
        <span className="flex min-w-0 flex-1 flex-col text-left group-data-[collapsible=icon]:hidden">
          <span>Account</span>
          {line && <span className="truncate text-[12px] font-normal text-faint" data-testid="account-line">{line}</span>}
        </span>
      </Button>
      {open && (
        <div className="flex flex-col gap-0.5 pb-1 pl-10 group-data-[collapsible=icon]:hidden" data-testid="account-menu">
          {showUnlock(a) && <Button type="button" variant="ghost" size="sm" className="h-9 justify-start text-[13px]" onClick={unlock} data-testid="access-unlock">{UNLOCK_LABEL}</Button>}
          {showSignOut(a) && <Button type="button" variant="ghost" size="sm" className="h-9 justify-start text-[13px]" onClick={signOut} data-testid="access-signout">Sign out</Button>}
          {!showUnlock(a) && !showSignOut(a) && <span className="px-3 py-1 text-[12px] text-faint">Nothing to change here.</span>}
        </div>
      )}
    </div>
  )
}
