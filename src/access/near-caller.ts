// IS THIS CALLER CLOSE BY? For the few words the sign-in page says only to the owner's own surroundings (what this computer
// is for, and where its main dashboard is): this computer, the tailnet, a home network. Never to somebody who came in
// through a public front door (Tailscale Funnel, a tunnel, a reverse proxy, a port opened on the router).
//
// It lets nobody in and changes nobody's access. As in access/caller.ts, headers only ever take away: one that says the
// request was passed on makes every address in it count, and one address from outside is enough for a no. What it cannot
// see is a proxy that says nothing at all, or raw TCP passed on to our port: both look like this computer or like the proxy
// (access/loopback-risks).

import { isIP } from 'node:net'
import { isDirectLocal, wasForwarded } from './caller.ts'
import { inCidr, isTailnet, normalizeIp } from './peer-access.ts'
import { isLoopback } from './request-guard.ts'

const HOME_NETWORKS = ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '169.254.0.0/16']

/** A tailnet or private-network address: none of them is routed on the public internet. */
function isNearAddress(raw: string): boolean {
  const ip = normalizeIp(raw)
  if (isIP(ip) === 6) return isTailnet(ip) || /^(f[cd][0-9a-f]{2}|fe[89ab][0-9a-f]):/.test(ip)
  return isIP(ip) === 4 && (isTailnet(ip) || HOME_NETWORKS.some(c => inCidr(ip, c)))
}

/** Headers in which a proxy names its caller, beside X-Forwarded-For: not every proxy that adds one also cleans X-Forwarded-For. */
const NAMES_CALLER = /^(?:x-real-ip|.*(?:client|connecting|cluster|remote|external|originating|original|socket)-?(?:ip|ipv6|addr|address))$/
/** These name a proxy or a caller in forms not read here, so a request with one is never near. */
const NEVER_NEAR = ['forwarded', 'via', 'tailscale-funnel-request']

export function isNearCaller(req: Request, peer: string | null | undefined): boolean {
  if (!peer || NEVER_NEAR.some(h => req.headers.has(h))) return false
  for (const [name, value] of req.headers) if (NAMES_CALLER.test(name) && !value.split(',').every(v => isNearAddress(v.trim()))) return false
  if (isDirectLocal(req, peer)) return true
  if (!wasForwarded(req)) return isNearAddress(peer)
  // Passed on: only a proxy on this computer (Tailscale Serve) is believed, and only when everyone it names is near.
  if (!isLoopback(peer)) return false
  const from = (req.headers.get('x-forwarded-for') ?? '').split(',').map(s => s.trim())
  return from.every(isNearAddress)
}
