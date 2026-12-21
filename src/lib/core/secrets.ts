// Random tokens, their digests and a timing-safe comparison: what sign-in codes, session tokens and worker tokens are made of.

export function toB64Url(bytes: Uint8Array | ArrayBuffer): string {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function fromB64Url(s: string): Uint8Array {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4)
  return Uint8Array.from(atob(b64), c => c.charCodeAt(0))
}

export function randomToken(bytes = 32): string {
  return toB64Url(crypto.getRandomValues(new Uint8Array(bytes)))
}

/**
 * Session tokens and enrollment codes are stored as plain SHA-256 digests: they
 * are 256 bits of random data, so no slow KDF is needed. The human-chosen
 * password gets argon2id.
 */
export async function digest(token: string): Promise<string> {
  return toB64Url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)))
}

/** Compare two strings without leaking their common prefix through timing. */
export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}
