// "Add a passkey" in Settings, Sign-in & devices: the browser in front of you makes the passkey
// (Touch ID on this computer at localhost, a phone's fingerprint on an https address). The logic
// with no DOM is first, so tests can run it; the browser half (WebAuthn) is below.
// The server decides who may: an Owner session whose sign-in is under 5 minutes old (auth-routes).

import { askOwnerSignIn, hasOwnerSignInHost, ownerRefusalOf, pageIsLocal } from './owner-signin.ts'
import { rememberWindowKey, withWindowKey } from './window-key-store.ts'

export type AddPasskeyState =
  | { kind: 'ready'; local: boolean; note: string }
  | { kind: 'blocked'; why: string; instead: string }

export interface PasskeyEnv {
  /** window.isSecureContext and PublicKeyCredential exist. */
  browserCan: boolean
  /** The page's hostname. */
  hostname: string
  /** Whether this address can hold a passkey (GET /auth/state passkeyCapable). Unknown = true: the server still decides. */
  passkeyCapable?: boolean
  /** The server's reason when it cannot. */
  blockedReason?: string | null
}

/** What the button does here, or why it cannot and what works instead. Never a dead end. */
export function addPasskeyState(e: PasskeyEnv): AddPasskeyState {
  const local = pageIsLocal(e.hostname)
  const elsewhere = local
    ? 'Open the dashboard in a browser that supports passkeys (Safari, Chrome or Edge), or at a terminal on this computer run seeyourai auth browser.'
    : 'Open the dashboard on its https address (Tailscale), or at a terminal on this computer run seeyourai auth pin to sign in with a PIN.'
  if (e.passkeyCapable === false) {
    return { kind: 'blocked', why: e.blockedReason || 'A passkey needs an https address (or localhost): this plain http address cannot make one.', instead: elsewhere }
  }
  if (!e.browserCan) {
    return { kind: 'blocked', why: 'This browser cannot make a passkey here (it needs a secure address and passkey support; an in-app browser often has neither).', instead: elsewhere }
  }
  return {
    kind: 'ready',
    local,
    note: local ? 'Touch ID on this computer. Works only in this computer’s browser, at localhost.' : 'Uses this device’s fingerprint, face or screen lock. Works at this https address.',
  }
}

/** A name from what the browser says about itself: "Chrome on macOS". The person may edit it. */
export function defaultPasskeyName(ua: string, uaData?: { platform?: string } | null): string {
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\/|CriOS\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser'
  const os = /Android/.test(ua) ? 'Android' : /iPhone|iPad|iPod/.test(ua) ? 'iOS' : /Windows/.test(ua) ? 'Windows' : /Mac OS X|Macintosh/.test(ua) ? 'macOS' : /CrOS/.test(ua) ? 'ChromeOS' : /Linux/.test(ua) ? 'Linux' : uaData?.platform || ''
  return os ? `${browser} on ${os}` : browser
}

const b64uToBytes = (s: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4)), c => c.charCodeAt(0))
const bytesToB64u = (b: ArrayBuffer): string => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

/**
 * A POST to /auth/*. At BEGIN a "confirm it is you" refusal opens the sign-in sheet and, once signed in, the call is tried again
 * (once). FINISH is never retried: a new sign-in is a new session and the challenge is spent, so the person starts again.
 */
async function post<T>(path: string, body: unknown, canAsk: boolean, send: typeof fetch = fetch): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const r = await send(path, withWindowKey({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }))
    const data = (await r.json().catch(() => ({}))) as { error?: string }
    if (r.ok) { rememberWindowKey(data); return data as T }
    const refusal = canAsk && attempt === 0 && hasOwnerSignInHost() ? ownerRefusalOf(r.status, data, 'add a passkey') : null
    if (refusal && (await askOwnerSignIn(refusal))) continue
    throw new Error(data.error || `Could not add the passkey (HTTP ${r.status}).`)
  }
}

/** The server's view of this address: can it hold a passkey? */
export async function fetchPasskeyEnv(): Promise<PasskeyEnv> {
  const browserCan = typeof window !== 'undefined' && window.isSecureContext === true && typeof PublicKeyCredential !== 'undefined'
  const env: PasskeyEnv = { browserCan, hostname: typeof location === 'undefined' ? '' : location.hostname }
  try {
    const s = (await (await fetch('/auth/state')).json()) as { passkeyCapable?: boolean; passkeyBlockedReason?: string | null }
    if (typeof s.passkeyCapable === 'boolean') env.passkeyCapable = s.passkeyCapable
    env.blockedReason = s.passkeyBlockedReason ?? null
  } catch { /* the server still decides when the button is pressed */ }
  return env
}

/** Make the passkey in this browser and register it. Throws a sentence for the person. */
export async function addPasskeyHere(name: string): Promise<{ label: string }> {
  const local = pageIsLocal(location.hostname)
  const base = local ? '/auth/local/passkey' : '/auth/register'
  const opt = await post<{ challenge: string; rpId: string; rpName: string; userId: string; userName: string; algorithms: number[]; excludeCredentials: string[] }>(`${base}/begin`, {}, true)
  let cred: PublicKeyCredential | null
  try {
    cred = (await navigator.credentials.create({ publicKey: {
      challenge: b64uToBytes(opt.challenge),
      rp: { id: opt.rpId, name: opt.rpName },
      user: { id: b64uToBytes(opt.userId), name: opt.userName, displayName: name || opt.userName },
      pubKeyCredParams: opt.algorithms.map(alg => ({ type: 'public-key' as const, alg })),
      // At localhost it is this computer's own Touch ID; elsewhere any authenticator (a phone's fingerprint).
      authenticatorSelection: { residentKey: 'preferred', userVerification: 'required', ...(local ? { authenticatorAttachment: 'platform' as const } : {}) },
      excludeCredentials: opt.excludeCredentials.map(id => ({ type: 'public-key' as const, id: b64uToBytes(id) })),
      attestation: 'none',
      timeout: 120000,
    } })) as PublicKeyCredential | null
  } catch (e) {
    const n = (e as Error).name
    throw new Error(n === 'NotAllowedError' ? 'Cancelled or timed out.' : n === 'InvalidStateError' ? 'This device already has a passkey here.' : (e as Error).message)
  }
  if (!cred) throw new Error('Cancelled.')
  const r = cred.response as AuthenticatorAttestationResponse
  const spki = r.getPublicKey?.()
  if (!spki) throw new Error('This browser is too old to make a passkey here: update it.')
  const label = name.trim().slice(0, 60)
  return post<{ label: string }>(`${base}/finish`, {
    id: bytesToB64u(cred.rawId), publicKey: bytesToB64u(spki), algorithm: r.getPublicKeyAlgorithm(), challenge: opt.challenge,
    ...(label ? { label } : {}), clientDataJSON: bytesToB64u(r.clientDataJSON),
    ...(local ? { authenticatorData: bytesToB64u(r.getAuthenticatorData()) } : {}),
  }, false)
}
