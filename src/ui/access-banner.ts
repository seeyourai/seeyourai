// What the "lock it down" banner and its confirm say (components/AccessBanner.tsx draws them).
// Pure, so tests can hold every case: from GET /api/access (api.ts AccessInfo).

/** How locked this computer is (GET /api/access, access/access-routes.ts). `owner` = this browser is signed in and may use the switches. */
export interface AccessInfo {
  profile: 'locked' | 'home'
  signIn: 'off' | 'watch' | 'on'
  terminal: boolean
  configured: boolean
  pin: boolean
  password: boolean
  /** A recovery code is set (counts as a way in, like a PIN or password). */
  recovery?: boolean
  passkeys: number
  remoteSignIn?: { pin: boolean; password: boolean }
  httpsOnly?: boolean
  tlsServing?: boolean
  scope?: 'owner' | 'full' | 'no-terminal' | 'chat' | 'member'
  owner: boolean
  /** The request is from the computer itself. */
  atComputer?: boolean
  widened: string[]
  ignored: string[]
  damaged?: boolean
}

/** The banner's one line, or null when there is nothing to warn about (Locked, or nothing known). */
export function bannerLine(a: AccessInfo | null): string | null {
  if (!a || a.profile !== 'home') return null
  const terminal = a.terminal ? ', including Terminal (a shell as you)' : ''
  return a.signIn === 'on'
    ? `Browsers on this computer get in without signing in${terminal}.`
    : `This computer lets devices in without signing in${terminal}.`
}

/** The confirm's step: set a PIN first, sign in first, or the real question. */
export type LockStep =
  | { kind: 'set-pin'; title: string; body: string; command: string }
  | { kind: 'sign-in'; title: string; body: string }
  | { kind: 'confirm'; title: string; body: string[] }

export function lockStep(a: AccessInfo): LockStep {
  if (!a.configured) {
    return {
      kind: 'set-pin',
      title: 'First, set a PIN',
      body: 'Locked means every browser signs in, so there has to be a way to. On this computer, in a terminal, run this, then sign in here and come back:',
      command: 'seeyourai auth pin',
    }
  }
  if (!a.owner) {
    return { kind: 'sign-in', title: 'Sign in first', body: 'Only you can change who gets in, so this browser signs in before it locks anything.' }
  }
  return {
    kind: 'confirm',
    title: 'Lock this computer down?',
    body: [
      'Every browser signs in, on this computer too. This one stays signed in.',
      a.terminal ? 'Terminal turns off. You can turn it back on from the Access page.' : 'Terminal stays off.',
      'Agents keep working. They can never change who gets in.',
      ...(a.widened.length ? [`${a.widened.join(' and ')} in the dashboard's settings will stop letting anyone in.`] : []),
    ],
  }
}

export const BANNER_DISMISS_KEY = 'sya:access-banner-dismissed'

const CHAT_HIDDEN_PAGES = new Set(['terminal', 'access', 'setup', 'notifications', 'machines'])

/** Whether a navigation item should be shown for the current session scope (UI hint; server enforces). */
export function canSeeNavItem(id: string, scope: 'owner' | 'full' | 'no-terminal' | 'chat' | 'member' = 'owner'): boolean {
  if (scope === 'member') return false
  // Its routes answer only the owner.
  if (id === 'brain') return scope === 'owner'
  if (scope === 'owner' || scope === 'full') return true
  if (scope === 'no-terminal') return id !== 'terminal'
  return !CHAT_HIDDEN_PAGES.has(id)
}
