// HTTP routes for login: passkey enrollment and login, password fallback, recovery.
//
// Enrolling and enforcing are separate: if enforcement began the moment a
// credential existed, one failed fingerprint would lock the operator out of the
// machine running their fleet.

import {
  checkSession,
  consumeEnrollment,
  sessionRecord,
  updateAuth,
  createSession,
  SESSION_TTL_MS,
  digest,
  newWindowKey,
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
import { bytesEqual, parseAuthenticatorData, rpIdFromOrigin, SUPPORTED_ALGORITHMS, verifyAssertion, verifyClientData, isSupportedAlgorithm } from '../lib/access/webauthn.ts'
import { createThrottle, type Throttle } from '../lib/access/throttle.ts'
import type { PinGuard } from '../lib/access/pin-guard.ts'
import { createPasswordGuard, type PasswordGuard } from '../lib/access/password-guard.ts'
import { summarizeUserAgent } from '../lib/access/device-requests.ts'
import { SHORT_SESSION_TTL_MS, shortSignInFor } from '../lib/access/short-signin.ts'
import { isDirectLocal } from '../lib/access/caller.ts'
import { consumeLocalLink, isThisMacBrowser, LOCAL_LINK_METHOD, LOCAL_PASSKEY_LABEL, LOCAL_PASSKEY_TTL_MS, LOCAL_SESSION_TTL_MS, LOCAL_TOKEN_RE, localPasskeys, peekLocalLink, remotePasskeys, spentLocalLinkAt, usableLocalPasskeys } from '../lib/access/local-link.ts'
import { localLinkPage } from './local-link-page.ts'
import { sessionHandle } from '../lib/access/device-requests.ts'
import { queueOwnerNotice } from '../lib/access/owner-notice.ts'
import { deviceOf } from '../lib/access/devices.ts'

/** A passkey's name from the page: no control characters, trimmed, at most 60. Empty = the caller's default. */
const cleanLabel = (raw: unknown): string => (typeof raw === 'string' ? raw.replace(/\p{C}/gu, '').trim().slice(0, 60) : '')
/** Enough of the 5-minute proof left at BEGIN for the person to finish the ceremony. */
const BEGIN_PROOF_LEFT_MS = 2 * 60 * 1000

/** HH:MM on this computer's clock. */
const hhmm = (t: number): string => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
import { NO_STORE, no, requireFreshProof, type RouteCtx } from './route-kit.ts'
import { WINDOW_FIELD } from '../lib/access/window-key.ts'
import { lastProofAt, sessionScope } from '../lib/access/scope-policy.ts'
import { getBrand } from '../lib/core/brand.ts'
import { tailnetHostName } from '../lib/system/system-info.ts'

export const SESSION_COOKIE = 'sya_session'
const CHALLENGE_TTL_MS = 5 * 60 * 1000

/** Live challenges, in memory only: one that outlived the process would be a replay window. Deleted on use, so single-use. */
const challenges = new Map<string, { madeAt: number; expiresAt: number; kind: 'register' | 'login'; session?: string; local: boolean }>()

/** `session`: the signed-in browser it is for, as a digest. `local`: begun by this Mac's own browser, for a localhost passkey. */
function newChallenge(kind: 'register' | 'login', session?: string, now = Date.now(), local = false): string {
  for (const [k, v] of challenges) if (v.expiresAt <= now) challenges.delete(k)
  const c = randomToken(32)
  challenges.set(c, { madeAt: now, expiresAt: now + CHALLENGE_TTL_MS, kind, session, local })
  return c
}

function takeChallenge(c: string, kind: 'register' | 'login', now = Date.now()): { madeAt: number; session?: string; local: boolean } | null {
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
  /** This computer's name-based host (no port), for the sign-in page's link to where a passkey works. Default: the tailnet name. */
  passkeyHost?: () => Promise<string | null>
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
  const peer = _ctx.peerIp !== undefined ? _ctx.peerIp : deps.peerIp
  const local = isDirectLocal(req, peer)
  // This Mac's own browser, by name: the only place a localhost passkey or its one-time link works.
  const thisMac = isThisMacBrowser(req, peer) && rpIdFromOrigin(deps.origin).ok && (rpIdFromOrigin(deps.origin) as { rpId: string }).rpId === 'localhost'
  const remote = remoteSignInMethods(state)
  const shortSignIn = (await shortSignInFor(dir, ip, deps.loginOnlyCidrs)) !== null
  // Every login mints one of these. From a shared device it is short-lived.
  const ttlMs = shortSignIn ? SHORT_SESSION_TTL_MS : SESSION_TTL_MS
  // A session made at localhost is short (12 hours) and marked: its cookie reaches every localhost port (lib/access/local-link).
  const sessionTtl = local ? Math.min(LOCAL_SESSION_TTL_MS, ttlMs) : ttlMs
  // A sign-in over https is a secure session (Owner things that need https read this). It also keeps the fingerprint
  // keys of the live Owner session whose cookie came with it: they move to the new session (createSession carryKeysFrom).
  const secureMeta = secure ? { secure: true as const } : {}
  const oldCookie = parseCookies(req.headers.get('cookie'))[SESSION_COOKIE]
  const carry = async () => (secure && oldCookie ? { carryKeysFrom: { sessionKey: await digest(oldCookie), origin: deps.origin } } : {})
  // At the computer a sign-in also makes the window key (lib/access/window-key): its digest on the session, the key in the response, once.
  const win = local ? await newWindowKey() : null
  const winMeta = win ? { windowDigest: win.digest } : {}
  const winBody = win ? { [WINDOW_FIELD]: win.key } : {}
  const mint = async (label: string, method: string, o: Pick<NonNullable<Parameters<typeof createSession>[2]>, 'allowed' | 'also'>) =>
    createSession(dir, shortSignIn ? `${label} (short sign-in)` : label, { ttlMs: sessionTtl, meta: { method, ...secureMeta, ...(local ? { local: true as const } : {}), ...winMeta }, ...o, ...(await carry()) })
  const loginCookie = (token: string) => sessionCookie(token, secure, Math.floor(sessionTtl / 1000))

  /**
   * Adding a passkey from the dashboard: an OWNER session whose own sign-in (PIN, password or passkey) is under
   * 5 minutes old, the same proof as granting Owner (route-kit requireFreshProof). Read from the stored session,
   * never from what the request says. The refusal asks the page to open its sign-in sheet ("confirm it is you").
   * `minLeftMs`: how much of the 5 minutes must remain. BEGIN asks for ~2 minutes, so a ceremony that begins can
   * finish; FINISH asks for none and is never retried after a sign-in (a new sign-in is a new session, and the
   * challenge is spent): a stale proof is dealt with at begin, where the sign-in sheet opens.
   * Returns the session, or the Response to send.
   */
  const ownerWithFreshProof = async (minLeftMs = 0): Promise<{ key: string } | Response> => {
    const t = parseCookies(req.headers.get('cookie'))[SESSION_COOKIE]
    const rec = t ? await sessionRecord(state, t) : null
    const have = _ctx.signInHave ? { signIn: _ctx.signInHave } : {}
    if (!t || !rec) return no('sign in on this dashboard first, then add the passkey there', 403, { reason: 'no-session', ...have })
    if (sessionScope(rec) !== 'owner') return no('only an Owner device can add a passkey: sign in with the PIN, password or a passkey on this computer', 403, { reason: 'owner-only', ...have })
    // An approved device carries no sign-in of its own, so it is never a fresh proof.
    const stale = requireFreshProof({ ..._ctx, proofAt: lastProofAt(rec) }, Date.now() + minLeftMs, 'add a passkey', 'sign-in-method')
    return stale ?? { key: await digest(t) }
  }


  // ---- This Mac's own browser (lib/access/local-link) ----
  if (url.pathname.startsWith('/auth/local/')) {
    // From this Mac's own browser only. The same plain answer for anything else, so it says nothing about links.
    if (!thisMac) return json({ error: 'this link only works in the browser on the Mac it was made on, at http://localhost' }, 403)
    const rest = url.pathname.slice('/auth/local/'.length).split('/')
    const sameSite = (req.headers.get('origin') ?? deps.origin) === deps.origin
    const sessionKey = async () => {
      const t = parseCookies(req.headers.get('cookie'))[SESSION_COOKIE]
      const rec = t ? await sessionRecord(state, t) : null
      return t && rec ? { key: await digest(t), rec } : null
    }

    if (rest.length === 1 && req.method === 'GET' && LOCAL_TOKEN_RE.test(rest[0]!)) {
      const linkKey = await digest(rest[0]!)
      const link = peekLocalLink(state, linkKey)
      const usedAt = link ? null : spentLocalLinkAt(state, linkKey)
      return new Response(localLinkPage(link ? { code: link.code, token: rest[0]! } : null, usedAt === null ? null : hhmm(usedAt), (await getBrand()).name), {
        status: link ? 200 : 404,
        headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY', 'content-security-policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'" },
      })
    }

    // Sign this browser in as Owner on this computer: the link is spent here, once.
    if (rest.length === 2 && rest[1] === 'signin' && req.method === 'POST' && LOCAL_TOKEN_RE.test(rest[0]!)) {
      if (!sameSite) return json({ error: 'not from this page' }, 403)
      const t = throttle.check(ip)
      if (t.locked) return lockedOut(t.retryAfterSec)
      if (!(await consumeLocalLink(dir, await digest(rest[0]!)))) {
        throttle.fail(ip, 'admin')
        return json({ error: 'this link was used or has expired: make a new one with seeyourai auth browser' }, 403)
      }
      throttle.succeed(ip, 'admin')
      const spentAt = Date.now()
      const token = await createSession(dir, 'This Mac (one-time link)', { ttlMs: LOCAL_SESSION_TTL_MS, meta: { method: LOCAL_LINK_METHOD, scope: 'owner', local: true, ...winMeta, ...(ip ? { ip } : {}) } })
      if (!token) return json({ error: 'try again' }, 403)
      // Another Owner device is told the moment the link is spent, whether or not a passkey follows.
      const spentState = await loadAuth(dir)
      const spentRec = await sessionRecord(spentState, token)
      if (spentRec) await queueOwnerNotice(dir, { device: `This Mac's browser (one-time link used at ${hhmm(spentAt)})`, handle: sessionHandle(await digest(token), spentRec), now: spentAt })
      return json({ ok: true, ...winBody }, 200, { 'set-cookie': sessionCookie(token, false, Math.floor(LOCAL_SESSION_TTL_MS / 1000)) })
    }

    // Add the localhost passkey: only the browser that just used the link, and only here.
    if (rest.length === 2 && rest[0] === 'passkey' && req.method === 'POST' && sameSite && (rest[1] === 'begin' || rest[1] === 'finish')) {
      const me = await sessionKey()
      // Two ways in: the browser that just spent the one-time link, or an Owner session with a fresh proof (the dashboard's "Add a passkey").
      if (!me) return json({ error: 'sign in on this dashboard first and add the passkey in Settings, Sign-in & devices (or run seeyourai auth browser at a terminal on this Mac)' }, 403)
      if (me.rec.method !== LOCAL_LINK_METHOD) {
        const g = await ownerWithFreshProof(rest[1] === 'begin' ? BEGIN_PROOF_LEFT_MS : 0)
        if (g instanceof Response) return g
      }
      if (rest[1] === 'begin') {
        return json({
          challenge: newChallenge('register', me.key, Date.now(), true),
          rpId: 'localhost',
          rpName: 'See Your AI',
          userId: toB64Url(new TextEncoder().encode('operator')),
          userName: 'operator',
          algorithms: SUPPORTED_ALGORITHMS,
          excludeCredentials: localPasskeys(state).map(c => c.id),
        })
      }
      const body = (await req.json().catch(() => null)) as { id?: string; publicKey?: string; algorithm?: number; challenge?: string; clientDataJSON?: string; authenticatorData?: string; label?: string } | null
      const str = (v: unknown) => typeof v === 'string' && v !== ''
      if (!body || !str(body.id) || !str(body.publicKey) || typeof body.algorithm !== 'number' || !str(body.challenge) || !str(body.clientDataJSON) || (body.label !== undefined && typeof body.label !== 'string')) return json({ error: 'malformed registration' }, 400)
      const begun = takeChallenge(body.challenge!, 'register')
      if (!begun || !begun.local || begun.session !== me.key) return json({ error: 'stale or unknown challenge' }, 400)
      if (!isSupportedAlgorithm(body.algorithm)) return json({ error: `this authenticator uses an unsupported algorithm (${body.algorithm})` }, 400)
      // The browser says which page made the passkey: it must be this one, at localhost.
      const cd = verifyClientData(new TextDecoder().decode(fromB64Url(body.clientDataJSON!)), { type: 'webauthn.create', challenge: body.challenge!, origin: deps.origin })
      if (!cd.ok) return json({ error: cd.reason }, 400)
      // The authenticator's own data: made for localhost, the person present and verified (Touch ID or the Mac password).
      // A software authenticator can set these flags, so this is a check on the honest path, not a proof (docs/SECURITY.md).
      const ad = str(body.authenticatorData) ? parseAuthenticatorData(fromB64Url(body.authenticatorData!)) : null
      if (!ad) return json({ error: 'this browser did not send what the authenticator said: update it, or use another browser' }, 400)
      if (!bytesEqual(ad.rpIdHash, new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('localhost'))))) return json({ error: 'this passkey was not made for localhost' }, 400)
      if (!ad.userPresent || !ad.userVerified) return json({ error: 'the passkey was not confirmed with Touch ID or the Mac password' }, 400)
      try {
        await crypto.subtle.importKey('spki', new Uint8Array(fromB64Url(body.publicKey!)) as Uint8Array<ArrayBuffer>, body.algorithm === -7 ? { name: 'ECDSA', namedCurve: 'P-256' } : { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify'])
      } catch { return json({ error: 'the public key from this authenticator could not be read' }, 400) }
      const now = Date.now()
      const cred: StoredCredential = { id: body.id!, publicKeySpki: body.publicKey!, algorithm: body.algorithm, label: cleanLabel(body.label) || LOCAL_PASSKEY_LABEL, createdAt: now, lastUsedAt: null, signCount: 0, localOnly: true, expiresAt: now + LOCAL_PASSKEY_TTL_MS }
      let done = false
      await updateAuth(dir, s => {
        const rec = Object.hasOwn(s.sessions, me.key) ? s.sessions[me.key] : undefined
        if (!rec || rec.expiresAt <= now || begun.madeAt <= s.logoutAllAt) return null
        done = true
        // Another Owner device is told, as for every new Owner way in (lib/access/owner-notice).
        return {
          ...s,
          credentials: [...s.credentials.filter(c => c.id !== cred.id), cred],
          ownerNotices: [...(s.ownerNotices ?? []), { id: toB64Url(crypto.getRandomValues(new Uint8Array(9))), at: now, device: "This Mac's browser (Touch ID passkey)", handle: sessionHandle(me.key, rec) }],
        }
      })
      if (!done) return json({ error: 'you were signed out meanwhile: make a new link' }, 403)
      return json({ ok: true, label: cred.label })
    }
    return json({ error: 'not found' }, 404)
  }

  if (url.pathname === '/auth/state' && req.method === 'GET') {
    const token = parseCookies(req.headers.get('cookie'))[SESSION_COOKIE]
    const session = await sessionRecord(state, token)
    const capable = rpIdFromOrigin(deps.origin).ok
    // Passkeys are saved but this address cannot use them: where the name-based address is, if we know one.
    let passkeyUrl: string | null = null
    if (!capable && remotePasskeys(state).length > 0) {
      const host = await (deps.passkeyHost ?? tailnetHostName)().catch(() => null)
      if (host && /^[A-Za-z0-9.-]+$/.test(host) && !/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) {
        let port = ''
        try { const o = new URL(deps.origin); port = o.protocol === 'https:' ? o.port : '4301' } catch { port = '4301' }
        passkeyUrl = `https://${host}${port ? ':' + port : ''}`
      }
    }
    return json({
      passkeyUrl,
      configured: isConfigured(state),
      passkeys: remotePasskeys(state).length,
      // This Mac's own browser has a passkey for localhost: the sign-in sheet offers "Sign in here with Touch ID".
      localPasskey: thisMac && usableLocalPasskeys(state).length > 0,
      hasPassword: state.passwordHash !== null,
      hasPin: state.pinHash !== null,
      authenticated: session !== null,
      approvedDevice: session?.kind === 'device' && !!deviceOf(state, session),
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
    // A passkey for localhost has its own way in: a one-time link made at the terminal.
    if (rp.rpId === 'localhost') return json({ error: "a passkey for this Mac's browser is added in the dashboard (Settings, Sign-in & devices, Add a passkey), or from the terminal: seeyourai auth browser" }, 403)

    // Registering a new credential needs an enrollment code or an existing session,
    // or anyone inside the perimeter could add their own passkey.
    const token = parseCookies(req.headers.get('cookie'))[SESSION_COOKIE]
    const signedIn = await checkSession(state, token ?? null)
    if (signedIn) {
      // From the dashboard: only the owner, with a sign-in under 5 minutes old (a stolen open browser must not add its own key).
      const g = await ownerWithFreshProof(BEGIN_PROOF_LEFT_MS)
      if (g instanceof Response) return g
    } else {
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
      excludeCredentials: remotePasskeys(state).map(c => c.id),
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
    if (!body || !str(body.id) || !str(body.publicKey) || typeof body.algorithm !== 'number' || !str(body.challenge) || !str(body.clientDataJSON) || (body.label !== undefined && typeof body.label !== 'string')) {
      return json({ error: 'malformed registration' }, 400)
    }
    const begun = takeChallenge(body.challenge!, 'register')
    if (!begun || begun.local) return json({ error: 'stale or unknown challenge' }, 400)
    // The browser says which page made the passkey and for which challenge: this page, the one that began it.
    const cd = verifyClientData(new TextDecoder().decode(fromB64Url(body.clientDataJSON!)), { type: 'webauthn.create', challenge: body.challenge!, origin: deps.origin })
    if (!cd.ok) return json({ error: cd.reason }, 400)
    // Begun from a signed-in browser: it must still be that Owner, still fresh. (An enrollment-code registration has no session.)
    if (begun.session) {
      const g = await ownerWithFreshProof()
      if (g instanceof Response) return g
      if (g.key !== begun.session) return json({ error: 'stale or unknown challenge' }, 400)
    }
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
      label: cleanLabel(body.label) || 'Passkey',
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
      // Added from the dashboard: another Owner device is told, as for the local add.
      const from = begun.session && Object.hasOwn(s.sessions, begun.session) ? s.sessions[begun.session] : undefined
      const ownerNotices = from && begun.session
        ? [...(s.ownerNotices ?? []), { id: toB64Url(crypto.getRandomValues(new Uint8Array(9))), at: Date.now(), device: `A passkey was added from the dashboard (${cred.label})`, handle: sessionHandle(begun.session, from) }]
        : s.ownerNotices
      return { ...s, credentials, ...(ownerNotices ? { ownerNotices } : {}) }
    } })
    if (!token) return json({ error: 'you were signed out meanwhile: start again' }, 403)
    return json({ ok: true, label: cred.label, passkeys, ...winBody }, 200, {
      'set-cookie': loginCookie(token),
    })
  }

  if (url.pathname === '/auth/login/begin' && req.method === 'POST') {
    const rp = rpIdFromOrigin(deps.origin)
    if (!rp.ok) return json({ error: rp.reason }, 400)
    // On localhost only the localhost passkeys are listed, and everywhere else only the others.
    const usable = thisMac ? usableLocalPasskeys(state) : remotePasskeys(state)
    if (usable.length === 0) return json({ error: thisMac ? "no passkey is set up for this Mac's browser (or it expired): run seeyourai auth browser" : 'no passkeys are registered' }, 400)
    return json({
      challenge: newChallenge('login', undefined, Date.now(), thisMac),
      rpId: rp.rpId,
      allowCredentials: usable.map(c => c.id),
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
    const taken = takeChallenge(body.challenge, 'login')
    if (!taken) return json({ error: 'stale or unknown challenge' }, 400)
    const cred = state.credentials.find(c => c.id === body.id)
    if (!cred) return json({ error: 'unknown credential' }, 403)
    // A localhost passkey signs in on localhost only, and nothing else does there: the origin is checked again below.
    if ((cred.localOnly === true) !== (thisMac && taken.local)) return json({ error: cred.localOnly ? 'this passkey only works in the browser on this Mac, at http://localhost' : 'this passkey does not work at localhost' }, 403)
    if (cred.localOnly && cred.expiresAt !== undefined && cred.expiresAt <= Date.now()) return json({ error: "this Mac's browser passkey expired: run seeyourai auth browser at the terminal" }, 403)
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
    return json({ ok: true, ...winBody }, 200, { 'set-cookie': loginCookie(token) })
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
    const ttl = local ? Math.min(LOCAL_SESSION_TTL_MS, shortSignIn ? SHORT_SESSION_TTL_MS : PIN_SESSION_TTL_MS) : shortSignIn ? SHORT_SESSION_TTL_MS : PIN_SESSION_TTL_MS
    const device = summarizeUserAgent(req.headers.get('user-agent'))
    const token = await createSession(dir, shortSignIn ? 'PIN (short sign-in)' : `PIN · ${device}`, {
      ttlMs: ttl, meta: { device, method: 'PIN', ...secureMeta, ...(local ? { local: true as const } : {}), ...winMeta, ...(ip ? { ip } : {}) }, allowed: s => s.pinHash === state.pinHash, ...(await carry()),
    })
    if (!token) return json({ error: 'the PIN was just changed, try again' }, 403)
    return json({ ok: true, ...winBody }, 200, { 'set-cookie': sessionCookie(token, secure, Math.floor(ttl / 1000)) })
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
    return json({ ok: true, viaRecovery, ...winBody }, 200, { 'set-cookie': loginCookie(token) })
  }

  if (url.pathname === '/auth/logout' && req.method === 'POST') {
    const token = parseCookies(req.headers.get('cookie'))[SESSION_COOKIE]
    if (token) await revokeSession(dir, token)
    return json({ ok: true }, 200, { 'set-cookie': sessionCookie('', secure, 0) })
  }

  return json({ error: 'not found' }, 404)
}

export { digest }
