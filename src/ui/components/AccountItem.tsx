// "Account", one quiet row in the Other section (sidebar and phone menu): its line says how this browser is signed in,
// and its actions button shows "Unlock owner actions" (the same sheet a refused action opens)
// and "Sign out" (only when there is a session). Refusals still open the sheet by themselves (owner-signin.ts).

import { useState } from 'react'
import { ChevronDownIcon, UserIcon } from 'lucide-react'
import { api } from '../api.ts'
import { accountLine, showSignOut, showUnlock, UNLOCK_LABEL } from '../access-state.ts'
import { useAccess } from '../hooks.ts'
import { askOwnerSignIn, hasOwnerSignInHost, pageIsLocal, refusalFromAccess } from '../owner-signin.ts'
import { Link } from './bot-parts.tsx'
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
    ? 'menu-i h-11 justify-start gap-3 rounded-lg px-3 text-lg hover:bg-muted'
    : 'h-10 justify-start gap-3 rounded-lg px-2 text-base text-dim hover:bg-sidebar-accent group-data-[collapsible=icon]:size-11 group-data-[collapsible=icon]:justify-center'
  const hasActions = showUnlock(a) || showSignOut(a)
  return (
    <div data-testid="account-item">
      <div className="flex items-center">
        <Button asChild variant="ghost" className={`min-w-0 flex-1 ${row}`}>
          <Link to="/access" aria-label="Account" title="Account">
            <span aria-hidden className={`${variant === 'sidebar' ? 'w-10' : 'w-[22px]'} flex flex-none justify-center group-data-[collapsible=icon]:w-auto`}><UserIcon className="size-4" /></span>
            <span className="flex min-w-0 flex-1 flex-col text-left group-data-[collapsible=icon]:hidden">
              <span>Account</span>
              {line && <span className="truncate text-xs font-normal text-faint" data-testid="account-line">{line}</span>}
            </span>
          </Link>
        </Button>
        {hasActions && (
          <Button type="button" variant="ghost" size="icon" className="size-11 shrink-0 group-data-[collapsible=icon]:hidden" aria-expanded={open} aria-label="Account actions" onClick={() => setOpen(o => !o)} data-testid="account-toggle">
            <ChevronDownIcon aria-hidden="true" />
          </Button>
        )}
      </div>
      {hasActions && open && (
        <div className="flex flex-col gap-0.5 pb-1 pl-10 group-data-[collapsible=icon]:hidden" data-testid="account-menu">
          {showUnlock(a) && <Button type="button" variant="ghost" size="sm" className="h-9 justify-start text-sm" onClick={unlock} data-testid="access-unlock">{UNLOCK_LABEL}</Button>}
          {showSignOut(a) && <Button type="button" variant="ghost" size="sm" className="h-9 justify-start text-sm" onClick={signOut} data-testid="access-signout">Sign out</Button>}
        </div>
      )}
    </div>
  )
}
