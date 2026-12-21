// The https address another computer says its dashboard has (its /api/identity `url`). That
// computer is a stranger's input as far as this code goes, and the address ends up as a link
// in the owner's browser or app, so it is accepted only in one narrow shape and otherwise
// dropped as if it had not been sent.

/** The longest address taken; a real one is a name and a port. */
export const PEER_URL_MAX = 120

// Dot-separated labels of letters, digits and hyphens (no label starts or ends with one), the
// last with a letter in it: that keeps out IPv4 addresses, in any spelling the URL parser
// would turn into one, and a bare "localhost".
const DNS_NAME = /^(?=.{1,100}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/

/**
 * `https://<dns name>` or `https://<dns name>:<port>` (a trailing `/` allowed), as `origin`
 * without the slash; null for anything else: another scheme, an IP address, a user name or
 * password, a path, a query, a fragment, spaces, upper-case, a non-string, too long.
 */
export function peerDashboardUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > PEER_URL_MAX) return null
  const s = raw.endsWith('/') ? raw.slice(0, -1) : raw
  if (!/^https:\/\/[a-z0-9.:-]+$/.test(s)) return null // also rules out `@`, `?`, `#`, `\`, spaces, `[`
  const u = URL.parse(s)
  if (!u || u.protocol !== 'https:' || u.username || u.password || u.search || u.hash || u.pathname !== '/') return null
  if (!DNS_NAME.test(u.hostname)) return null
  // Whatever the parser normalized (default port, leading zeros) is not what was sent.
  if (u.origin !== s) return null
  return u.origin
}

/**
 * `raw` when it has the shape above AND its host is exactly `expectedHost`, the tailnet name
 * discovery learned for that computer (any case, a trailing dot allowed). A computer cannot
 * name another site, or a sub-domain of its own name, as its dashboard. Null when no name
 * is expected: without one there is nothing to hold the address to.
 */
export function peerUrlFor(raw: unknown, expectedHost: string | null | undefined): string | null {
  const want = typeof expectedHost === 'string' ? expectedHost.toLowerCase().replace(/\.$/, '') : ''
  if (!want) return null
  const url = peerDashboardUrl(raw)
  if (!url) return null
  return new URL(url).hostname === want ? url : null
}
