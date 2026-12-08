// HTTP routes for login: passkey enrollment and login, password fallback, recovery.
//
// Enrolling and enforcing are separate: if enforcement began the moment a
// credential existed, one failed fingerprint would lock the operator out of the
// machine running their fleet.

import {
  checkSession,
  consumeEnrollment,
  createSession,
  SESSION_TTL_MS,
  digest,
  fromB64Url,
  isConfigured,
  loadAuth,
  PIN_RE,
  PIN_SESSION_TTL_MS,
  randomToken,
  remoteSignInMethods,
  revokeSession,
  toB64Url,
  verifyPassword,
  verifyRecovery,
  type StoredCredential,
} from '../lib/access/auth-store.ts'
import { rpIdFromOrigin, SUPPORTED_ALGORITHMS, verifyAssertion, isSupportedAlgorithm } from '../lib/access/webauthn.ts'
import { createThrottle, type Throttle } from '../lib/access/throttle.ts'
import type { PinGuard } from '../lib/access/pin-guard.ts'
import { createPasswordGuard, type PasswordGuard } from '../lib/access/password-guard.ts'
import { summarizeUserAgent } from '../lib/access/device-requests.ts'
import { SHORT_SESSION_TTL_MS, shortSignInFor } from '../lib/access/short-signin.ts'
import { isDirectLocal } from '../lib/access/caller.ts'
import { NO_STORE, type RouteCtx } from './route-kit.ts'

export const SESSION_COOKIE = 'sya_session'
const CHALLENGE_TTL_MS = 5 * 60 * 1000

/** Live challenges, in memory only: one that outlived the process would be a replay window. Deleted on use, so single-use. */
const challenges = new Map<string, { madeAt: number; expiresAt: number; kind: 'register' | 'login'; session?: string }>()

/** `session`: the signed-in browser it is for, as a digest. */
function newChallenge(kind: 'register' | 'login', session?: string, now = Date.now()): string {
  for (const [k, v] of challenges) if (v.expiresAt <= now) challenges.delete(k)
  const c = randomToken(32)
  challenges.set(c, { madeAt: now, expiresAt: now + CHALLENGE_TTL_MS, kind, session })
  return c
}

function takeChallenge(c: string, kind: 'register' | 'login', now = Date.now()): { madeAt: number; session?: string } | null {
  const rec = challenges.get(c)
  if (!rec || rec.expiresAt <= now || rec.kind !== kind) return null
  challenges.delete(c)
  return rec
}

/**
 * Failed guesses at the shared secrets (enrollment code, password, recovery code)
 * are throttled per source IP with one shared counter (lib/access/throttle).
 *
 * The enrollment code is nine digits (~30 bits), too few to resist online
 * guessing alone. It holds only because it expires in minutes, is single-use,
 * is reachable only inside the perimeter, and guessing is rate limited.
 *
 * Callers that pass no throttle share this one; the daemon passes its own.
 */
const defaultThrottle = createThrottle()
const defaultPasswordGuard = createPasswordGuard()

const waitFor = (sec: number) => {
  const min = Math.ceil(sec / 60)
  return min >= 120 ? `${Math.ceil(min / 60)} hours` : `${min} minute${min > 1 ? 's' : ''}`
}

const lockedOut = (retryAfterSec: number, what = 'too many attempts') =>
  json(
    { error: `${what} — wait ${waitFor(retryAfterSec)}`, retryAfterSec },
    429,
    { 'retry-after': String(retryAfterSec) },
  )

export function parseCookies(header: string | null): Record<string, string> {
  const out: Record<string, string> = {}
  for (const part of (header ?? '').split(';')) {
    const i = part.indexOf('=')
    if (i === -1) continue
    // A malformed escape must not turn the request into a 500; keep the raw value.
    const raw = part.slice(i + 1).trim()
    let v = raw
    try { v = decodeURIComponent(raw) } catch { /* keep raw */ }
    out[part.slice(0, i).trim()] = v
  }
  return out
}

/**
 * The session cookie. Secure only on https origins: plain HTTP is still a door on
 * hosts without a certificate, where a Secure cookie would never be stored.
 * SameSite=Lax keeps it off cross-site requests but survives a bookmark navigation.
 */
export function sessionCookie(token: string, secure: boolean, maxAgeSec: number): string {
  const bits = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSec}`,
  ]
  if (secure) bits.push('Secure')
  return bits.join('; ')
}

export type AuthRouteDeps = {
  authDirPath: string
  /** The origin this request arrived on, e.g. https://host.ts.net:4301 */
  origin: string
  /** The caller's source address — the throttle key, and how a short-sign-in device is recognised. */
  peerIp?: string | null
  /** Login-only addresses (lib/access/login-only): a sign-in from inside these is a short one. */
  loginOnlyCidrs?: readonly string[]
  /** Shared with the device-approval routes so every secret draws on one per-IP budget. */
  throttle?: Throttle
  /** One password check at a time, whoever asks (lib/access/password-guard). */
  passwordGuard?: PasswordGuard
  /** Who the caller is behind a local proxy, for its place in that line. */
  placeIp?: string | null
  /** The PIN's own limits (lib/access/pin-guard). Absent = no PIN sign-in here. */
  pinGuard?: PinGuard
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { ...NO_STORE, ...headers } })

/**
 * Handle /auth/*. Returns null when the path is not ours, so the caller can
 * continue routing.
 */
export async function authRoutes(req: Request, url: URL, _ctx: RouteCtx, deps: AuthRouteDeps): Promise<Response | null> {
  if (!url.pathname.startsWith('/auth/')) return null
  const dir = deps.authDirPath
  const secure = deps.origin.startsWith('https://')
  const state = await loadAuth(dir)
  const throttle = deps.throttle ?? defaultThrottle
  const ip = deps.peerIp ?? null
  const local = isDirectLocal(req, _ctx.peerIp !== undefined ? _ctx.peerIp : deps.peerIp)
  const remote = remoteSignInMethods(state)
  const shortSignIn = (await shortSignInFor(dir, ip, deps.loginOnlyCidrs)) !== null
  // Every login mints one of these. From a shared device it is short-lived.
  const ttlMs = shortSignIn ? SHORT_SESSION_TTL_MS : SESSION_TTL_MS
  const mint = (label: string, method: string, o: Pick<NonNullable<Parameters<typeof createSession>[2]>, 'allowed' | 'also'>) =>
    createSession(dir, shortSignIn ? `${label} (short sign-in)` : label, { ttlMs, meta: { method }, ...o })
  const loginCookie = (token: string) => sessionCookie(token, secure, Math.floor(ttlMs / 1000))

  if (url.pathname === '/auth/state' && req.method === 'GET') {
    const token = parseCookies(req.headers.get('cookie'))[SESSION_COOKIE]
    return json({
      configured: isConfigured(state),
      passkeys: state.credentials.length,
      hasPassword: state.passwordHash !== null,
      hasPin: state.pinHash !== null,
      authenticated: await checkSession(state, token ?? null),
      shortSignIn,
      local,
      remoteSignIn: remote,
      pinAllowed: local || remote.pin,
      passwordAllowed: local || remote.password,
      // Whether a passkey can be offered here: not on an IP address or plain http.
      passkeyCapable: rpIdFromOrigin(deps.origin).ok,
      passkeyBlockedReason: rpIdFromOrigin(deps.origin).ok ? null : (rpIdFromOrigin(deps.origin) as { reason: string }).reason,
    })
  }

  if (url.pathname === '/auth/register/begin' && req.method === 'POST') {
    const body = (await req.json().catch(() => null)) as { code?: string } | null
    const rp = rpIdFromOrigin(deps.origin)
    if (!rp.ok) return json({ error: rp.reason }, 400)

    // Registering a new credential needs an enrollment code or an existing session,
    // or anyone inside the perimeter could add their own passkey.
    const token = parseCookies(req.headers.get('cookie'))[SESSION_COOKIE]
    const signedIn = await checkSession(state, token ?? null)
    if (!signedIn) {
      const code = String(body?.code ?? '').replace(/\D/g, '')
      const t = throttle.check(ip)
      if (t.locked) return lockedOut(t.retryAfterSec)
      if (!(await consumeEnrollment(dir, code))) {
        const f = throttle.fail(ip, 'admin')
        return json({ error: 'that code is not valid (or has expired)', ...(f.locked ? { retryAfterSec: f.retryAfterSec } : {}) }, 403)
      }
      throttle.succeed(ip, 'admin')
    }

    const challenge = newChallenge('register', signedIn && token ? await digest(token) : undefined)
    return json({
      challenge,
      rpId: rp.rpId,
      rpName: 'See Your AI',
      // A stable user handle: this is a single-operator system, so one identity.
      userId: toB64Url(new TextEncoder().encode('operator')),
      userName: 'operator',
      algorithms: SUPPORTED_ALGORITHMS,
      // Stops the same authenticator silently enrolling twice.
      excludeCredentials: state.credentials.map(c => c.id),
    })
  }

  if (url.pathname === '/auth/register/finish' && req.method === 'POST') {
    const body = (await req.json().catch(() => null)) as {
      id?: string
      publicKey?: string
      algorithm?: number
      challenge?: string
      label?: string
      clientDataJSON?: string
    } | null
    const str = (v: unknown) => typeof v === 'string' && v !== ''
    if (!body || !str(body.id) || !str(body.publicKey) || typeof body.algorithm !== 'number' || !str(body.challenge) || (body.label !== undefined && typeof body.label !== 'string')) {
      return json({ error: 'malformed registration' }, 400)
    }
    const begun = takeChallenge(body.challenge!, 'register')
    if (!begun) return json({ error: 'stale or unknown challenge' }, 400)
    if (!isSupportedAlgorithm(body.algorithm)) {
      return json({ error: `this authenticator uses an unsupported algorithm (${body.algorithm})` }, 400)
    }
    // Reject an unimportable key at registration, not at first login.
    try {
      await crypto.subtle.importKey(
        'spki',
        new Uint8Array(fromB64Url(body.publicKey!)) as Uint8Array<ArrayBuffer>,
        body.algorithm === -7 ? { name: 'ECDSA', namedCurve: 'P-256' } : { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
        false,
        ['verify'],
      )
    } catch {
      return json({ error: 'the public key from this authenticator could not be read' }, 400)
    }

    const cred: StoredCredential = {
      id: body.id!,
      publicKeySpki: body.publicKey!,
      algorithm: body.algorithm,
      label: (body.label ?? 'Passkey').slice(0, 60),
      createdAt: Date.now(),
      lastUsedAt: null,
      signCount: 0,
    }
    // Sign the new device in: it just proved possession.
    let passkeys = 0
    const token = await mint(cred.label, 'passkey', {
      // Whoever began this may have been signed out since.
      allowed: s => begun.madeAt > s.logoutAllAt && (!begun.session || (s.sessions[begun.session]?.expiresAt ?? 0) > Date.now()),
      also: s => {
      const credentials = [...s.credentials.filter(c => c.id !== cred.id), cred]
      passkeys = credentials.length
      return { ...s, credentials }
    } })
    if (!token) return json({ error: 'you were signed out meanwhile: start again' }, 403)
    return json({ ok: true, label: cred.label, passkeys }, 200, {
      'set-cookie': loginCookie(token),
    })
  }

  if (url.pathname === '/auth/login/begin' && req.method === 'POST') {
    const rp = rpIdFromOrigin(deps.origin)
    if (!rp.ok) return json({ error: rp.reason }, 400)
    if (state.credentials.length === 0) return json({ error: 'no passkeys are registered' }, 400)
    return json({
      challenge: newChallenge('login'),
      rpId: rp.rpId,
      allowCredentials: state.credentials.map(c => c.id),
    })
  }

  if (url.pathname === '/auth/login/finish' && req.method === 'POST') {
    const body = (await req.json().catch(() => null)) as {
      id?: string
      clientDataJSON?: string
      authenticatorData?: string
      signature?: string
      challenge?: string
    } | null
    if (!body?.id || !body.clientDataJSON || !body.authenticatorData || !body.signature || !body.challenge) {
      return json({ error: 'malformed assertion' }, 400)
    }
    if (!takeChallenge(body.challenge, 'login')) return json({ error: 'stale or unknown challenge' }, 400)
    const cred = state.credentials.find(c => c.id === body.id)
    if (!cred) return json({ error: 'unknown credential' }, 403)
    const rp = rpIdFromOrigin(deps.origin)
    if (!rp.ok) return json({ error: rp.reason }, 400)

    const result = await verifyAssertion({
      credential: cred,
      clientDataJson: new TextDecoder().decode(fromB64Url(body.clientDataJSON)),
      authenticatorData: fromB64Url(body.authenticatorData),
      signature: fromB64Url(body.signature),
      expectedChallenge: body.challenge,
      expectedOrigin: deps.origin,
      expectedRpId: rp.rpId,
    })
    if (!result.ok) return json({ error: result.reason }, 403)

    const token = await mint(cred.label, 'passkey', {
      // Still there, the same key, and not used in between (its counter only goes up).
      allowed: s => s.credentials.some(c => c.id === cred.id && c.publicKeySpki === cred.publicKeySpki && c.signCount === cred.signCount),
      also: s => ({
        ...s,
        credentials: s.credentials.map(c => (c.id === cred.id ? { ...c, lastUsedAt: Date.now(), signCount: result.signCount } : c)),
      }),
    })
    if (!token) return json({ error: 'this passkey was just removed or used elsewhere, try again' }, 403)
    return json({ ok: true }, 200, { 'set-cookie': loginCookie(token) })
  }

  // There is no route that sets a PIN: use `seeyourai auth pin` on this machine.
  if (url.pathname === '/auth/pin' && req.method === 'POST') {
    if (!local && !remote.pin) {
      return json({ error: 'PIN sign-in is only allowed from this computer. Scan to pair, ask for access, or use a passkey.', reason: 'remote-signin-disabled' }, 403)
    }
    if (state.pinHash === null || !deps.pinGuard) return json({ error: 'no PIN is set up here' }, 404)
    if (!(req.headers.get('content-type') ?? '').toLowerCase().startsWith('application/json')) return json({ error: 'send JSON' }, 415)
    const body = (await req.json().catch(() => null)) as { pin?: unknown } | null
    const pin = typeof body?.pin === 'string' ? body.pin.trim() : ''
    // Not a guess at any PIN there could be, so it costs none of the tries.
    if (!PIN_RE.test(pin)) return json({ error: 'the PIN is 6 or more digits' }, 400)
    const r = await deps.pinGuard.attempt(ip, () => verifyPassword(pin, state.pinHash))
    if (!r.ok) {
      if (r.kind === 'busy') return json({ error: 'too many people are trying at once, try again in a moment' }, 429, { 'retry-after': '5' })
      if (r.kind === 'wrong') return json({ error: 'wrong PIN' }, 403)
      return lockedOut(r.retryAfterSec, r.scope === 'everyone' ? 'too many wrong PINs were tried here, so PIN sign-in is closed for everyone' : 'too many wrong PINs from here')
    }
    const ttl = shortSignIn ? SHORT_SESSION_TTL_MS : PIN_SESSION_TTL_MS
    const device = summarizeUserAgent(req.headers.get('user-agent'))
    const token = await createSession(dir, shortSignIn ? 'PIN (short sign-in)' : `PIN · ${device}`, {
      ttlMs: ttl, meta: { device, method: 'PIN', ...(ip ? { ip } : {}) }, allowed: s => s.pinHash === state.pinHash,
    })
    if (!token) return json({ error: 'the PIN was just changed, try again' }, 403)
    return json({ ok: true }, 200, { 'set-cookie': sessionCookie(token, secure, Math.floor(ttl / 1000)) })
  }

  if (url.pathname === '/auth/password' && req.method === 'POST') {
    if (!local && !remote.password) {
      return json({ error: 'Password sign-in is only allowed from this computer. Scan to pair, ask for access, or use a passkey.', reason: 'remote-signin-disabled' }, 403)
    }
    const body = (await req.json().catch(() => null)) as { password?: unknown; recovery?: unknown } | null
    const pw = typeof body?.password === 'string' ? body.password : ''
    const rec = typeof body?.recovery === 'string' ? body.recovery : ''
    let viaRecovery = false
    const r = await (deps.passwordGuard ?? defaultPasswordGuard).attempt(throttle, ip, async () => {
      if (pw && (await verifyPassword(pw, state.passwordHash))) return true
      return (viaRecovery = rec !== '' && (await verifyRecovery(state, rec)))
    }, deps.placeIp ?? ip)
    if (!r.ok) {
      if (r.kind === 'busy') return json({ error: 'too many people are trying at once, try again in a moment' }, 429, { 'retry-after': '5' })
      if (r.kind === 'locked') return lockedOut(r.retryAfterSec)
      return json({ error: 'incorrect', ...(r.retryAfterSec ? { retryAfterSec: r.retryAfterSec } : {}) }, 403)
    }
    const token = await mint(viaRecovery ? 'recovery code' : 'password', viaRecovery ? 'recovery code' : 'password', {
      allowed: s => (viaRecovery ? s.recoveryHash === state.recoveryHash : s.passwordHash === state.passwordHash),
    })
    if (!token) return json({ error: 'it was just changed, try again' }, 403)
    return json({ ok: true, viaRecovery }, 200, { 'set-cookie': loginCookie(token) })
  }

  if (url.pathname === '/auth/logout' && req.method === 'POST') {
    const token = parseCookies(req.headers.get('cookie'))[SESSION_COOKIE]
    if (token) await revokeSession(dir, token)
    return json({ ok: true }, 200, { 'set-cookie': sessionCookie('', secure, 0) })
  }

  return json({ error: 'not found' }, 404)
}

export { digest }
