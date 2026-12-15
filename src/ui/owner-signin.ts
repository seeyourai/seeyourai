// Sign in where you are refused. When the daemon answers "only the owner can change this" (403,
// reason owner-only or no-session), the page opens a sign-in sheet right there, offers only the
// ways this computer has set up, and on success retries the action that was tapped. No dead end.
// This file is the logic with no DOM, so tests can run it; the sheet is components/OwnerSignInSheet.tsx.

import { signInText, type SignInMethod } from '../lib/access/sign-in-text.ts'
import { FRESH_PROOF_MS, LOCAL_EVERYDAY_MS } from '../lib/access/scope-policy.ts'
import { ACCESS_CHANGED } from './access-state.ts'

export type { SignInMethod }

/** What a refusal says about signing in (lib/access/sign-in-have, sent by the daemon). */
export interface OwnerRefusal {
  /** What the person tapped, in words that finish "Sign in to ...": the sheet says it, and only this action is retried. */
  action: string
  /** 'confirm-it-is-you': already signed in as Owner, but this needs a sign-in under 5 minutes old (grant Owner, bypass, loosen the profile). */
  reason: 'owner-only' | 'no-session' | 'confirm-it-is-you'
  /** The daemon's own sentence, shown as it is. */
  message: string
  methods: SignInMethod[]
  setUp: { pin: boolean; password: boolean; passkeys: number }
  /** What this computer has, in one plain sentence ("No PIN is set on this computer; use your password."). */
  text: string
  /** Nothing is set up and this is the computer itself: the sheet offers "Set a PIN" here, in place of a terminal command. */
  canSetPin: boolean
}

/** The refusal a body carries, or null when the answer is not an owner-only refusal. */
export function ownerRefusalOf(status: number, body: unknown, action = 'do this'): OwnerRefusal | null {
  if (status !== 403 || typeof body !== 'object' || body === null) return null
  const b = body as { error?: unknown; reason?: unknown; signIn?: { methods?: unknown; setUp?: unknown; text?: unknown; canSetPin?: unknown } }
  if (b.reason !== 'owner-only' && b.reason !== 'no-session' && b.reason !== 'confirm-it-is-you') return null
  const s = b.signIn
  const methods = Array.isArray(s?.methods) ? (s!.methods as unknown[]).filter((m): m is SignInMethod => m === 'passkey' || m === 'pin' || m === 'password') : []
  const su = s?.setUp as Partial<OwnerRefusal['setUp']> | undefined
  return {
    action,
    reason: b.reason,
    message: typeof b.error === 'string' ? b.error : 'only the owner can change this',
    methods,
    setUp: { pin: su?.pin === true, password: su?.password === true, passkeys: typeof su?.passkeys === 'number' ? su.passkeys : 0 },
    text: typeof s?.text === 'string' ? s.text : '',
    canSetPin: s?.canSetPin === true,
  }
}

/**
 * The ways to offer: what this computer has, minus a passkey this browser cannot make (it needs a
 * secure address and a browser that has them). The server's own list is the limit: this only removes.
 */
export function offeredMethods(r: OwnerRefusal, browser: { passkeys: boolean }): SignInMethod[] {
  return r.methods.filter(m => m !== 'passkey' || browser.passkeys)
}

/** The one line the sheet leads with: what this computer has, or why a passkey is not offered here. */
export function sheetNote(r: OwnerRefusal, offered: SignInMethod[]): string {
  if (offered.length === 0 && r.canSetPin) return 'Nothing to sign in with is set up on this computer yet. Choose a PIN here: it is set now, and you are signed in with it.'
  if (passkeyNeedsSecureAddress(r, offered)) {
    return 'Only a passkey is set up, and a passkey cannot be used on a plain http address like this one. Open this page on its secure (https) address, or on this computer itself. Or, at this computer, run: seeyourai auth pin'
  }
  if (offered.length === 0 && r.text) return r.text
  if (offered.length === 0) return 'Nothing to sign in with is set up on this computer yet. At this computer, run: seeyourai auth pin'
  return r.text
}

/** The only way in is a passkey, and this browser cannot make one (no secure address): there is no button that works. */
export function passkeyNeedsSecureAddress(r: OwnerRefusal, offered: SignInMethod[]): boolean {
  return offered.length === 0 && r.methods.includes('passkey') && !r.methods.some(m => m !== 'passkey') && !r.canSetPin
}

/** Where to open this page so a passkey works: its https address (not offered when it is already https), and this computer itself. */
export function secureAddresses(loc: { protocol: string; hostname: string; port: string }): { https: string | null; computer: string } {
  const port = loc.port ? `:${loc.port}` : ''
  return {
    https: loc.protocol === 'http:' && !pageIsLocal(loc.hostname) ? `https://${loc.hostname}/` : null,
    computer: `http://localhost${port}/`,
  }
}

/** "Confirmed: Owner actions open for 5 minutes", from the real window (lib/access/scope-policy), never a typed number. */
export function confirmedNote(ms: number = FRESH_PROOF_MS): string {
  const mins = Math.round(ms / 60000)
  return `Confirmed: Owner actions open for ${mins} ${mins === 1 ? 'minute' : 'minutes'}`
}

/** The Access page's one line on being asked again ("Confirm it's you"), for the profile in force. From the real windows, never typed numbers. */
export function reaskLine(profile: 'locked' | 'home', everydayMs: number = LOCAL_EVERYDAY_MS, freshMs: number = FRESH_PROOF_MS): string {
  const hours = Math.round(everydayMs / 3_600_000)
  const mins = Math.round(freshMs / 60_000)
  const strict = `changing who gets in, Terminal or permission checks always asks for a sign-in under ${mins} minutes old`
  return profile === 'locked'
    ? `Asked again: in this computer's browser, everyday things (clones, settings) for ${hours} hours after you sign in; ${strict}. A passkey makes that one tap.`
    : `Asked again: in this computer's browser, never for everyday things; ${strict}.`
}

/**
 * After signing in with a PIN or password, on a computer with no passkey yet, where this browser can make one: the
 * offer that makes the next "Confirm it's you" one tap. Null when there is a passkey already, or none can be made here.
 */
export function passkeyOffer(r: OwnerRefusal, used: SignInMethod, browser: { passkeys: boolean }, thisMac: boolean): string | null {
  if (used === 'passkey' || r.setUp.passkeys > 0 || !browser.passkeys) return null
  return thisMac ? 'Add a passkey so this is one Touch ID tap next time' : 'Add a passkey so this is one tap next time'
}

/**
 * The one place a refusal becomes a sheet. Given an answer (status + body) and a way to ask again:
 * when it is an owner refusal (confirm it is you, owner-only, no session) and the person signs in, the
 * action runs again ONCE and that answer is returned as it is. A second refusal is not asked about
 * again (no loop). Anything else, or a closed sheet, returns the first answer untouched.
 */
export async function retryAfterSignIn<R extends { status: number }>(
  first: R,
  body: unknown,
  action: string,
  retry: () => Promise<R>,
  ask: (r: OwnerRefusal) => Promise<boolean> = askOwnerSignIn,
): Promise<{ res: R; retried: boolean }> {
  const refusal = ownerRefusalOf(first.status, body, action)
  if (!refusal || !(await ask(refusal))) return { res: first, retried: false }
  return { res: await retry(), retried: true }
}

/**
 * A refusal made from what GET /api/access says, for a place that already knows this browser is not
 * signed in (the Lock it down confirm) and opens the sheet itself instead of waiting to be refused.
 */
export function refusalFromAccess(
  a: { pin: boolean; password: boolean; passkeys: number; remoteSignIn?: { pin: boolean; password: boolean }; atComputer?: boolean },
  action: string,
  local: boolean,
): OwnerRefusal {
  // As the server does (lib/access/sign-in-have): from another device, a PIN or password only counts when the owner allowed it there.
  const pinHere = a.pin && (local || a.remoteSignIn?.pin === true)
  const passwordHere = a.password && (local || a.remoteSignIn?.password === true)
  const methods: SignInMethod[] = [...(a.passkeys > 0 ? ['passkey' as const] : []), ...(pinHere ? ['pin' as const] : []), ...(passwordHere ? ['password' as const] : [])]
  const setUp = { pin: a.pin, password: a.password, passkeys: a.passkeys }
  const canSetPin = a.atComputer === true && !a.pin && !a.password && a.passkeys === 0
  return { action, reason: 'owner-only', message: 'only the owner can change this', methods, setUp, text: signInText(setUp, methods), canSetPin }
}

/** Is this page on the computer itself (so a PIN or password that is only for this computer works)? */
export const pageIsLocal = (hostname: string): boolean => hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]' || hostname === '::1'

/** What the owner-only routes the page calls are called, to finish "Sign in to ...". Unknown: "do this". */
export function actionFor(path: string): string {
  const p = path.split('?')[0]!
  const known: Record<string, string> = {
    '/api/devices/approve': 'approve this device', '/api/devices/grant-owner': 'make this device Owner', '/api/devices/revoke-owners': 'sign out every Owner device', '/api/devices/deny': 'deny this device', '/api/devices/revoke': 'sign this device out', '/api/devices/remove-local-passkey': "remove this Mac's Touch ID passkey",
    '/api/devices/scope': 'change what this device can do', '/api/devices/capability': 'change what this device can do',
    '/api/access/profile': 'change the access profile', '/api/access/terminal': 'switch Terminal on or off',
    '/api/access/https-only': 'change HTTPS-only', '/api/access/remote-signin': 'change remote sign-in', '/api/access/require-signin': 'require sign-in', '/api/access/pin': 'set the PIN', '/api/access/logout-all': 'sign everyone out', '/api/access/recovery-code': 'make new recovery codes',
  }
  if (/^\/api\/brain-changes\/c-[0-9a-f]{8}\/promote$/.test(p)) return 'keep this held memory'
  return known[p] ?? 'do this'
}

/** Send a PIN or password; the cookie it sets is what makes the retry work. Throws the server's words. */
export async function signInWith(method: 'pin' | 'password', secret: string, send: typeof fetch = fetch): Promise<void> {
  const res = await send(method === 'pin' ? '/auth/pin' : '/auth/password', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(method === 'pin' ? { pin: secret.trim() } : { password: secret }),
  })
  if (res.ok) return
  const body = (await res.json().catch(() => null)) as { error?: string } | null
  const wrong = method === 'pin' ? 'That PIN is not right.' : 'That password is not right.'
  throw new Error(body?.error === 'incorrect' || body?.error === 'wrong PIN' ? wrong : body?.error || `Sign-in failed (HTTP ${res.status}).`)
}

// One sheet at a time: refusals that arrive while it is open wait on the same answer.
type Listener = (open: OwnerRefusal | null) => void
let current: { key: string; refusal: OwnerRefusal; done: Promise<boolean>; resolve: (ok: boolean) => void } | null = null
const listeners = new Set<Listener>()
const publish = () => listeners.forEach(l => l(current?.refusal ?? null))

/** The sheet's host listens here. Returns its stop. */
export function watchOwnerSignIn(l: Listener): () => void {
  listeners.add(l)
  l(current?.refusal ?? null)
  return () => { listeners.delete(l) }
}

/** Is a sheet host mounted to answer? Without one a refusal stays an error, as before. */
export const hasOwnerSignInHost = (): boolean => listeners.size > 0

/** Open the sheet for this refusal; resolves true once the person signed in (retry), false if they closed it. */
export function askOwnerSignIn(refusal: OwnerRefusal): Promise<boolean> {
  // Only the action the person triggered rides on the sheet. Another owner-only call that is refused while it is
  // open (a background one) is not retried behind their back: it stays refused.
  if (current) return current.key === refusal.action ? current.done : Promise.resolve(false)
  let resolve!: (ok: boolean) => void
  const done = new Promise<boolean>(r => { resolve = r })
  current = { key: refusal.action, refusal, done, resolve }
  publish()
  return done
}

/** What a page reading something says when it was asked to confirm and the sheet was closed: never the daemon's raw text. ErrorBox shows a button with it. */
export const CONFIRM_READ_TEXT = "Confirm it's you to do this: sign in again."
/** The action a refused read rides the sheet under when the person taps the button beside CONFIRM_READ_TEXT. */
export const READ_ACTION = 'see this page'
let lastRead: OwnerRefusal | null = null

/**
 * A read refused with "confirm it is you" (a page loading, a poll) never opens the sheet by itself: only the owner's own
 * tap does. It is remembered here so the page's "Confirm it's you" button (confirmReadNow) can open it for that read.
 */
export function noteRefusedRead(status: number, body: unknown, action: string = READ_ACTION): void {
  const r = ownerRefusalOf(status, body, action)
  if (r) lastRead = r
}

/** The button beside CONFIRM_READ_TEXT: open the sheet for the last refused read now. True once signed in. */
export function confirmReadNow(): Promise<boolean> {
  return lastRead ? askOwnerSignIn(lastRead) : Promise.resolve(false)
}

/** Is there a refused read the button beside CONFIRM_READ_TEXT can open the sheet for? */
export const hasReadToConfirm = (): boolean => lastRead !== null

/** For tests: forget the last refused read. */
export function resetReadAsks(): void {
  lastRead = null
}

/** The sheet's answer: signed in (true) or closed (false). */
export function finishOwnerSignIn(ok: boolean): void {
  const c = current
  current = null
  if (ok) resetReadAsks()
  publish()
  c?.resolve(ok)
  // What this browser may do changed: the menu and every other reader of /api/access ask again, no reload.
  const g = globalThis as { dispatchEvent?: (e: Event) => boolean }
  if (ok && typeof g.dispatchEvent === 'function' && typeof Event === 'function') g.dispatchEvent(new Event(ACCESS_CHANGED))
}

/** What the PIN form asks, from the two new-PIN boxes: the problem in words, or null when it can be sent. */
export function newPinProblem(pin: string, again: string): string | null {
  const p = pin.trim()
  if (!/^\d{6,12}$/.test(p)) return 'A PIN is 6 to 12 digits.'
  if (p !== again.trim()) return 'The two PINs are not the same.'
  return null
}

/** Set the first PIN at the computer itself (or, as the owner, any PIN), then sign in with it. Throws the server's words. */
export async function setPinThenSignIn(pin: string, setPin: (pin: string) => Promise<unknown>, send: typeof fetch = fetch): Promise<void> {
  await setPin(pin.trim())
  await signInWith('pin', pin, send)
}
