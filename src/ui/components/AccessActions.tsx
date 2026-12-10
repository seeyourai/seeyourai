// At the foot of the menu: "It's me: unlock full access" whenever this browser is not the owner right now (a sign-in
// that is too old, a lower level, or none), and Sign out whenever it holds a session. Unlock opens the same sign-in
// sheet a refused action opens (passkey or Touch ID here, PIN, password: what this computer has), and on success
// the whole menu comes back without a reload (ACCESS_CHANGED).

import { api } from '../api.ts'
import { showSignOut, showUnlock, UNLOCK_LABEL } from '../access-state.ts'
import { useAccess } from '../hooks.ts'
import { askOwnerSignIn, hasOwnerSignInHost, pageIsLocal, refusalFromAccess } from '../owner-signin.ts'
import { Button } from './ui/button.tsx'

const ROW = 'h-10 w-full justify-start gap-3 rounded-lg px-3 text-[14px]'

export function AccessActions({ onPick }: { onPick?: () => void }) {
  const a = useAccess()
  if (!showUnlock(a) && !showSignOut(a)) return null
  const unlock = () => {
    onPick?.()
    const here = `${location.pathname}${location.search}`
    if (!hasOwnerSignInHost()) { location.href = `/login?next=${encodeURIComponent(here)}&confirm=1`; return }
    void askOwnerSignIn(refusalFromAccess(a, 'unlock full access', pageIsLocal(location.hostname)))
  }
  const signOut = () => {
    onPick?.()
    api.logout().catch(() => {}).finally(() => { try { location.href = '/login' } catch { /* */ } })
  }
  return (
    <div className="flex flex-col gap-1 p-2" data-testid="access-actions">
      {showUnlock(a) && (
        <Button type="button" variant="outline" className={ROW} onClick={unlock} data-testid="access-unlock">
          <span aria-hidden className="w-[22px] flex-none text-center">🔓</span>
          <span className="min-w-0 flex-1 text-left group-data-[collapsible=icon]:hidden">{UNLOCK_LABEL}</span>
        </Button>
      )}
      {showSignOut(a) && (
        <Button type="button" variant="ghost" className={ROW} onClick={signOut} data-testid="access-signout">
          <span aria-hidden className="w-[22px] flex-none text-center">🔒</span>
          <span className="min-w-0 flex-1 text-left group-data-[collapsible=icon]:hidden">Sign out</span>
        </Button>
      )}
    </div>
  )
}
