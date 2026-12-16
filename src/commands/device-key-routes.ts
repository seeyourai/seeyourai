// The fingerprint proof for an Owner session on a phone (the Android app): a signing key held by the phone's secure
// hardware, usable only after a strong biometric. The daemon keeps its public key against the owner's session and
// accepts a signature over a one-time challenge as a fresh proof (lib/access/scope-policy lastProofAt), the same
// five minutes a PIN gives.
//
//   POST /api/devices/key/enroll/begin   {}                                  → { challenge }
//        An Owner session on https with a fresh proof (at least a minute of it left).
//   POST /api/devices/key/enroll/finish  { challenge, publicKey, signature, label }   → { ok, keyId }
//        publicKey: base64 SPKI of a P-256 key. signature: ECDSA (DER or raw, base64) over the message below, made with that key.
//   POST /api/devices/key/proof/begin    {}                                  → { challenge, keyId } | 404 { reason: 'no-key' }
//   POST /api/devices/key/proof/finish   { challenge, signature }            → { ok, proofAt }
//   GET  /api/devices/key/status                                              → { enrolled, keyId, canEnroll, reason? }
//   POST /api/devices/key/remove         { id }                              → { ok }   an Owner, or the key's own session
//
// The signed bytes (UTF-8): `seeyourai-device-key-v1|<enroll|proof>|<origin>|<challenge>`, where origin is this
// daemon's own origin as the request reached it. A challenge is 32 random bytes, kept in memory, used once, good for 60
// seconds, and bound to the session that asked (and, for a proof, to the key). A member's device or a person never gets
// here. Every refusal that could be a guess counts in the shared throttle, except a failed proof (a live Owner session, and a signature cannot be guessed).

import { anySession, digest, fromB64Url, loadAuth, randomToken, remoteSignInMethods, sessionRecord, toB64Url, updateAuth, type AuthState, type DeviceKeyRecord, type SessionRecord } from '../lib/access/auth-store.ts'
import { derToRawEcdsa } from '../lib/access/webauthn.ts'
import { lastProofAt, sessionScope } from '../lib/access/scope-policy.ts'
import { sessionHandle, isTrustedHostHeader } from '../lib/access/device-requests.ts'
import { isDirectLocal } from '../lib/access/caller.ts'
import { normalizeIp } from '../lib/access/peer-access.ts'
import type { Throttle } from '../lib/access/throttle.ts'
import { hasFullAccess, NO_STORE, requireFreshProof, requireOwner, type RouteCtx } from './route-kit.ts'
import { parseCookies, SESSION_COOKIE } from './auth-routes.ts'

export const DEVICE_KEY_PREFIX = 'seeyourai-device-key-v1'
export const KEY_CHALLENGE_TTL_MS = 60_000
/** At enroll begin, this much of the 5-minute proof must remain so the fingerprint prompt can finish. */
const BEGIN_PROOF_LEFT_MS = 60_000
const MAX_CHALLENGES = 500
const MAX_BODY = 4096
/** enroll/finish may also carry the phone's attestation chain. */
const MAX_ENROLL_BODY = 40_000
const MAX_CERTS = 6
const MAX_CERT_CHARS = 6000

export type DeviceKeyRouteDeps = {
  authDirPath: string
  /** This daemon's own origin as the request reached it (https://host[:port]): what the key's message must name. */
  origin: string
  throttle: Throttle
  peerIp: string | null | undefined
  extraHosts?: readonly string[]
  log?: (line: string) => void
  now?: () => number
  ownerNotices?: { drain(): Promise<unknown> }
}

type Purpose = 'enroll' | 'proof'
const challenges = new Map<string, { madeAt: number; expiresAt: number; session: string; purpose: Purpose; keyId?: string }>()

function newKeyChallenge(session: string, purpose: Purpose, now: number, keyId?: string): string {
  for (const [k, v] of challenges) if (v.expiresAt <= now) challenges.delete(k)
  // Bounded: a flood from a signed-in session cannot grow it without end.
  while (challenges.size >= MAX_CHALLENGES) challenges.delete(challenges.keys().next().value!)
  const c = randomToken(32)
  challenges.set(c, { madeAt: now, expiresAt: now + KEY_CHALLENGE_TTL_MS, session, purpose, ...(keyId ? { keyId } : {}) })
  return c
}

/** Take a challenge: it is spent when it is read by the session it was made for, whatever follows. Someone else's is left alone. */
function takeKeyChallenge(c: string, session: string, purpose: Purpose, now: number): { madeAt: number; keyId?: string } | null {
  const rec = challenges.get(c)
  if (!rec || rec.session !== session || rec.purpose !== purpose) return null
  challenges.delete(c)
  return rec.expiresAt > now ? rec : null
}

/** The exact bytes the phone signs. */
export const deviceKeyMessage = (purpose: Purpose, origin: string, challenge: string): Uint8Array =>
  new TextEncoder().encode(`${DEVICE_KEY_PREFIX}|${purpose}|${origin}|${challenge}`)

const B32 = 'abcdefghijklmnopqrstuvwxyz234567'
function newKeyId(): string {
  let out = ''
  for (const b of crypto.getRandomValues(new Uint8Array(16))) out += B32[b & 31]
  return `dk_${out}`
}

const cleanLabel = (raw: unknown): string => (typeof raw === 'string' ? raw.replace(/\p{C}/gu, '').trim().slice(0, 60) : '')

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'cache-control': NO_STORE['cache-control'], 'content-type': 'application/json' } })
const isJson = (req: Request) => (req.headers.get('content-type') ?? '').toLowerCase().split(';')[0]!.trim() === 'application/json'
const b64 = (s: string): Uint8Array<ArrayBuffer> | null => {
  if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(s)) return null
  try { return new Uint8Array(fromB64Url(s.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''))) as Uint8Array<ArrayBuffer> } catch { return null }
}

/** Is `signature` (DER or raw r‖s) a valid ECDSA P-256 signature by `spki` over `message`? */
export async function verifyDeviceKeySignature(spki: Uint8Array<ArrayBuffer>, signature: Uint8Array, message: Uint8Array): Promise<boolean> {
  try {
    const key = await crypto.subtle.importKey('spki', spki, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
    const raw = signature.length === 64 ? signature : derToRawEcdsa(signature)
    if (!raw) return false
    return await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, new Uint8Array(raw) as Uint8Array<ArrayBuffer>, new Uint8Array(message) as Uint8Array<ArrayBuffer>)
  } catch { return false }
}

/**
 * Can this session ever get the fresh proof that adding a fingerprint asks for? A sign-in session can sign in again
 * when some way is open to it (a passkey, a remote PIN or password, or a PIN or password at this computer); an approved
 * device has no sign-in of its own, so only a proof still fresh counts. Else a one-line reason for the page to show.
 */
export function enrollability(state: AuthState, rec: SessionRecord, t: number, atThisComputer: boolean, https = true): { canEnroll: boolean; reason?: string } {
  // A session made before the https mark existed is on https now, and a new sign-in marks it: so it can add, after signing in again.
  if (rec.secure !== true && !https) return { canEnroll: false, reason: 'Open this dashboard on its https address to add a fingerprint.' }
  const proof = lastProofAt(rec)
  if (rec.secure === true && proof !== undefined && t - proof < 5 * 60 * 1000) return { canEnroll: true }
  const remote = remoteSignInMethods(state)
  const passkey = state.credentials.some(c => !c.localOnly)
  const here = atThisComputer && (state.pinHash !== null || !!state.passwordHash)
  if (passkey || remote.pin || remote.password || here) return { canEnroll: true }
  return { canEnroll: false, reason: 'There is no way to confirm it is you from here: turn on PIN sign-in from other devices, or add a passkey.' }
}

export async function deviceKeyRoutes(req: Request, url: URL, ctx: RouteCtx, deps: DeviceKeyRouteDeps): Promise<Response | null> {
  const p = url.pathname
  if (!p.startsWith('/api/devices/key/')) return null
  const sub = p.slice('/api/devices/key/'.length)
  const log = deps.log ?? ((l: string) => process.stderr.write(l + '\n'))
  const now = deps.now ?? Date.now
  const ip = normalizeIp(deps.peerIp) || null

  const wantsGet = sub === 'status'
  if (!wantsGet && !['enroll/begin', 'enroll/finish', 'proof/begin', 'proof/finish', 'remove'].includes(sub)) return json({ error: 'not found' }, 404)
  if (req.method !== (wantsGet ? 'GET' : 'POST')) return json({ error: wantsGet ? 'GET only' : 'POST only' }, 405)
  if (!wantsGet && !isJson(req)) return json({ error: 'send JSON' }, 415)
  if (!hasFullAccess(ctx.access)) return json({ error: 'forbidden' }, 403)
  if (!isTrustedHostHeader(req.headers.get('host'), deps.extraHosts)) return json({ error: 'untrusted Host header — add this name to SEEYOURAI_DASHBOARD_HOSTS' }, 403)
  // A person's device never reaches this, whatever the gate or router said before.
  if (ctx.scope === 'member' || ctx.person) return json({ error: 'this device is signed in for a person, and cannot do this', reason: 'member-denied' }, 403)
  // A PIN lockout does not take the fingerprint away: status and proofs need a live Owner session and a signature
  // that cannot be guessed. Adding or removing a key still waits out a lockout.
  const locked = sub === 'status' || sub.startsWith('proof/') ? { locked: false as const, retryAfterSec: 0 } : deps.throttle.check(ip, now())
  if (locked.locked) return Response.json({ error: 'too many wrong attempts — wait and try again', retryAfterSec: locked.retryAfterSec }, { status: 429, headers: { 'retry-after': String(locked.retryAfterSec), ...NO_STORE } })
  // `count: false` for a proof: the caller is a live Owner session and a signature cannot be guessed, so a miss must not lock the PIN out.
  const fail = (error: string, status = 400, more: object = {}, count = true) => {
    if (count) deps.throttle.fail(ip, 'admin', now())
    return json({ error, ...more }, status)
  }

  const token = parseCookies(req.headers.get('cookie'))[SESSION_COOKIE]
  const state0 = await loadAuth(deps.authDirPath)
  const rec = token ? await sessionRecord(state0, token, now()) : null
  const sessionKey = token ? await digest(token) : ''
  if (rec?.person || rec?.scope === 'member') return json({ error: 'this device is signed in for a person, and cannot do this', reason: 'member-denied' }, 403)

  if (sub === 'remove') {
    if (Number(req.headers.get('content-length') ?? 0) > MAX_BODY) return json({ error: 'too large' }, 413)
    const body = (await req.json().catch(() => null)) as { id?: unknown } | null
    const id = typeof body?.id === 'string' ? body.id : ''
    const key = (state0.deviceKeys ?? []).find(k => k.id === id)
    if (!key) return json({ error: 'no such key' }, 404)
    // The key's own session may remove it (a phone that lost its biometrics); otherwise it is the owner's call.
    const own = rec !== null && key.sessionKey === sessionKey
    if (!own) {
      const notOwner = requireOwner(ctx)
      if (notOwner) return notOwner
    }
    let gone = false
    await updateAuth(deps.authDirPath, s => {
      gone = (s.deviceKeys ?? []).some(k => k.id === id)
      return gone ? { ...s, deviceKeys: (s.deviceKeys ?? []).filter(k => k.id !== id) } : null
    })
    if (!gone) return json({ error: 'no such key' }, 404)
    log(`daemon: FINGERPRINT KEY ${id} REMOVED by ${ip ?? 'local'}`)
    return json({ ok: true })
  }

  // Everything else is the Owner's own session, and only on https.
  const notOwner = requireOwner(ctx)
  if (notOwner) return notOwner
  if (!rec || sessionScope(rec, now()) !== 'owner') return json({ error: 'only an Owner device can use a fingerprint key', reason: 'owner-only' }, 403)

  const mine = (state0.deviceKeys ?? []).find(k => k.sessionKey === sessionKey && Object.hasOwn(state0.sessions, k.sessionKey))
  if (sub === 'status') {
    const { canEnroll, reason } = enrollability(state0, rec, now(), isDirectLocal(req, ctx.peerIp !== undefined ? ctx.peerIp : deps.peerIp), deps.origin.startsWith('https://'))
    return json({ enrolled: !!mine, keyId: mine?.id ?? null, canEnroll, ...(reason ? { reason } : {}) })
  }

  if (rec.secure !== true) {
    if (!deps.origin.startsWith('https://')) return json({ error: 'a fingerprint key is added only on the https address: open this dashboard there', reason: 'needs-https' }, 403)
    // On https, but this session was made before sign-ins were marked secure: a new sign-in is marked, so ask for one.
    return requireFreshProof({ ...ctx, proofAt: undefined }, now(), 'add a fingerprint')!
  }

  if (sub === 'enroll/begin') {
    const stale = requireFreshProof({ ...ctx, proofAt: lastProofAt(rec) }, now() + BEGIN_PROOF_LEFT_MS, 'add a fingerprint')
    if (stale) return stale
    return json({ challenge: newKeyChallenge(sessionKey, 'enroll', now()) })
  }

  if (sub === 'proof/begin') {
    if (!mine) return json({ error: 'no fingerprint key for this session', reason: 'no-key' }, 404)
    return json({ challenge: newKeyChallenge(sessionKey, 'proof', now(), mine.id), keyId: mine.id })
  }

  // finish: both read a body.
  if (Number(req.headers.get('content-length') ?? 0) > (sub === 'enroll/finish' ? MAX_ENROLL_BODY : MAX_BODY)) return json({ error: 'too large' }, 413)
  const body = (await req.json().catch(() => null)) as { challenge?: unknown; publicKey?: unknown; signature?: unknown; label?: unknown; attestation?: unknown } | null
  const str = (v: unknown): v is string => typeof v === 'string' && v !== '' && v.length <= 1024
  if (!body || !str(body.challenge) || !str(body.signature)) return fail('malformed request')
  const sig = b64(body.signature)
  if (!sig) return fail('malformed signature')
  const t = now()

  if (sub === 'enroll/finish') {
    if (!str(body.publicKey)) return fail('malformed request')
    const stale = requireFreshProof({ ...ctx, proofAt: lastProofAt(rec) }, t, 'add a fingerprint')
    if (stale) return stale
    const begun = takeKeyChallenge(body.challenge, sessionKey, 'enroll', t)
    if (!begun) return fail('stale or unknown challenge', 400, { reason: 'stale-challenge' })
    const spki = b64(body.publicKey)
    if (!spki) return fail('the public key could not be read')
    try { await crypto.subtle.importKey('spki', spki, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']) } catch { return fail('the public key must be a P-256 key') }
    if (!(await verifyDeviceKeySignature(spki, sig, deviceKeyMessage('enroll', deps.origin, body.challenge)))) return fail('the signature does not match this key, this challenge and this address')
    // The attestation chain is kept, not checked (a later step will): shape and size only.
    const att = body.attestation
    if (att !== undefined && !(Array.isArray(att) && att.length <= MAX_CERTS && att.every(c => typeof c === 'string' && c.length > 0 && c.length <= MAX_CERT_CHARS && /^[A-Za-z0-9+/_-]+={0,2}$/.test(c)))) return fail('the attestation is not in the form expected')
    const entry: DeviceKeyRecord = {
      id: newKeyId(), sessionKey, ...(rec.deviceId ? { deviceId: rec.deviceId } : {}), origin: deps.origin,
      publicKeySpki: toB64Url(spki), label: cleanLabel(body.label) || 'Fingerprint', createdAt: t, lastUsedAt: null,
      ...(Array.isArray(att) && att.length ? { attestation: att as string[] } : {}),
    }
    let done = false
    await updateAuth(deps.authDirPath, s => {
      const cur = Object.hasOwn(s.sessions, sessionKey) ? s.sessions[sessionKey] : undefined
      // Re-checked under the lock: the session may have ended or been signed out of since the begin.
      if (!cur || cur.expiresAt <= t || cur.secure !== true || begun.madeAt <= s.logoutAllAt || sessionScope(cur, t) !== 'owner') return null
      const proof = lastProofAt(cur)
      if (proof === undefined || t - proof < 0 || t - proof >= 5 * 60 * 1000) return null
      done = true
      const device = cur.name || cur.device || cur.label
      // One key per session; a key whose session has gone is dropped.
      const kept = (s.deviceKeys ?? []).filter(k => Object.hasOwn(s.sessions, k.sessionKey) && k.sessionKey !== sessionKey)
      return {
        ...s,
        deviceKeys: [...kept, entry],
        ownerNotices: [...(s.ownerNotices ?? []), { id: toB64Url(crypto.getRandomValues(new Uint8Array(9))), at: t, device: `${device} (fingerprint key added)`, handle: sessionHandle(sessionKey, cur), text: `A fingerprint key was added on ${device}. Not you? Revoke.` }],
      }
    })
    if (!done) return json({ error: 'you were signed out or the proof ran out meanwhile: sign in and try again', reason: 'confirm-it-is-you' }, 403)
    log(`daemon: FINGERPRINT KEY ${entry.id} ADDED by ${ip ?? 'local'}`)
    await deps.ownerNotices?.drain().catch(() => {})
    return json({ ok: true, keyId: entry.id })
  }

  // proof/finish
  const begun = takeKeyChallenge(body.challenge, sessionKey, 'proof', t)
  if (!begun || !begun.keyId) return fail('stale or unknown challenge', 400, { reason: 'stale-challenge' }, false)
  const key = (state0.deviceKeys ?? []).find(k => k.id === begun.keyId && k.sessionKey === sessionKey)
  // A key answers only for the computer it was made for.
  if (!key || key.origin !== deps.origin) return fail('no such key', 404, { reason: 'key-mismatch' }, false)
  const spki = b64(key.publicKeySpki)
  if (!spki || !(await verifyDeviceKeySignature(spki, sig, deviceKeyMessage('proof', deps.origin, body.challenge)))) return fail('the fingerprint did not check out', 400, { reason: 'key-mismatch' }, false)
  let proofAt = 0
  await updateAuth(deps.authDirPath, s => {
    const cur = Object.hasOwn(s.sessions, sessionKey) ? anySession(s, sessionKey) : undefined
    const stored = (s.deviceKeys ?? []).find(k => k.id === key.id)
    // Under the lock: the session still lives, was not signed out since the challenge, and the key is the one that was checked.
    if (!cur || cur.expiresAt <= t || cur.secure !== true || begun.madeAt <= s.logoutAllAt || sessionScope(cur, t) !== 'owner' || !stored || stored.sessionKey !== sessionKey || stored.origin !== deps.origin || stored.publicKeySpki !== key.publicKeySpki) return null
    proofAt = t
    return {
      ...s,
      sessions: { ...s.sessions, [sessionKey]: { ...cur, proofAt: Math.max(t, cur.proofAt ?? 0) } },
      deviceKeys: (s.deviceKeys ?? []).map(k => (k.id === key.id ? { ...k, lastUsedAt: t } : k)),
    }
  })
  if (!proofAt) return json({ error: 'you were signed out meanwhile: sign in again', reason: 'no-session' }, 403)
  // No throttle.succeed: a fingerprint proves the key, not the PIN, so it must not clear anyone's PIN-guess count.
  return json({ ok: true, proofAt })
}
