// What GET /api/access says about this browser, for the menu: the level it shows pages for, and the two things
// the person can always do about it: "It's me: unlock full access" (sign in again, in place) and Sign out.
// Pure and import-free, so the tests compile it. The hook is in hooks.ts.

export type Scope = 'owner' | 'full' | 'no-terminal' | 'chat'

export interface AccessState {
  /** False until /api/access answered: nothing is offered on a guess. */
  loaded: boolean
  scope: Scope
  /** This browser is the owner now (its sign-in is fresh enough for Owner actions). */
  owner: boolean
  /** This browser holds a session it can sign out of. */
  session: boolean
  pin: boolean
  password: boolean
  passkeys: number
  remoteSignIn?: { pin: boolean; password: boolean }
}

/** Until /api/access answers: every page shown, as before; no unlock, no sign out. */
export const ACCESS_UNKNOWN: AccessState = { loaded: false, scope: 'owner', owner: true, session: false, pin: false, password: false, passkeys: 0 }

/** Sent on window when a sign-in changed what this browser may do, so every reader asks again (no reload). */
export const ACCESS_CHANGED = 'sya:access-changed'

const isScope = (v: unknown): v is Scope => v === 'owner' || v === 'full' || v === 'no-terminal' || v === 'chat'

export function accessFrom(d: unknown): AccessState {
  if (typeof d !== 'object' || d === null) return ACCESS_UNKNOWN
  const b = d as Record<string, unknown>
  const rs = b.remoteSignIn as { pin?: unknown; password?: unknown } | undefined
  return {
    loaded: true,
    scope: isScope(b.scope) ? b.scope : 'full',
    owner: b.owner === true,
    session: b.session === true,
    pin: b.pin === true,
    password: b.password === true,
    passkeys: typeof b.passkeys === 'number' ? b.passkeys : 0,
    ...(rs ? { remoteSignIn: { pin: rs.pin === true, password: rs.password === true } } : {}),
  }
}

/** "It's me: unlock full access": whenever this browser is not the owner right now. */
export const showUnlock = (a: AccessState): boolean => a.loaded && !a.owner

/** Sign out: whenever there is a session to end. */
export const showSignOut = (a: AccessState): boolean => a.loaded && a.session

export const UNLOCK_LABEL = "It's me: unlock full access"
