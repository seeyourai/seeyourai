// The fingerprint proof: a device key enrolled under a fresh proof, and a signed one-time challenge that counts as a
// fresh proof for the session it belongs to. Keys are generated with WebCrypto (a real P-256 key stands in for the
// phone's hardware key); temp homes, an injected clock, nothing real is sent.

import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authRoutes } from '../src/access/auth-routes.ts'
import { SESSION_COOKIE } from '../src/access/cookie.ts'
import { createPinGuard } from '../src/access/pin-guard.ts'
import { hashPassword, revokeSession, saveAuth, withoutPinSessions } from '../src/access/auth-store.ts'
import { deviceKeyMessage, deviceKeyRoutes, KEY_CHALLENGE_TTL_MS } from '../src/access/device-key-routes.ts'
import { deviceRoutes } from '../src/access/device-routes.ts'
import { requireFreshProof, type RouteCtx } from '../src/access/require.ts'
import { authDir, createSession, loadAuth, revokeAllSessions, updateAuth } from '../src/access/auth-store.ts'
import { digest } from '../src/lib/core/secrets.ts'
import { createDeviceRequestStore, revokeOwnerSessions, revokeSessionByHandle, sessionHandle } from '../src/access/device-requests.ts'
import { drainOwnerNotices } from '../src/access/owner-notice.ts'
import { FRESH_PROOF_MS, lastProofAt, scopeAllows } from '../src/access/scope-policy.ts'
import { memberAllows } from '../src/access/member-policy.ts'
import { createThrottle } from '../src/access/throttle.ts'

const dirs: string[] = []
const home = async () => { const d = await mkdtemp(join(tmpdir(), 'sya-dkey-')); dirs.push(d); return authDir(d) }
afterEach(async () => { await Promise.all(dirs.splice(0).map(d => rm(d, { recursive: true, force: true }))) })

const ORIGIN = 'https://demo-host.example:4301'
const NOW = 1_700_000_000_000
let clock = NOW
const ownerCtx = (): RouteCtx => ({ access: 'full', via: 'session', signIn: true, scope: 'owner', peerIp: '100.64.0.7' })

const call = (dir: string, sub: string, body: unknown, token: string | null, o: { ctx?: RouteCtx; origin?: string; throttle?: ReturnType<typeof createThrottle>; method?: string } = {}) => {
  const path = `/api/devices/key/${sub}`
  const method = o.method ?? (sub === 'status' ? 'GET' : 'POST')
  const req = new Request(`https://127.0.0.1:4300${path}`, { method, headers: { host: '127.0.0.1:4300', ...(method === 'POST' ? { 'content-type': 'application/json' } : {}), ...(token ? { cookie: `sya_session=${token}` } : {}) }, ...(method === 'POST' ? { body: JSON.stringify(body) } : {}) })
  return deviceKeyRoutes(req, new URL(`https://127.0.0.1:4300${path}`), o.ctx ?? ownerCtx(), { authDirPath: dir, origin: o.origin ?? ORIGIN, throttle: o.throttle ?? createThrottle({ log: () => {} }), peerIp: '100.64.0.7', now: () => clock, log: () => {} }) as Promise<Response>
}
const j = async (r: Response) => (await r.json()) as Record<string, unknown>

/** What the phone does: a P-256 key, the SPKI, and ECDSA signatures that come out DER-wrapped, as Android's do. */
async function phoneKey() {
  const kp = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair
  const spki = new Uint8Array(await crypto.subtle.exportKey('spki', kp.publicKey))
  const der = (raw: Uint8Array) => {
    const int = (b: Uint8Array) => { let i = 0; while (i < b.length - 1 && b[i] === 0) i++; let v = b.subarray(i); if (v[0]! & 0x80) v = new Uint8Array([0, ...v]); return [0x02, v.length, ...v] }
    const body = [...int(raw.subarray(0, 32)), ...int(raw.subarray(32))]
    return new Uint8Array([0x30, body.length, ...body])
  }
  return {
    publicKey: Buffer.from(spki).toString('base64'),
    sign: async (purpose: 'enroll' | 'proof', challenge: string, origin = ORIGIN) =>
      Buffer.from(der(new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, kp.privateKey, deviceKeyMessage(purpose, origin, challenge) as Uint8Array<ArrayBuffer>)))).toString('base64'),
  }
}

/** A sign-in session made `ageMs` ago. */
const signIn = async (dir: string, o: { ageMs?: number; secure?: boolean; scope?: 'owner' | 'full' | 'chat'; kind?: 'device'; label?: string } = {}) =>
  (await createSession(dir, o.label ?? 'Demo phone', { now: clock - (o.ageMs ?? 0), meta: { method: 'PIN', ...(o.secure === false ? {} : { secure: true }), ...(o.scope ? { scope: o.scope } : {}), ...(o.kind ? { kind: o.kind, requestId: 'a'.repeat(32) } : {}) } }))!

async function enroll(dir: string, token: string, k: Awaited<ReturnType<typeof phoneKey>>, label = 'Demo phone') {
  const b = await j(await call(dir, 'enroll/begin', {}, token))
  return call(dir, 'enroll/finish', { challenge: b.challenge, publicKey: k.publicKey, signature: await k.sign('enroll', b.challenge as string), label }, token)
}
async function prove(dir: string, token: string, k: Awaited<ReturnType<typeof phoneKey>>) {
  const b = await j(await call(dir, 'proof/begin', {}, token))
  return call(dir, 'proof/finish', { challenge: b.challenge, signature: await k.sign('proof', b.challenge as string) }, token)
}

describe('enrolling', () => {
  test('a fresh Owner session on https enrolls; status, notice and one key per session follow', async () => {
    clock = NOW
    const dir = await home()
    const token = await signIn(dir)
    const k = await phoneKey()
    const r = await enroll(dir, token, k, ' Demo\u0007 phone ')
    expect(r.status).toBe(200)
    const state = await loadAuth(dir)
    expect(state.deviceKeys).toHaveLength(1)
    expect(state.deviceKeys![0]).toMatchObject({ label: 'Demo phone', origin: ORIGIN, lastUsedAt: null, sessionKey: await digest(token) })
    expect(state.deviceKeys![0]!.id).toMatch(/^dk_[a-z2-7]{16,}$/)
    expect(await j(await call(dir, 'status', null, token))).toEqual({ enrolled: true, keyId: state.deviceKeys![0]!.id, canEnroll: true })
    // The owner's other devices are told, in the notice's own words.
    const sent: string[] = []
    await drainOwnerNotices(dir, async n => { sent.push(n.text) }, clock, () => {})
    expect(sent).toEqual(['A fingerprint key was added on Demo phone. Not you? Revoke.'])
    // Enrolling again replaces: still one key.
    expect((await enroll(dir, token, await phoneKey())).status).toBe(200)
    expect((await loadAuth(dir)).deviceKeys).toHaveLength(1)
  })
  test('the attestation chain is kept as sent, and a malformed one is refused', async () => {
    clock = NOW
    const dir = await home()
    const token = await signIn(dir)
    const k = await phoneKey()
    const begin = async () => (await j(await call(dir, 'enroll/begin', {}, token))).challenge as string
    const c1 = await begin()
    const bad = await call(dir, 'enroll/finish', { challenge: c1, publicKey: k.publicKey, signature: await k.sign('enroll', c1), attestation: ['not base64!'] }, token)
    expect(bad.status).toBe(400)
    const c2 = await begin()
    const ok = await call(dir, 'enroll/finish', { challenge: c2, publicKey: k.publicKey, signature: await k.sign('enroll', c2), attestation: ['Y2VydDE=', 'Y2VydDI='] }, token)
    expect(ok.status).toBe(200)
    expect((await loadAuth(dir)).deviceKeys![0]!.attestation).toEqual(['Y2VydDE=', 'Y2VydDI='])
  })
  test('refused: no session, Full, Chat, a member, a stale proof, an http session', async () => {
    clock = NOW
    const dir = await home()
    const token = await signIn(dir)
    expect((await call(dir, 'enroll/begin', {}, null)).status).toBe(403)
    expect((await call(dir, 'enroll/begin', {}, token, { ctx: { ...ownerCtx(), scope: 'full' } })).status).toBe(403)
    expect((await call(dir, 'enroll/begin', {}, token, { ctx: { ...ownerCtx(), scope: 'chat' } })).status).toBe(403)
    expect((await call(dir, 'enroll/begin', {}, token, { ctx: { ...ownerCtx(), scope: 'member', person: { id: 'per_aaaaaaaaaaaaaaaaaaaaaaaaaa', agents: [] } as never } })).status).toBe(403)
    // A stored Full session, even if the page says Owner.
    expect((await call(dir, 'enroll/begin', {}, await signIn(dir, { scope: 'full' }))).status).toBe(403)
    // Under a minute of the five left at begin: asked to confirm.
    const old = await signIn(dir, { ageMs: FRESH_PROOF_MS - 30_000 })
    const stale = await call(dir, 'enroll/begin', {}, old)
    expect([stale.status, (await j(stale)).reason]).toEqual([403, 'confirm-it-is-you'])
    // A request that really is plain http: the https message. (An older session on https is below.)
    const http = await call(dir, 'enroll/begin', {}, await signIn(dir, { secure: false }), { origin: 'http://demo-host.example:4301' })
    expect([http.status, (await j(http)).reason]).toEqual([403, 'needs-https'])
    expect((await loadAuth(dir)).deviceKeys ?? []).toHaveLength(0)
  })
  test('the routes are classified Owner for the gate, and a member is never allowed them', () => {
    for (const [m, p] of [['POST', '/api/devices/key/enroll/begin'], ['POST', '/api/devices/key/proof/finish'], ['GET', '/api/devices/key/status']] as const) {
      expect(scopeAllows('full', m, p)).toBe(false)
      expect(scopeAllows('owner', m, p)).toBe(true)
      expect(memberAllows({ personId: 'per_aaaaaaaaaaaaaaaaaaaaaaaaaa', agents: ['helperbot'] }, m, new URL(`https://x${p}`))).toBe(false)
    }
    expect(memberAllows({ personId: 'per_aaaaaaaaaaaaaaaaaaaaaaaaaa', agents: ['helperbot'] }, 'POST', new URL('https://x/api/devices/key/remove'))).toBe(false)
  })
  test("someone else's challenge, a wrong origin, a wrong key, a replay and an old challenge are refused", async () => {
    clock = NOW
    const dir = await home()
    const a = await signIn(dir, { label: 'A' })
    const b = await signIn(dir, { label: 'B' })
    const k = await phoneKey()
    const begun = await j(await call(dir, 'enroll/begin', {}, a))
    const sign = (c: string, o?: string) => k.sign('enroll', c, o)
    // B tries A's challenge.
    expect((await call(dir, 'enroll/finish', { challenge: begun.challenge, publicKey: k.publicKey, signature: await sign(begun.challenge as string), label: 'x' }, b)).status).toBe(400)
    // A signs for another address.
    expect((await call(dir, 'enroll/finish', { challenge: begun.challenge, publicKey: k.publicKey, signature: await sign(begun.challenge as string, 'https://other.example'), label: 'x' }, a)).status).toBe(400)
    // The challenge is spent by that try: no second go.
    expect((await call(dir, 'enroll/finish', { challenge: begun.challenge, publicKey: k.publicKey, signature: await sign(begun.challenge as string), label: 'x' }, a)).status).toBe(400)
    // A signature by a different key than the one offered.
    const b2 = await j(await call(dir, 'enroll/begin', {}, a))
    const other = await phoneKey()
    expect((await call(dir, 'enroll/finish', { challenge: b2.challenge, publicKey: k.publicKey, signature: await other.sign('enroll', b2.challenge as string), label: 'x' }, a)).status).toBe(400)
    // Not a P-256 key at all.
    const b3 = await j(await call(dir, 'enroll/begin', {}, a))
    expect((await call(dir, 'enroll/finish', { challenge: b3.challenge, publicKey: Buffer.from('nope').toString('base64'), signature: await sign(b3.challenge as string), label: 'x' }, a)).status).toBe(400)
    // A challenge past 60 seconds.
    const b4 = await j(await call(dir, 'enroll/begin', {}, a))
    clock = NOW + KEY_CHALLENGE_TTL_MS + 1
    expect((await call(dir, 'enroll/finish', { challenge: b4.challenge, publicKey: k.publicKey, signature: await sign(b4.challenge as string), label: 'x' }, a)).status).toBe(400)
    clock = NOW
    expect((await loadAuth(dir)).deviceKeys ?? []).toHaveLength(0)
  })
  test('failed tries count in the throttle and lock it out', async () => {
    clock = NOW
    const dir = await home()
    const a = await signIn(dir)
    const throttle = createThrottle({ log: () => {} })
    let last = 0
    for (let i = 0; i < 12; i++) last = (await call(dir, 'enroll/finish', { challenge: 'zz', publicKey: 'zz', signature: 'zz' }, a, { throttle })).status
    expect(last).toBe(429)
    // A lockout does not take the fingerprint away: status and a proof still answer.
    expect((await call(dir, 'status', undefined, a, { throttle })).status).toBe(200)
    expect((await call(dir, 'proof/begin', {}, a, { throttle })).status).not.toBe(429)
  })
  test('JSON is required', async () => {
    const dir = await home()
    const req = new Request('https://127.0.0.1:4300/api/devices/key/proof/begin', { method: 'POST', headers: { host: '127.0.0.1:4300', 'content-type': 'text/plain' }, body: '{}' })
    const r = await deviceKeyRoutes(req, new URL(req.url), ownerCtx(), { authDirPath: dir, origin: ORIGIN, throttle: createThrottle({ log: () => {} }), peerIp: '100.64.0.7', now: () => clock, log: () => {} })
    expect(r!.status).toBe(415)
  })
})

describe('proving', () => {
  async function enrolled(ageMs = 0) {
    clock = NOW
    const dir = await home()
    const token = await signIn(dir, { ageMs })
    const k = await phoneKey()
    expect((await enroll(dir, token, k)).status).toBe(200)
    return { dir, token, k }
  }
  test('a good proof sets proofAt and a fresh proof then passes for the window, not past it', async () => {
    const { dir, token, k } = await enrolled()
    clock = NOW + 4 * 60_000
    const r = await prove(dir, token, k)
    expect([r.status, (await j(r)).proofAt]).toEqual([200, clock])
    const state = await loadAuth(dir)
    const rec = state.sessions[await digest(token)]!
    expect(rec.proofAt).toBe(clock)
    expect(state.deviceKeys![0]!.lastUsedAt).toBe(clock)
    // The sign-in was 4 minutes ago; the proof restarts the five.
    expect(requireFreshProof({ ...ownerCtx(), proofAt: lastProofAt(rec) }, clock + FRESH_PROOF_MS - 1000, 'x')).toBeNull()
    expect(requireFreshProof({ ...ownerCtx(), proofAt: lastProofAt(rec) }, clock + FRESH_PROOF_MS + 1000, 'x')).not.toBeNull()
  })
  test('refused: no key, a reused challenge, an old one, a wrong origin, a wrong key', async () => {
    const dir = await home()
    clock = NOW
    const bare = await signIn(dir)
    const nokey = await call(dir, 'proof/begin', {}, bare)
    expect([nokey.status, (await j(nokey)).reason]).toEqual([404, 'no-key'])

    const { dir: d2, token, k } = await enrolled()
    const begin = async () => (await j(await call(d2, 'proof/begin', {}, token))).challenge as string
    const good = await begin()
    const sig = await k.sign('proof', good)
    expect((await call(d2, 'proof/finish', { challenge: good, signature: sig }, token)).status).toBe(200)
    expect((await call(d2, 'proof/finish', { challenge: good, signature: sig }, token)).status).toBe(400)
    const old = await begin()
    clock = NOW + KEY_CHALLENGE_TTL_MS + 1
    expect((await call(d2, 'proof/finish', { challenge: old, signature: await k.sign('proof', old) }, token)).status).toBe(400)
    clock = NOW
    const c3 = await begin()
    expect((await call(d2, 'proof/finish', { challenge: c3, signature: await k.sign('proof', c3, 'https://other.example') }, token)).status).toBe(400)
    const c4 = await begin()
    expect((await call(d2, 'proof/finish', { challenge: c4, signature: await (await phoneKey()).sign('proof', c4) }, token)).status).toBe(400)
    // An enrol signature does not pass as a proof.
    const c5 = await begin()
    expect((await call(d2, 'proof/finish', { challenge: c5, signature: await k.sign('enroll', c5) }, token)).status).toBe(400)
  })
  test('failed fingerprint proofs never count in the throttle, so the PIN stays open', async () => {
    const { dir, token, k } = await enrolled()
    const throttle = createThrottle({ log: () => {} })
    const other = await phoneKey()
    let last: Response | null = null
    for (let i = 0; i < 6; i++) {
      const c = (await j(await call(dir, 'proof/begin', {}, token, { throttle }))).challenge as string
      last = await call(dir, 'proof/finish', { challenge: c, signature: await other.sign('proof', c) }, token, { throttle })
      expect(last.status).toBe(400)
    }
    const stale = await call(dir, 'proof/finish', { challenge: 'unknown', signature: 'zz' }, token, { throttle })
    expect([stale.status, (await j(stale)).reason]).toEqual([400, 'stale-challenge'])
    expect(throttle.check('100.64.0.7', clock).locked).toBe(false)
    // The right key still works afterwards.
    expect((await prove(dir, token, k)).status).toBe(200)
  })
  test('refused when the session ended, or everyone was signed out, between begin and finish', async () => {
    const { dir, token, k } = await enrolled()
    const c = (await j(await call(dir, 'proof/begin', {}, token))).challenge as string
    const sig = await k.sign('proof', c)
    await revokeSessionByHandle(dir, sessionHandle(await digest(token), (await loadAuth(dir)).sessions[await digest(token)]!))
    expect((await call(dir, 'proof/finish', { challenge: c, signature: sig }, token)).status).toBe(403)

    const e = await enrolled()
    const c2 = (await j(await call(e.dir, 'proof/begin', {}, e.token))).challenge as string
    const sig2 = await e.k.sign('proof', c2)
    clock = NOW + 1000
    await revokeAllSessions(e.dir, clock, await digest(e.token)) // this one stays signed in, but the challenge predates the sign-out
    expect((await call(e.dir, 'proof/finish', { challenge: c2, signature: sig2 }, e.token)).status).toBe(403)
    expect((await loadAuth(e.dir)).sessions[await digest(e.token)]!.proofAt).toBeUndefined()
    clock = NOW
  })
  test('a key made for another address of this dashboard does not answer here', async () => {
    const { dir, token, k } = await enrolled()
    const other = 'https://other.example'
    const c = (await j(await call(dir, 'proof/begin', {}, token, { origin: other }))).challenge as string
    const r = await call(dir, 'proof/finish', { challenge: c, signature: await k.sign('proof', c, other) }, token, { origin: other })
    expect(r.status).toBe(404)
    expect((await loadAuth(dir)).sessions[await digest(token)]!.proofAt).toBeUndefined()
  })
  test('refused when the key was replaced between begin and finish', async () => {
    const { dir, token, k } = await enrolled()
    const c = (await j(await call(dir, 'proof/begin', {}, token))).challenge as string
    const sig = await k.sign('proof', c)
    // The phone enrols a new key (a new id and key) before the answer arrives.
    expect((await enroll(dir, token, await phoneKey())).status).toBe(200)
    expect((await call(dir, 'proof/finish', { challenge: c, signature: sig }, token)).status).toBe(404)
    expect((await loadAuth(dir)).sessions[await digest(token)]!.proofAt).toBeUndefined()
  })
  test('an approved device session has no fresh proof of its own, and gets one only through its key', async () => {
    clock = NOW
    const dir = await home()
    const token = await signIn(dir, { kind: 'device', scope: 'owner' })
    const key = await digest(token)
    const rec0 = (await loadAuth(dir)).sessions[key]!
    expect(lastProofAt(rec0)).toBeUndefined()
    // It cannot enrol itself: nothing it holds is a fresh proof.
    const b = await call(dir, 'enroll/begin', {}, token)
    expect([b.status, (await j(b)).reason]).toEqual([403, 'confirm-it-is-you'])
    // With a key (enrolled under a sign-in before), the fingerprint is its proof.
    const k = await phoneKey()
    await updateAuth(dir, s => ({ ...s, deviceKeys: [{ id: 'dk_test', sessionKey: key, origin: ORIGIN, publicKeySpki: k.publicKey.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''), label: 'x', createdAt: clock, lastUsedAt: null }] }))
    const r = await prove(dir, token, k)
    expect(r.status).toBe(200)
    expect(lastProofAt((await loadAuth(dir)).sessions[key]!)).toBe(clock)
  })
})

describe('lastProofAt', () => {
  test('unchanged when proofAt is unset: a sign-in counts by its age, a device by nothing', () => {
    expect(lastProofAt({ createdAt: 100 })).toBe(100)
    expect(lastProofAt({ createdAt: 100, kind: 'device' })).toBeUndefined()
  })
  test('the later of the sign-in and the fingerprint', () => {
    expect(lastProofAt({ createdAt: 100, proofAt: 300 })).toBe(300)
    expect(lastProofAt({ createdAt: 500, proofAt: 300 })).toBe(500)
    expect(lastProofAt({ createdAt: 100, proofAt: 300, kind: 'device' })).toBe(300)
  })
})

describe('listing, removing, ending', () => {
  test('GET /api/devices lists the keys with handle and mine; remove works for the owner and for the key itself', async () => {
    clock = NOW
    const dir = await home()
    const a = await signIn(dir, { label: 'A' })
    const b = await signIn(dir, { label: 'B' })
    await enroll(dir, a, await phoneKey(), 'First phone')
    await enroll(dir, b, await phoneKey(), 'Second phone')
    const store = createDeviceRequestStore(dir)
    const list = async (token: string) => {
      const req = new Request('https://127.0.0.1:4300/api/devices', { headers: { host: '127.0.0.1:4300', cookie: `sya_session=${token}` } })
      const r = await deviceRoutes(req, new URL(req.url), ownerCtx(), { authDirPath: dir, store, notifier: { kind: 'none', describe: 'none' }, throttle: createThrottle({ log: () => {} }), polls: { check: () => ({ ok: true }) }, peerIp: '100.64.0.7', secure: true, now: () => clock, tlsInfo: async () => undefined } as never)
      return (await j(r!)).deviceKeys as { id: string; label: string; handle: string; mine: boolean }[]
    }
    const keys = await list(a)
    expect(keys.map(k => [k.label, k.mine]).sort()).toEqual([['First phone', true], ['Second phone', false]])
    expect(keys.every(k => /^s-/.test(k.handle))).toBe(true)
    // B's own session removes B's key without a fresh proof; A (Owner) removes A's.
    const bKey = keys.find(k => k.label === 'Second phone')!.id
    const aKey = keys.find(k => k.label === 'First phone')!.id
    clock = NOW + 3_600_000
    const notOwnerCtx: RouteCtx = { access: 'full', via: 'session', signIn: true, scope: 'chat', peerIp: '100.64.0.7' }
    expect((await call(dir, 'remove', { id: aKey }, b, { ctx: notOwnerCtx })).status).toBe(403)
    expect((await call(dir, 'remove', { id: bKey }, b, { ctx: notOwnerCtx })).status).toBe(200)
    expect((await call(dir, 'remove', { id: aKey }, a)).status).toBe(200)
    expect((await call(dir, 'remove', { id: aKey }, a)).status).toBe(404)
    expect((await loadAuth(dir)).deviceKeys).toEqual([])
  })
  test('revoking a session, sign out all owners and log out all drop the keys of the sessions they end', async () => {
    clock = NOW
    const dir = await home()
    const t1 = await signIn(dir, { label: 'one' })
    const t2 = await signIn(dir, { label: 'two' })
    const t3 = await signIn(dir, { label: 'three' })
    for (const t of [t1, t2, t3]) await enroll(dir, t, await phoneKey())
    const s = await loadAuth(dir)
    expect(s.deviceKeys).toHaveLength(3)
    await revokeSessionByHandle(dir, sessionHandle(await digest(t1), s.sessions[await digest(t1)]!))
    expect((await loadAuth(dir)).deviceKeys!.map(k => k.sessionKey).sort()).toEqual([await digest(t2), await digest(t3)].sort())
    await revokeAllSessions(dir, clock + 1, await digest(t2))
    expect((await loadAuth(dir)).deviceKeys!.map(k => k.sessionKey)).toEqual([await digest(t2)])
    await revokeOwnerSessions(dir, clock + 2)
    expect((await loadAuth(dir)).deviceKeys).toEqual([])
  })
  test('a key whose session is gone is pruned on the next enrol', async () => {
    clock = NOW
    const dir = await home()
    const t1 = await signIn(dir)
    await enroll(dir, t1, await phoneKey())
    await updateAuth(dir, s => ({ ...s, sessions: {} }))
    const t2 = await signIn(dir, { label: 'two' })
    await enroll(dir, t2, await phoneKey())
    expect((await loadAuth(dir)).deviceKeys!.map(k => k.sessionKey)).toEqual([await digest(t2)])
  })
})

describe('a new sign-in keeps the fingerprint key (U1)', () => {
  const PIN = '482913'
  const pinSignIn = async (dir: string, cookie: string | null, ip = '100.64.0.7') => {
    const req = new Request(`${ORIGIN}/auth/pin`, { method: 'POST', headers: { host: 'demo-host.example:4301', 'content-type': 'application/json', ...(cookie ? { cookie: `${SESSION_COOKIE}=${cookie}` } : {}) }, body: JSON.stringify({ pin: PIN }) })
    const r = (await authRoutes(req, new URL(req.url), { peerIp: ip }, { authDirPath: dir, origin: ORIGIN, peerIp: ip, pinGuard: createPinGuard({ log: () => {} }) }))!
    expect(r.status).toBe(200)
    return /sya_session=([^;]+)/.exec(r.headers.get('set-cookie') ?? '')![1]!
  }
  const setup = async () => {
    clock = Date.now()
    const dir = await home()
    await saveAuth(dir, { ...(await loadAuth(dir)), pinHash: await hashPassword(PIN), remoteSignIn: { pin: true } } as never)
    const old = await pinSignIn(dir, null)
    clock = Date.now() + 1
    const k = await phoneKey()
    const er = await enroll(dir, old, k)
    expect(er.status).toBe(200)
    return { dir, old, k }
  }

  test('PIN sign-in with the old cookie moves the key; proof works and the old session is gone', async () => {
    const { dir, old, k } = await setup()
    const before = (await loadAuth(dir)).deviceKeys![0]!
    const fresh = await pinSignIn(dir, old)
    clock = Date.now() + 1
    expect(fresh).not.toBe(old)
    const state = await loadAuth(dir)
    expect(state.deviceKeys).toHaveLength(1)
    expect(state.deviceKeys![0]).toMatchObject({ id: before.id, sessionKey: await digest(fresh) })
    expect(Object.hasOwn(state.sessions, await digest(old))).toBe(false)
    expect(await j(await call(dir, 'status', null, fresh))).toMatchObject({ enrolled: true, keyId: before.id })
    expect((await prove(dir, fresh, k)).status).toBe(200)
    // The old cookie no longer works.
    expect((await call(dir, 'status', null, old)).status).toBe(403)
  })
  test("a stranger's sign-in without the old cookie moves nothing", async () => {
    const { dir, old } = await setup()
    const other = await pinSignIn(dir, null)
    clock = Date.now() + 1
    const state = await loadAuth(dir)
    expect(state.deviceKeys![0]!.sessionKey).toBe(await digest(old))
    expect(Object.hasOwn(state.sessions, await digest(old))).toBe(true)
    expect(await j(await call(dir, 'status', null, other))).toMatchObject({ enrolled: false })
  })
  test('a key never moves from a session that is not an Owner one', async () => {
    const { dir, old } = await setup()
    // The same session, now a Full one: its key stays where it was.
    await updateAuth(dir, s => ({ ...s, sessions: { ...s.sessions, [Object.keys(s.sessions).find(k => s.deviceKeys!.some(d => d.sessionKey === k))!]: { ...s.sessions[Object.keys(s.sessions).find(k => s.deviceKeys!.some(d => d.sessionKey === k))!]!, scope: 'full' } } }))
    await pinSignIn(dir, old)
    const state = await loadAuth(dir)
    expect(state.deviceKeys![0]!.sessionKey).toBe(await digest(old))
  })
  test('a key does not follow across origins', async () => {
    const { dir, old } = await setup()
    await updateAuth(dir, s => ({ ...s, deviceKeys: s.deviceKeys!.map(k => ({ ...k, origin: 'https://other-host.example:4301' })) }))
    const fresh = await pinSignIn(dir, old)
    clock = Date.now() + 1
    expect((await loadAuth(dir)).deviceKeys![0]!.sessionKey).toBe(await digest(old))
    expect(await j(await call(dir, 'status', null, fresh))).toMatchObject({ enrolled: false })
  })
})

describe('keys end with their session (S2)', () => {
  test('revoking the session, a PIN change and a new sign-in prune keys whose session is gone', async () => {
    clock = Date.now()
    const dir = await home()
    const a = await signIn(dir)
    expect((await enroll(dir, a, await phoneKey())).status).toBe(200)
    await revokeSession(dir, a)
    expect((await loadAuth(dir)).deviceKeys).toEqual([])
    // A PIN change ends PIN sessions, and their keys.
    const b = await signIn(dir)
    expect((await enroll(dir, b, await phoneKey())).status).toBe(200)
    await updateAuth(dir, s => { const next = { ...s, sessions: withoutPinSessions(s.sessions) }; return { ...next, deviceKeys: s.deviceKeys!.filter(k => Object.hasOwn(next.sessions, k.sessionKey)) } })
    expect((await loadAuth(dir)).deviceKeys).toEqual([])
    // Orphan keys are dropped by the next sign-in.
    const c = await signIn(dir)
    expect((await enroll(dir, c, await phoneKey())).status).toBe(200)
    await updateAuth(dir, s => ({ ...s, deviceKeys: [...s.deviceKeys!, { ...s.deviceKeys![0]!, id: 'dk_orphan', sessionKey: 'gone' }] }))
    await signIn(dir)
    expect((await loadAuth(dir)).deviceKeys!.map(k => k.id)).not.toContain('dk_orphan')
  })
})

describe('status says whether a fingerprint can be added (U2)', () => {
  test('a session from before sign-ins were marked secure, on https, can add after signing in again; on plain http it cannot', async () => {
    clock = NOW
    const dir = await home()
    await updateAuth(dir, s => ({ ...s, remoteSignIn: { pin: true } }))
    const old = await signIn(dir, { secure: false })
    expect(await j(await call(dir, 'status', null, old))).toEqual({ enrolled: false, keyId: null, canEnroll: true })
    const begin = await call(dir, 'enroll/begin', {}, old)
    const b = await j(begin)
    expect([begin.status, b.reason]).toEqual([403, 'confirm-it-is-you'])
    expect(b.error).not.toMatch(/https/)
    const plain = await j(await call(dir, 'status', null, old, { origin: 'http://demo-host.example:4301' }))
    expect(plain.canEnroll).toBe(false)
    expect(plain.reason).toMatch(/https/)
    // With no way to sign in again, even on https, there is a reason and no button.
    await updateAuth(dir, s => ({ ...s, remoteSignIn: { pin: false } }))
    expect((await j(await call(dir, 'status', null, old))).canEnroll).toBe(false)
  })
  test('an approved device with a stale proof can add by signing in when a way is open; with none it cannot, with a reason', async () => {
    clock = Date.now()
    const dir = await home()
    const dev = await signIn(dir, { kind: 'device', scope: 'owner' })
    const s1 = await j(await call(dir, 'status', null, dev))
    expect(s1.canEnroll).toBe(false)
    expect(typeof s1.reason).toBe('string')
    await updateAuth(dir, s => ({ ...s, remoteSignIn: { pin: true } }))
    expect((await j(await call(dir, 'status', null, dev))).canEnroll).toBe(true)
    await updateAuth(dir, s => ({ ...s, remoteSignIn: { pin: false } }))
    // A sign-in session whose proof ran out, with no passkey and no remote PIN or password: no way back.
    const old = await signIn(dir, { ageMs: 10 * 60_000 })
    const s2 = await j(await call(dir, 'status', null, old))
    expect(s2.canEnroll).toBe(false)
    expect(typeof s2.reason).toBe('string')
    // With a remote PIN open it can.
    await updateAuth(dir, s => ({ ...s, remoteSignIn: { pin: true } }))
    expect((await j(await call(dir, 'status', null, old))).canEnroll).toBe(true)
  })
})
