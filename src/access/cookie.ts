// The session cookie: its name, how a header is read, how it is set, and the token a request carries.

export const SESSION_COOKIE = 'sya_session'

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

/** The session token a request's cookie carries, or undefined. Whether it is a live session is the sign-in file's to say. */
export const sessionTokenOf = (req: Request): string | undefined => parseCookies(req.headers.get('cookie'))[SESSION_COOKIE]
