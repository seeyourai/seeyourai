// WHO MAY TALK TO THE DAEMON AT ALL. It binds 0.0.0.0, and its API can rewrite BOT_CMD,
// which the watchdog runs via `sh -c`: reaching it with full access is a shell as the
// operator. So one chokepoint in daemon.ts, BEFORE anything dispatches, covers HTTP, /mcp
// and both WebSocket upgrades (daemon.ts matches those three before it calls web()).
//
// A FENCE, NOT A LOCK: it asks where an address is, not who is behind it. Every device on
// the tailnet passes, nodes shared in by another user too. Signing in is the lock.

import { isLoopback as sharedIsLoopback } from './request-guard.ts'

/** A caller's source address as the server observed it, plus why we judged it. */
export type PeerVerdict = {
  trusted: boolean
  /** Which rule decided — for logging a refusal that a human can act on. */
  reason: 'loopback' | 'tailnet' | 'configured' | 'open' | 'untrusted' | 'unknown-peer'
}

// Bun reports IPv4 callers on a dual-stack socket as IPv4-mapped IPv6.
function normalize(ip: string): string {
  const s = ip.trim().toLowerCase()
  if (s.startsWith('::ffff:')) return s.slice('::ffff:'.length)
  return s
}

/** A caller's address as we store and compare it ('' when there is none). */
export const normalizeIp = (ip: string | null | undefined): string => normalize(ip ?? '')

/** A strict dotted-quad IPv4 address (no leading zeros, each part ≤ 255). */
export const isIPv4 = (s: unknown): s is string => typeof s === 'string' && parseV4(s) !== null

const isLoopback = (ip: string): boolean => sharedIsLoopback(ip) || ip === '0:0:0:0:0:0:0:1'

// 100.64.0.0/10 and fd7a:115c:a1e0::/48 are not routed on the public internet, so such an
// address cannot be spoofed from outside.
export function isTailnet(ip: string): boolean {
  if (ip.startsWith('fd7a:115c:a1e0')) return true
  const o = parseV4(ip)
  if (!o) return false
  // 100.64.0.0/10 == second octet in [64, 127].
  return o[0] === 100 && o[1] >= 64 && o[1] <= 127
}

function parseV4(ip: string): [number, number, number, number] | null {
  const parts = ip.split('.')
  if (parts.length !== 4) return null
  const nums: number[] = []
  for (const p of parts) {
    // Plain decimal bytes only. inet_aton reads "064" as OCTAL (52): read as decimal 64,
    // 100.064.0.1 would pass as a tailnet address here and go elsewhere in the network stack.
    if (!/^(0|[1-9]\d{0,2})$/.test(p)) return null
    const n = Number(p)
    if (n > 255) return null
    nums.push(n)
  }
  return nums as [number, number, number, number]
}

/** Is `ip` inside `cidr` (IPv4 only — the configured-extras escape hatch). */
export function inCidr(ip: string, cidr: string): boolean {
  const [base, bitsRaw] = cidr.split('/')
  const bits = bitsRaw === undefined ? 32 : Number(bitsRaw)
  if (!Number.isInteger(bits) || bits < 0 || bits > 32) return false
  const a = parseV4(normalize(ip))
  const b = parseV4(base ?? '')
  if (!a || !b) return false
  if (bits === 0) return true
  const toInt = (o: number[]) => ((o[0]! << 24) | (o[1]! << 16) | (o[2]! << 8) | o[3]!) >>> 0
  const mask = (0xffffffff << (32 - bits)) >>> 0
  return (toInt(a) & mask) === (toInt(b) & mask)
}

/** Is this a CIDR (or bare address) we can actually match against? */
function isValidCidr(cidr: string): boolean {
  const [base, bitsRaw] = cidr.split('/')
  const bits = bitsRaw === undefined ? 32 : Number(bitsRaw)
  if (!Number.isInteger(bits) || bits < 0 || bits > 32) return false
  return parseV4(base ?? '') !== null
}

/**
 * Split SEEYOURAI_TRUSTED_CIDRS (commas or newlines) into entries. `# what this is` labels
 * an entry and comments out THE REST OF THE LINE: a label is prose with commas, which would
 * otherwise become bogus entries.
 *
 * `invalid` is returned so a typo cannot silently revoke a device's access; callers must
 * surface it (daemon.ts logs it at startup).
 */
export function parseTrustedCidrs(raw: string | undefined | null): { cidrs: string[]; invalid: string[] } {
  const cidrs: string[] = []
  const invalid: string[] = []
  for (const line of (raw ?? '').split('\n')) {
    // Strip the label, not the address: "1.2.3.4/32 # phone" -> "1.2.3.4/32".
    const code = line.split('#')[0] ?? ''
    for (const entry of code.split(',').map(s => s.trim())) {
      if (!entry) continue // blank line, whole-line comment, or trailing comma
      if (isValidCidr(entry)) cidrs.push(entry)
      else invalid.push(entry)
    }
  }
  return { cidrs, invalid }
}

export type PeerAccessOpts = {
  /** Extra CIDRs to trust (SEEYOURAI_TRUSTED_CIDRS). Comma- or newline-
   *  separated; each entry may carry a trailing `# label`. */
  extraCidrs?: string
  /** Escape hatch: trust everyone (SEEYOURAI_ALLOW_ANY_PEER=1). */
  allowAny?: boolean
  /** Whether same-machine callers are trusted. Default true: on a single-operator host
   *  loopback IS the operator. False on a shared machine. */
  trustLoopback?: boolean
}

/** May this caller reach the daemon at all? Fails CLOSED: an absent or unparseable address
 *  is refused, unless the operator turned that off in the config. */
export function judgePeer(peerIp: string | undefined | null, opts: PeerAccessOpts = {}): PeerVerdict {
  if (opts.allowAny) return { trusted: true, reason: 'open' }
  if (!peerIp) return { trusted: false, reason: 'unknown-peer' }
  const ip = normalize(peerIp)
  if (isLoopback(ip)) {
    return opts.trustLoopback === false ? { trusted: false, reason: 'untrusted' } : { trusted: true, reason: 'loopback' }
  }
  if (isTailnet(ip)) return { trusted: true, reason: 'tailnet' }
  for (const c of parseTrustedCidrs(opts.extraCidrs).cidrs) {
    if (inCidr(ip, c)) return { trusted: true, reason: 'configured' }
  }
  return { trusted: false, reason: 'untrusted' }
}

/** Read the gate's configuration from the environment. */
export function peerAccessFromEnv(env: Record<string, string | undefined> = process.env): PeerAccessOpts {
  return {
    extraCidrs: env.SEEYOURAI_TRUSTED_CIDRS,
    allowAny: env.SEEYOURAI_ALLOW_ANY_PEER === '1',
    trustLoopback: env.SEEYOURAI_TRUST_LOOPBACK !== '0',
  }
}

/** Says nothing about what is behind the gate. The daemon logs the refusal, so a wrong CIDR
 *  can be found. */
export function refusalResponse(): Response {
  return new Response('forbidden: caller is outside the trusted network perimeter\n', {
    status: 403,
    headers: { 'content-type': 'text/plain', 'cache-control': 'no-store' },
  })
}
