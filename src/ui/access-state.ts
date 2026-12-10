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
  /** This is the computer itself (a first PIN can be set here with no sign-in). */
  atComputer: boolean
  remoteSignIn?: { pin: boolean; password: boolean }
}

/** Until /api/access answers: every page shown, as before; no unlock, no sign out. */
export const ACCESS_UNKNOWN: AccessState = { loaded: false, scope: 'owner', owner: true, session: false, pin: false, password: false, passkeys: 0, atComputer: false }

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
    atComputer: b.atComputer === true,
    ...(rs ? { remoteSignIn: { pin: rs.pin === true, password: rs.password === true } } : {}),
  }
}

/** "It's me: unlock full access": whenever this browser is not the owner right now. */
export const showUnlock = (a: AccessState): boolean => a.loaded && !a.owner

/** Sign out: whenever there is a session to end. */
export const showSignOut = (a: AccessState): boolean => a.loaded && a.session

export const UNLOCK_LABEL = "It's me: unlock full access"

/**
 * The PIN box on the Access page: "set" when none exists (the owner's browser, or the computer itself), "change"
 * when there is one and this is the owner, and "wait" for anyone else (sign in as owner, or go to the computer).
 */
export type PinOffer = 'set' | 'change' | 'wait'
export function pinOffer(a: { owner: boolean; pin: boolean; atComputer?: boolean; passkeys: number; password: boolean }): PinOffer {
  if (a.pin) return a.owner ? 'change' : 'wait'
  // None yet: here at the computer with nothing set up, or the owner's browser.
  if (a.owner || (a.atComputer && a.passkeys === 0 && !a.password)) return 'set'
  return 'wait'
}

/** The "Require sign-in" switch: on already, blocked until a way in exists, or ready. */
export function requireSwitch(a: { signIn: 'off' | 'watch' | 'on'; pin: boolean; password: boolean; passkeys: number }): 'on' | 'needs-pin' | 'ready' {
  if (a.signIn === 'on') return 'on'
  return a.pin || a.password || a.passkeys > 0 ? 'ready' : 'needs-pin'
}
