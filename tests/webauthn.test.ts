// Passkey verification. This is the file that decides whether someone gets into
// the fleet, so the tests build REAL keys and REAL signatures with WebCrypto and
// verify them end to end — a mocked crypto layer here would test nothing that
// matters.

import { describe, expect, test } from 'bun:test'
import {
  derToRawEcdsa,
  parseAuthenticatorData,
  rpIdFromOrigin,
  verifyAssertion,
  verifyClientData,
} from '../src/access/webauthn.ts'
import { type StoredCredential } from '../src/access/auth-store.ts'
import { toB64Url } from '../src/lib/core/secrets.ts'

const RP_ID = 'host.example.ts.net'
const ORIGIN = `https://${RP_ID}:4301`

async function sha256(b: Uint8Array | string): Promise<Uint8Array> {
  const src = typeof b === 'string' ? new TextEncoder().encode(b) : b
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(src) as Uint8Array<ArrayBuffer>))
}

/** Build the 37-byte authenticatorData prefix a real authenticator would send. */
async function makeAuthData(opts: { rpId?: string; up?: boolean; uv?: boolean; signCount?: number } = {}): Promise<Uint8Array> {
  const rpIdHash = await sha256(opts.rpId ?? RP_ID)
  const flags = (opts.up === false ? 0 : 0x01) | (opts.uv === false ? 0 : 0x04)
  const out = new Uint8Array(37)
  out.set(rpIdHash, 0)
  out[32] = flags
  new DataView(out.buffer).setUint32(33, opts.signCount ?? 0, false)
  return out
}

/** Wrap a raw r‖s signature in DER, the way an authenticator actually emits it. */
function rawToDer(raw: Uint8Array): Uint8Array {
  const enc = (v: Uint8Array) => {
    let i = 0
    while (i < v.length - 1 && v[i] === 0) i++ // drop leading zeros
    let b = v.subarray(i)
    if (b[0]! & 0x80) b = new Uint8Array([0, ...b]) // DER INTEGERs are signed
    return new Uint8Array([0x02, b.length, ...b])
  }
  const r = enc(raw.subarray(0, 32))
  const s = enc(raw.subarray(32))
  return new Uint8Array([0x30, r.length + s.length, ...r, ...s])
}

/** A complete, valid login attempt against a freshly generated passkey. */
async function makeCeremony(overrides: { challenge?: string; origin?: string; rpId?: string; signCount?: number } = {}) {
  const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair
  const spki = new Uint8Array(await crypto.subtle.exportKey('spki', pair.publicKey))
  const challenge = overrides.challenge ?? toB64Url(crypto.getRandomValues(new Uint8Array(32)))
  const clientDataJson = JSON.stringify({
    type: 'webauthn.get',
    challenge,
    origin: overrides.origin ?? ORIGIN,
  })
  const authenticatorData = await makeAuthData({ rpId: overrides.rpId, signCount: overrides.signCount })
  const signed = new Uint8Array([...authenticatorData, ...(await sha256(clientDataJson))])
  const rawSig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey, signed))

  const credential: StoredCredential = {
    id: 'cred-1',
    publicKeySpki: toB64Url(spki),
    algorithm: -7,
    label: 'Test device',
    createdAt: 0,
    lastUsedAt: null,
    signCount: 0,
  }
  return { credential, clientDataJson, authenticatorData, signature: rawToDer(rawSig), challenge }
}

describe('verifyAssertion — the real thing', () => {
  test('accepts a genuine signature from the enrolled key', async () => {
    const c = await makeCeremony()
    const r = await verifyAssertion({
      credential: c.credential,
      clientDataJson: c.clientDataJson,
      authenticatorData: c.authenticatorData,
      signature: c.signature,
      expectedChallenge: c.challenge,
      expectedOrigin: ORIGIN,
      expectedRpId: RP_ID,
    })
    expect(r.ok).toBe(true)
  })

  test('rejects a replayed challenge', async () => {
    const c = await makeCeremony()
    const r = await verifyAssertion({
      credential: c.credential,
      clientDataJson: c.clientDataJson,
      authenticatorData: c.authenticatorData,
      signature: c.signature,
      expectedChallenge: toB64Url(crypto.getRandomValues(new Uint8Array(32))), // a different ceremony
      expectedOrigin: ORIGIN,
      expectedRpId: RP_ID,
    })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.reason).toContain('challenge')
  })

  test('rejects a signature produced for another origin — the phishing case', async () => {
    const c = await makeCeremony({ origin: 'https://evil.example.com' })
    const r = await verifyAssertion({
      credential: c.credential,
      clientDataJson: c.clientDataJson,
      authenticatorData: c.authenticatorData,
      signature: c.signature,
      expectedChallenge: c.challenge,
      expectedOrigin: ORIGIN,
      expectedRpId: RP_ID,
    })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.reason).toContain('origin')
  })

  test('rejects an assertion whose rpIdHash is for a different site', async () => {
    const c = await makeCeremony({ rpId: 'other.example.ts.net' })
    const r = await verifyAssertion({
      credential: c.credential,
      clientDataJson: c.clientDataJson,
      authenticatorData: c.authenticatorData,
      signature: c.signature,
      expectedChallenge: c.challenge,
      expectedOrigin: ORIGIN,
      expectedRpId: RP_ID,
    })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.reason).toContain('rpIdHash')
  })

  test('rejects a tampered signature', async () => {
    const c = await makeCeremony()
    const bad = new Uint8Array(c.signature)
    bad[bad.length - 1] = (bad[bad.length - 1] ?? 0) ^ 0xff
    const r = await verifyAssertion({
      credential: c.credential,
      clientDataJson: c.clientDataJson,
      authenticatorData: c.authenticatorData,
      signature: bad,
      expectedChallenge: c.challenge,
      expectedOrigin: ORIGIN,
      expectedRpId: RP_ID,
    })
    expect(r.ok).toBe(false)
  })

  test('rejects a signature verified against someone else’s key', async () => {
    const mine = await makeCeremony()
    const theirs = await makeCeremony()
    const r = await verifyAssertion({
      credential: theirs.credential, // wrong key for this signature
      clientDataJson: mine.clientDataJson,
      authenticatorData: mine.authenticatorData,
      signature: mine.signature,
      expectedChallenge: mine.challenge,
      expectedOrigin: ORIGIN,
      expectedRpId: RP_ID,
    })
    expect(r.ok).toBe(false)
  })

  test('rejects a counter that went backwards — the cloned-credential signal', async () => {
    const c = await makeCeremony({ signCount: 5 })
    const r = await verifyAssertion({
      credential: { ...c.credential, signCount: 9 }, // we have seen 9 already
      clientDataJson: c.clientDataJson,
      authenticatorData: c.authenticatorData,
      signature: c.signature,
      expectedChallenge: c.challenge,
      expectedOrigin: ORIGIN,
      expectedRpId: RP_ID,
    })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.reason).toContain('counter')
  })

  test('allows a permanently-zero counter — Touch ID and Android do this', async () => {
    // Rejecting 0 as "did not advance" would lock out precisely the platform
    // authenticators this feature is built around.
    const c = await makeCeremony({ signCount: 0 })
    const r = await verifyAssertion({
      credential: { ...c.credential, signCount: 0 },
      clientDataJson: c.clientDataJson,
      authenticatorData: c.authenticatorData,
      signature: c.signature,
      expectedChallenge: c.challenge,
      expectedOrigin: ORIGIN,
      expectedRpId: RP_ID,
    })
    expect(r.ok).toBe(true)
  })

  test('requires user verification by default, and can be relaxed', async () => {
    const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair
    const spki = new Uint8Array(await crypto.subtle.exportKey('spki', pair.publicKey))
    const challenge = toB64Url(crypto.getRandomValues(new Uint8Array(32)))
    const clientDataJson = JSON.stringify({ type: 'webauthn.get', challenge, origin: ORIGIN })
    const authenticatorData = await makeAuthData({ uv: false }) // presence only, no biometric
    const signed = new Uint8Array([...authenticatorData, ...(await sha256(clientDataJson))])
    const sig = rawToDer(new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey, signed)))
    const credential: StoredCredential = {
      id: 'c', publicKeySpki: toB64Url(spki), algorithm: -7, label: 'l', createdAt: 0, lastUsedAt: null, signCount: 0,
    }
    const base = { credential, clientDataJson, authenticatorData, signature: sig, expectedChallenge: challenge, expectedOrigin: ORIGIN, expectedRpId: RP_ID }

    const strict = await verifyAssertion(base)
    expect(strict.ok).toBe(false)
    if (!strict.ok) expect(strict.reason).toContain('user verification')

    const relaxed = await verifyAssertion({ ...base, requireUserVerification: false })
    expect(relaxed.ok).toBe(true)
  })
})

describe('derToRawEcdsa', () => {
  test('round-trips real signatures, including the high-bit padding cases', async () => {
    // 200 signatures so the ~50% of r/s values with a high bit set — the ones
    // that carry DER's leading 0x00 — are certain to be exercised.
    const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair
    for (let i = 0; i < 200; i++) {
      const raw = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey, new Uint8Array([i])))
      const back = derToRawEcdsa(rawToDer(raw))
      expect(back).not.toBeNull()
      expect(Array.from(back!)).toEqual(Array.from(raw))
    }
  })

  test('returns null on malformed input rather than throwing', () => {
    expect(derToRawEcdsa(new Uint8Array([]))).toBeNull()
    expect(derToRawEcdsa(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]))).toBeNull()
    expect(derToRawEcdsa(new Uint8Array([0x30, 0x02, 0x02, 0x40]))).toBeNull()
  })
})

describe('parseAuthenticatorData', () => {
  test('reads flags and counter, and refuses a truncated buffer', async () => {
    const d = await makeAuthData({ signCount: 42 })
    const p = parseAuthenticatorData(d)
    expect(p?.signCount).toBe(42)
    expect(p?.userPresent).toBe(true)
    expect(p?.userVerified).toBe(true)
    expect(parseAuthenticatorData(new Uint8Array(36))).toBeNull()
  })
})

describe('verifyClientData', () => {
  test('rejects a registration response replayed into the login path', () => {
    const json = JSON.stringify({ type: 'webauthn.create', challenge: 'abc', origin: ORIGIN })
    const r = verifyClientData(json, { type: 'webauthn.get', challenge: 'abc', origin: ORIGIN })
    expect(r.ok).toBe(false)
  })

  test('tolerates base64 padding differences in the challenge', () => {
    const json = JSON.stringify({ type: 'webauthn.get', challenge: 'abc=', origin: ORIGIN })
    expect(verifyClientData(json, { type: 'webauthn.get', challenge: 'abc', origin: ORIGIN }).ok).toBe(true)
  })

  test('does not throw on garbage', () => {
    expect(verifyClientData('not json', { type: 'webauthn.get', challenge: 'a', origin: ORIGIN }).ok).toBe(false)
  })
})

describe('rpIdFromOrigin — why this feature needed HTTPS first', () => {
  test('accepts the tailnet name', () => {
    const r = rpIdFromOrigin('https://alphabot.tail1234.ts.net:4301')
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.rpId).toBe('alphabot.tail1234.ts.net')
  })

  test('refuses an IP address, with an explanation', () => {
    const r = rpIdFromOrigin('https://100.101.102.103:4301')
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.reason).toContain('IP address')
  })

  test('refuses plain http, and points at the fix', () => {
    const r = rpIdFromOrigin('http://alphabot.tail1234.ts.net:4300')
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.reason).toContain('tls setup')
  })

  test('allows localhost, which browsers treat as a secure context', () => {
    expect(rpIdFromOrigin('http://localhost:4300').ok).toBe(true)
  })
})
