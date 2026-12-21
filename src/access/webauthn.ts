// Passkey verification without a WebAuthn library or CBOR parser: at registration
// getPublicKey() gives SPKI DER bytes that WebCrypto imports directly.
//
// Attestation is not verified (the signature shows it is the authenticator that
// enrolled, not which model). Assertions are fully verified.

import { type StoredCredential } from './auth-store.ts'
import { fromB64Url } from '../lib/core/secrets.ts'

// The server program has no DOM types; these are the WebCrypto shapes we pass.
type KeyImportParams = { name: string; namedCurve?: string; hash?: string }
type VerifyParams = { name: string; hash?: string }

/** Bytes as WebCrypto wants them, without dragging in DOM's BufferSource. */
type Bytes = Uint8Array<ArrayBuffer>
const bytes = (u: Uint8Array): Bytes => new Uint8Array(u) as Bytes

/** COSE algorithm identifiers we accept, and their WebCrypto equivalents. */
const ALGORITHMS: Record<number, { name: string; params: KeyImportParams; verify: VerifyParams }> = {
  // ES256 — what every platform authenticator (Touch ID, Android, iCloud) uses.
  [-7]: {
    name: 'ES256',
    params: { name: 'ECDSA', namedCurve: 'P-256' },
    verify: { name: 'ECDSA', hash: 'SHA-256' },
  },
  // RS256 — some security keys and older Windows Hello.
  [-257]: {
    name: 'RS256',
    params: { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    verify: { name: 'RSASSA-PKCS1-v1_5' },
  },
}

export function isSupportedAlgorithm(alg: number): boolean {
  return alg in ALGORITHMS
}

/** The COSE ids we advertise in the credential creation options, in preference order. */
export const SUPPORTED_ALGORITHMS = [-7, -257]

export type ClientData = {
  type: string
  challenge: string
  origin: string
  crossOrigin?: boolean
}

export type VerifyResult = { ok: true; signCount: number } | { ok: false; reason: string }

/**
 * The fixed prefix of authenticatorData; extensions after it are ignored.
 *
 *   [0..32)  rpIdHash: SHA-256 of the Relying Party ID
 *   [32]     flags: bit 0 user present, bit 2 user verified
 *   [33..37) signCount, big-endian
 */
export function parseAuthenticatorData(data: Uint8Array): { rpIdHash: Uint8Array; userPresent: boolean; userVerified: boolean; signCount: number } | null {
  if (data.length < 37) return null
  const flags = data[32]!
  const view = new DataView(data.buffer, data.byteOffset + 33, 4)
  return {
    rpIdHash: data.subarray(0, 32),
    userPresent: (flags & 0x01) !== 0,
    userVerified: (flags & 0x04) !== 0,
    signCount: view.getUint32(0, false),
  }
}

async function sha256(input: Uint8Array | string): Promise<Uint8Array> {
  const src = typeof input === 'string' ? new TextEncoder().encode(input) : input
  return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes(src)))
}

export function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!
  return diff === 0
}

/** clientDataJSON, for registration and authentication. The challenge stops a replay, the
 *  origin stops a phishing page from relaying a signature. */
export function verifyClientData(
  clientDataJson: string,
  expected: { type: 'webauthn.create' | 'webauthn.get'; challenge: string; origin: string },
): { ok: true } | { ok: false; reason: string } {
  let parsed: ClientData
  try {
    parsed = JSON.parse(clientDataJson) as ClientData
  } catch {
    return { ok: false, reason: 'clientDataJSON is not valid JSON' }
  }
  if (parsed.type !== expected.type) return { ok: false, reason: `wrong ceremony type: ${parsed.type}` }
  // Both are base64url of the same random bytes; compare as strings after
  // stripping any padding a client may have included.
  const strip = (s: string) => s.replace(/=+$/, '')
  if (strip(parsed.challenge) !== strip(expected.challenge)) return { ok: false, reason: 'challenge mismatch (replay or stale ceremony)' }
  if (parsed.origin !== expected.origin) return { ok: false, reason: `origin mismatch: ${parsed.origin}` }
  return { ok: true }
}

/** Verify an assertion (the login). Cheap checks first, so a malformed or replayed attempt
 *  never reaches the signature. */
export async function verifyAssertion(args: {
  credential: StoredCredential
  clientDataJson: string
  authenticatorData: Uint8Array
  signature: Uint8Array
  expectedChallenge: string
  expectedOrigin: string
  expectedRpId: string
  /** Require user verification (biometric/PIN), not merely user presence. */
  requireUserVerification?: boolean
}): Promise<VerifyResult> {
  const cd = verifyClientData(args.clientDataJson, {
    type: 'webauthn.get',
    challenge: args.expectedChallenge,
    origin: args.expectedOrigin,
  })
  if (!cd.ok) return { ok: false, reason: cd.reason }

  const auth = parseAuthenticatorData(args.authenticatorData)
  if (!auth) return { ok: false, reason: 'authenticatorData too short' }

  // The rpIdHash binds the assertion to this site; without it a signature for
  // another origin would be accepted.
  if (!bytesEqual(auth.rpIdHash, await sha256(args.expectedRpId))) {
    return { ok: false, reason: 'rpIdHash mismatch — assertion was for a different site' }
  }
  if (!auth.userPresent) return { ok: false, reason: 'user presence flag not set' }
  if (args.requireUserVerification !== false && !auth.userVerified) {
    return { ok: false, reason: 'user verification required (biometric or PIN)' }
  }

  // A counter that goes backwards means a cloned credential. Touch ID, Android and iCloud
  // Keychain report a permanent 0, so 0 is exempt.
  if (auth.signCount !== 0 && auth.signCount <= args.credential.signCount) {
    return { ok: false, reason: 'signature counter did not advance — possible cloned credential' }
  }

  const spec = ALGORITHMS[args.credential.algorithm]
  if (!spec) return { ok: false, reason: `unsupported algorithm ${args.credential.algorithm}` }

  let key: CryptoKey
  try {
    key = await crypto.subtle.importKey('spki', bytes(fromB64Url(args.credential.publicKeySpki)), spec.params, false, ['verify'])
  } catch (e) {
    return { ok: false, reason: `stored public key is unusable: ${e instanceof Error ? e.message : String(e)}` }
  }

  // WebAuthn signs authenticatorData || SHA-256(clientDataJSON), not the client data.
  const signedData = new Uint8Array([...args.authenticatorData, ...(await sha256(args.clientDataJson))])

  let sig = args.signature
  // ECDSA signatures arrive DER-wrapped from the authenticator; WebCrypto wants
  // the raw r‖s pair.
  if (args.credential.algorithm === -7) {
    const raw = derToRawEcdsa(sig)
    if (!raw) return { ok: false, reason: 'malformed ECDSA signature' }
    sig = raw
  }

  const valid = await crypto.subtle.verify(spec.verify, key, bytes(sig), bytes(signedData)).catch(() => false)
  if (!valid) return { ok: false, reason: 'signature verification failed' }
  return { ok: true, signCount: auth.signCount }
}

/**
 * A DER ECDSA signature as the raw 64-byte r‖s WebCrypto wants. DER INTEGERs are signed: a
 * leading 0x00 must be dropped and a short value left-padded to 32 bytes, or a fraction of
 * good signatures is rejected.
 */
export function derToRawEcdsa(der: Uint8Array): Uint8Array | null {
  if (der.length < 8 || der[0] !== 0x30) return null
  let i = 2
  // Long-form length on the outer SEQUENCE (rare at these sizes, but legal).
  if (der[1]! & 0x80) i = 2 + (der[1]! & 0x7f)
  const readInt = (): Uint8Array | null => {
    if (der[i] !== 0x02) return null
    const len = der[i + 1]!
    let start = i + 2
    let end = start + len
    if (end > der.length) return null
    let bytes = der.subarray(start, end)
    // Strip leading zeros (sign padding), then left-pad to 32.
    while (bytes.length > 32 && bytes[0] === 0x00) bytes = bytes.subarray(1)
    if (bytes.length > 32) return null
    const out = new Uint8Array(32)
    out.set(bytes, 32 - bytes.length)
    i = end
    return out
  }
  const r = readInt()
  const s = readInt()
  if (!r || !s) return null
  return new Uint8Array([...r, ...s])
}

/** The Relying Party ID for a dashboard URL. WebAuthn needs a real domain: an IP address can
 *  never host a passkey, whatever its certificate. */
export function rpIdFromOrigin(origin: string): { ok: true; rpId: string } | { ok: false; reason: string } {
  let url: URL
  try {
    url = new URL(origin)
  } catch {
    return { ok: false, reason: `not a URL: ${origin}` }
  }
  // Browsers treat loopback as a secure context regardless of scheme, which is
  // what makes local development possible at all.
  const loopbackHost = url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]'
  if (url.protocol !== 'https:' && !loopbackHost) {
    return { ok: false, reason: 'passkeys require https (or localhost) — run `seeyourai tls setup`' }
  }
  // 127.0.0.1 is a secure CONTEXT but no RP ID either: local tests use `localhost`.
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(url.hostname) || url.hostname.startsWith('[')) {
    return { ok: false, reason: `an IP address cannot host a passkey (${url.hostname}) — use your tailnet name, or localhost for local testing` }
  }
  return { ok: true, rpId: url.hostname }
}
