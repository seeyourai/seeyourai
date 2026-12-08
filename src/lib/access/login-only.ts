// Login-only networks: addresses matching SEEYOURAI_LOGIN_ONLY_CIDRS reach the
// sign-in page and nothing else, whatever else would admit them (loopback,
// tailnet, trusted CIDR, ALLOW_ANY_PEER). Anything inside the perimeter otherwise
// gets the whole dashboard, including the Terminal page. A valid session lifts
// it, and a sign-in from there is a short one (lib/access/short-signin).

import { inCidr, parseTrustedCidrs } from './peer-access.ts'

/**
 * How the daemon admitted a request. Absent = trusted / not gated (direct webRoute use).
 * 'host' = another listed host, on a machine route (lib/access/gate): never more than that route.
 * 'worker' = an enrolled worker computer, on /api/worker/* (lib/jobs/worker-auth): nothing else.
 */
export type RequestAccess = 'full' | 'login' | 'host' | 'worker'

export type LoginOnlyOpts = {
  /** Parsed SEEYOURAI_LOGIN_ONLY_CIDRS. Empty = off. */
  cidrs: string[]
  /** Entries that did not parse (surfaced at startup). */
  invalid: string[]
}

export function loginOnlyFromEnv(env: Record<string, string | undefined> = process.env): LoginOnlyOpts {
  return parseTrustedCidrs(env.SEEYOURAI_LOGIN_ONLY_CIDRS)
}

/** Is this caller held to the sign-in page? */
export function isLoginOnlyPeer(peerIp: string | null | undefined, o: Pick<LoginOnlyOpts, 'cidrs'>): boolean {
  if (!o.cidrs.length) return false
  if (!peerIp) return true // on, and no address to judge: the restrictive answer
  return o.cidrs.some(c => inCidr(peerIp, c))
}
