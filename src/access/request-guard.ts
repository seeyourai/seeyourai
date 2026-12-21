// WHICH WEB PAGE IS ASKING? Checked on every request, on both listeners, first.
//
// The network perimeter sees an address, and a browser here has a trusted one whatever page it
// shows. So any website the operator visits could POST to a chat, open a chat socket (CORS
// does not cover WebSockets), or, with DNS rebinding, read everything.
//
//   HOST    must be a name that is this machine. A rebound name is the attacker's own.
//   ORIGIN  on a request that changes something or opens a socket, must be a page we served.
//           `null` (sandboxed frames, file://) is not us.
//
// Programs send no Origin and pass; a browser cannot omit it on these requests. Reads are not
// refused: we send no CORS headers, so another page cannot see the answer.

import { hostname as osHostname } from 'node:os'

/** Names the operator declared as this dashboard's (SEEYOURAI_DASHBOARD_HOSTS). */
export function declaredHosts(env: Record<string, string | undefined> = process.env): string[] {
  return (env.SEEYOURAI_DASHBOARD_HOSTS ?? '').split(',').map(h => h.trim().toLowerCase()).filter(Boolean)
}

export const isLoopback = (ip: string | null | undefined) => !!ip && (ip === '::1' || ip === '::ffff:127.0.0.1' || ip.startsWith('127.'))

/**
 * Did a proxy on THIS machine (Tailscale Serve, the one documented path) say it terminated https?
 * The daemon sees serve callers as loopback with x-forwarded-proto: https. From any other peer, and
 * with no peer address at all, the header is only a claim by the caller and is ignored.
 */
export function forwardedHttps(req: Request, peerIp: string | null | undefined): boolean {
  return isLoopback(peerIp) && req.headers.get('x-forwarded-proto') === 'https'
}

/** "Host.Example:4300" → "host.example"; keeps an IPv6 literal's brackets. */
function hostnameOf(hostHeader: string): string {
  const h = hostHeader.trim().toLowerCase()
  return h.startsWith('[') ? h.replace(/\]:\d+$/, ']') : h.replace(/:\d+$/, '').replace(/\.$/, '')
}

/**
 * Did this come from one of our own pages? No Origin = not a browser = true. Compared with the
 * Host header, or, only from a proxy on this machine, the host it says it forwarded for. The
 * port counts: cookies ignore it, so an app on another port carries our session cookie.
 */
export function isOwnOrigin(req: Request, peerIp: string | null | undefined, declared: readonly string[] = []): boolean {
  const raw = req.headers.get('origin')
  if (raw === null) return true
  let origin: URL
  try {
    origin = new URL(raw)
  } catch {
    return false // "null" and anything else that is not an origin
  }
  if (!origin.host || (origin.protocol !== 'http:' && origin.protocol !== 'https:')) return false
  const proxied = isLoopback(peerIp)
  const host = (req.headers.get('host') ?? '').trim().toLowerCase()
  const forwarded = proxied ? (req.headers.get('x-forwarded-host') ?? '').split(',')[0]!.trim().toLowerCase() : ''
  // A page on http://name:80 is not the dashboard on https://name:443, though
  // the two spell the same Host. Only judged where the scheme is known.
  const https = req.url.startsWith('https:') || forwardedHttps(req, peerIp)
  if (https && origin.protocol !== 'https:') return false
  // An explicit default port in Host ("name:443") is the same place as none.
  const same = (h: string) => h !== '' && (h === origin.host || h === `${origin.host}:${origin.protocol === 'https:' ? 443 : 80}`)
  if (same(host) || same(forwarded)) return true
  // A proxy that rewrote Host and forwarded nothing: the name the operator
  // declared, on its scheme's own port. Not when Host already IS that name —
  // then nothing rewrote it, and the page is some other app on this name.
  return origin.port === '' && declared.includes(origin.hostname) && hostnameOf(host) !== origin.hostname
}

/** Can this request change something, or open a socket? */
export function isStateChanging(req: Request): boolean {
  if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS') return true
  return (req.headers.get('upgrade') ?? '').toLowerCase().includes('websocket')
}

export type RequestGuard = (req: Request, peerIp: string | null | undefined) => Promise<Response | null>

export type RequestGuardOpts = {
  /** Operator-declared names; default SEEYOURAI_DASHBOARD_HOSTS. */
  declared?: readonly string[]
  /** This machine's name on the tailnet, which can differ from its hostname. Looked up only for
   *  a single-label Host nothing else recognises. */
  tailnetName?: () => Promise<string>
  log?: (line: string) => void
}

/** One guard for a whole daemon: returns the refusal, or null to carry on. */
export function createRequestGuard(opts: RequestGuardOpts = {}): RequestGuard {
  const declared = opts.declared ?? declaredHosts()
  const log = opts.log ?? ((l: string) => process.stderr.write(l + '\n'))
  // Once an hour per (kind, address, name): a page that retries must not fill the log.
  const logged = new Map<string, number>()
  const say = (kind: string, peerIp: string | null | undefined, name: string, hint: string) => {
    const key = `${kind} ${peerIp ?? ''} ${name}`
    const now = Date.now()
    if (now - (logged.get(key) ?? 0) < 3_600_000) return
    if (logged.size > 1000) logged.clear()
    logged.set(key, now)
    // The name is the caller's text: keep it short and printable.
    log(`daemon: REFUSED ${peerIp ?? '<unknown>'} — ${kind} ${JSON.stringify(name.slice(0, 80))}; ${hint}`)
  }
  const refuse = (error: string) =>
    Response.json({ error }, { status: 403, headers: { 'cache-control': 'no-store' } })

  return async (req, peerIp) => {
    const host = req.headers.get('host')
    if (!isTrustedHostHeader(host, declared)) {
      const name = hostnameOf(host ?? '')
      const short = /^[a-z0-9-]+$/.test(name) && opts.tailnetName ? (await opts.tailnetName().catch(() => '')).toLowerCase() : ''
      if (!short || name !== short) {
        say('Host', peerIp, host ?? '', 'not a name of this machine (if it is yours, add it to SEEYOURAI_DASHBOARD_HOSTS)')
        return refuse('this name is not known to be this machine — if it is yours, add it to SEEYOURAI_DASHBOARD_HOSTS')
      }
    }
    if (isStateChanging(req) && !isOwnOrigin(req, peerIp, declared)) {
      say('Origin', peerIp, req.headers.get('origin') ?? '', 'a web page that is not this dashboard tried to act on it (behind a proxy that rewrites Host, add its name to SEEYOURAI_DASHBOARD_HOSTS)')
      return refuse('refused: this came from a web page that is not this dashboard')
    }
    return null
  }
}

/**
 * Is this Host header one a browser could only send to us legitimately?
 *
 * The approve/deny/revoke routes are open to loopback and the tailnet, so a
 * DNS-REBINDING page (attacker.example resolving to 127.0.0.1) open in a
 * browser on a trusted machine could otherwise POST to them same-origin — and a
 * LAN attacker gets the request id from their own /request response. Refusing
 * any Host that is not an IP literal, localhost, a tailnet / mDNS name, this
 * machine's hostname, or one listed in SEEYOURAI_DASHBOARD_HOSTS closes that.
 */
export function isTrustedHostHeader(hostHeader: string | null, extra: readonly string[] = []): boolean {
  if (!hostHeader) return true // HTTP/1.0-style client (curl always sends one); no browser omits it
  let host = hostHeader.trim().toLowerCase()
  if (host.startsWith('[')) return /^\[[0-9a-f:.]+\](:\d+)?$/.test(host) // IPv6 literal
  host = host.replace(/:\d+$/, '').replace(/\.$/, '')
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return true
  if (host === 'localhost' || host.endsWith('.localhost')) return true
  if (host.endsWith('.ts.net') || host.endsWith('.local')) return true
  const me = osHostname().toLowerCase()
  // Its full name, its short name, and the short name under the suffixes home
  // routers hand out (none of which exist on the public internet).
  const short = me.split('.')[0]!
  if (host === me || host === me.replace(/\.local$/, '') || host === short) return true
  if (short && ['lan', 'home', 'home.arpa', 'internal', 'localdomain'].some(d => host === `${short}.${d}`)) return true
  return extra.some(h => h.trim().toLowerCase() === host)
}
