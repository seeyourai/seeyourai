import { rememberWindowKey } from './window-key-store.ts'

// The browser half of a passkey sign-in from the sheet (owner-signin.ts has the rest): the same two
// calls the login page makes. Kept apart because it needs the DOM.

const b64uToBytes = (s: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4)), c => c.charCodeAt(0))
const bytesToB64u = (b: ArrayBuffer): string => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

async function postAuth<T>(path: string, body?: unknown): Promise<T> {
  const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) })
  const data = (await r.json().catch(() => ({}))) as { error?: string }
  if (!r.ok) throw new Error(data.error || `Sign-in failed (HTTP ${r.status}).`)
  rememberWindowKey(data)
  return data as T
}

/** Sign in with a passkey, the same two calls the login page makes. */
export async function signInWithPasskey(): Promise<void> {
  const opt = await postAuth<{ challenge: string; rpId: string; allowCredentials: string[] }>('/auth/login/begin')
  let cred: PublicKeyCredential | null
  try {
    cred = (await navigator.credentials.get({ publicKey: {
      challenge: b64uToBytes(opt.challenge), rpId: opt.rpId, userVerification: 'required',
      allowCredentials: opt.allowCredentials.map(id => ({ type: 'public-key' as const, id: b64uToBytes(id) })),
    } })) as PublicKeyCredential | null
  } catch (e) {
    throw new Error((e as Error).name === 'NotAllowedError' ? 'Cancelled or timed out.' : (e as Error).message)
  }
  if (!cred) throw new Error('Cancelled.')
  const r = cred.response as AuthenticatorAssertionResponse
  await postAuth('/auth/login/finish', {
    id: bytesToB64u(cred.rawId), challenge: opt.challenge,
    clientDataJSON: bytesToB64u(r.clientDataJSON), authenticatorData: bytesToB64u(r.authenticatorData), signature: bytesToB64u(r.signature),
  })
}

/** Can this browser use a passkey here (a secure address and the API)? */
export function browserHasPasskeys(): boolean {
  return typeof window !== 'undefined' && window.isSecureContext === true && typeof PublicKeyCredential !== 'undefined'
}

