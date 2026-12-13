// What GET /api/access says about this browser, for the menu: the level it shows pages for, and the two things
// the person can always do about it: "It's me: unlock full access" (sign in again, in place) and Sign out.
// Pure and import-free, so the tests compile it. The hook is in hooks.ts.

/** `member`: a device approved for a person (SYA-749): the messenger and nothing else. Derived by the server, never chosen. */
export type Scope = 'owner' | 'full' | 'no-terminal' | 'chat' | 'member'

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
  /** How this session signed in, as the daemon names it (PIN, passkey, ...). */
  signedInWith?: string
  /** This page is on the computer itself (loopback), for the line when there is no session. */
  local?: boolean
  /** A member session: whose it is. */
  person?: { id: string; name: string }
}

/** Until /api/access answers: every page shown, as before; no unlock, no sign out. */
export const ACCESS_UNKNOWN: AccessState = { loaded: false, scope: 'owner', owner: true, session: false, pin: false, password: false, passkeys: 0, atComputer: false }

/** Sent on window when a sign-in changed what this browser may do, so every reader asks again (no reload). */
export const ACCESS_CHANGED = 'sya:access-changed'

const isScope = (v: unknown): v is Scope => v === 'owner' || v === 'full' || v === 'no-terminal' || v === 'chat' || v === 'member'

export function accessFrom(d: unknown): AccessState {
  if (typeof d !== 'object' || d === null) return ACCESS_UNKNOWN
  const b = d as Record<string, unknown>
  const rs = b.remoteSignIn as { pin?: unknown; password?: unknown } | undefined
  const pr = b.person as { id?: unknown; name?: unknown } | undefined
  return {
    loaded: true,
    scope: isScope(b.scope) ? b.scope : 'full',
    owner: b.owner === true,
    session: b.session === true,
    pin: b.pin === true,
    password: b.password === true,
    passkeys: typeof b.passkeys === 'number' ? b.passkeys : 0,
    atComputer: b.atComputer === true,
    ...(pr && typeof pr.id === 'string' && typeof pr.name === 'string' ? { person: { id: pr.id, name: pr.name } } : {}),
    ...(typeof b.signedInWith === 'string' ? { signedInWith: b.signedInWith } : {}),
    ...(rs ? { remoteSignIn: { pin: rs.pin === true, password: rs.password === true } } : {}),
  }
}

/** The Account row's second line: how this browser is signed in. */
export function accountLine(a: AccessState): string {
  if (!a.loaded) return ''
  if (a.owner && a.session) return 'Owner'
  if (a.session) return a.signedInWith ? `Signed in · ${a.signedInWith.toLowerCase() === 'pin' ? 'PIN' : a.signedInWith.toLowerCase()}` : 'Signed in'
  return a.local || a.atComputer ? 'This computer' : 'Not signed in'
}

/** This browser is a person's device: it is shown the messenger and never an admin page. */
export const isMember = (a: Pick<AccessState, 'loaded' | 'scope'>): boolean => a.loaded && a.scope === 'member'

/** "Unlock owner actions": whenever this browser is not the owner right now. */
export const showUnlock = (a: AccessState): boolean => a.loaded && !a.owner && a.scope !== 'member'

/** Sign out: whenever there is a session to end. */
export const showSignOut = (a: AccessState): boolean => a.loaded && a.session

export const UNLOCK_LABEL = "Unlock owner actions"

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

/** The server's words when the computer-wide Terminal is off (commands/terminal-routes). */
export const TERMINAL_OFF_TEXT = 'Terminal is off on this computer'
export const isTerminalOffError = (message: string): boolean => message.includes(TERMINAL_OFF_TEXT)

/** Where the owner turns the computer-wide Terminal on. */
export const TERMINAL_SWITCH_HREF = '/access#terminal-notice'

/**
 * A device row's Terminal switch. While the computer-wide Terminal is off, every row shows it off and
 * disabled with "Off for this whole computer"; the stored per-device value is not touched.
 */
export function terminalSwitchView(computerTerminal: boolean | undefined, deviceOn: boolean, busy: boolean): { checked: boolean; disabled: boolean; hint: string | null } {
  if (computerTerminal === false) return { checked: false, disabled: true, hint: 'Off for this whole computer' }
  return { checked: deviceOn, disabled: busy, hint: null }
}

/** What the Terminal page shows when the computer-wide Terminal is off: the owner gets a Turn on button, anyone else is told whom to ask. */
export function terminalOffPanel(isOwner: boolean): { title: string; body: string; canTurnOn: boolean } {
  return isOwner
    ? { title: 'Terminal is off for this computer', body: 'Turn it on to watch and type into sessions here. You may be asked to sign in again.', canTurnOn: true }
    : { title: 'Terminal is off', body: 'Ask the owner to turn it on.', canTurnOn: false }
}
