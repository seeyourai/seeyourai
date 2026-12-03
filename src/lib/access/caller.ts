// WHO IS REALLY CALLING, behind a proxy on this machine.
//
// A proxy here (Tailscale Serve, a reverse proxy) connects from 127.0.0.1 for
// somebody else, so "loopback" alone does not mean "someone at this machine". It
// does when nothing says otherwise: no header a proxy adds, and a Host that is a
// name for this machine's own loopback.
//
// Headers only ever take trust away here. A caller who connects directly and
// sends them gains nothing: its own address is what counts.
//
// What this cannot see: anything here that passes raw TCP on to our port (an ssh
// forward, `tailscale serve --tcp`, socat) or Tailscale in userspace mode. The far
// end then writes the whole request, `Host: localhost` included, and looks exactly
// like someone at the machine. So does a proxy that adds no header and rewrites
// Host. lib/access/loopback-risks warns about the two that can be detected.

import { isIP } from 'node:net'
import { isLoopback } from './request-guard.ts'
import { normalizeIp } from './peer-access.ts'

const isForwardingHeader = (name: string) =>
  name === 'forwarded' || name === 'via' || name === 'x-real-ip' || name.startsWith('x-forwarded') || name.startsWith('tailscale-')

/** Does any header say a proxy passed this on? */
export function wasForwarded(req: Request): boolean {
  for (const name of req.headers.keys()) if (isForwardingHeader(name)) return true
  return false
}

/** Is this Host header a name for the machine's own loopback? Absent counts. */
export function isLoopbackHost(host: string | null): boolean {
  if (host === null || host.trim() === '') return true
  const h = host.trim().toLowerCase().replace(/:\d+$/, '')
  return h === 'localhost' || h.endsWith('.localhost') || h === '[::1]' || (isIP(h) === 4 && h.startsWith('127.'))
}

/** Someone at this machine, with nothing in between that we can see. */
export function isDirectLocal(req: Request, peer: string | null | undefined): boolean {
  return isLoopback(peer) && !wasForwarded(req) && isLoopbackHost(req.headers.get('host'))
}

/**
 * The address to hold guesses against. For a caller behind a local proxy that is
 * the one the proxy saw (the LAST X-Forwarded-For entry; earlier ones are the
 * caller's own text), or null when it said none, so that nobody out there can use
 * up the tries of 127.0.0.1.
 */
export function clientAddress(req: Request, peer: string | null | undefined): string | null {
  if (!isLoopback(peer) || isDirectLocal(req, peer)) return peer ?? null
  const last = (req.headers.get('x-forwarded-for') ?? '').split(',').pop()!.trim()
  const ip = normalizeIp(last)
  return ip && isIP(ip) && !isLoopback(ip) ? ip : null
}
