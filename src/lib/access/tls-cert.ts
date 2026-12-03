// Keeps the daemon's TLS certificate alive: Let's Encrypt, issued by Tailscale for the
// host's MagicDNS name (e.g. alphabot.tail1234.ts.net). WebAuthn needs a real domain and
// refuses a bare IP, so passkeys depend on it. It lasts ~90 days; if it lapses the dashboard
// and passkey sign-in stop together, so renewal is the daemon's own job and a failure is
// loud while there is time.

import { execCapture } from '../system/proc.ts'
import { readFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { writeFileAtomic } from '../core/atomic-write.ts'

/** How long before expiry we start trying to renew. */
export const RENEW_WHEN_DAYS_LEFT = 30
/** Below this, every check shouts — renewal has been failing for weeks. */
export const ALARM_WHEN_DAYS_LEFT = 7

export type CertState = {
  /** Days until notAfter; negative when already expired. null if unreadable. */
  daysLeft: number | null
  notAfter: Date | null
  /** True when the file is missing entirely. */
  missing: boolean
}

/** A PEM's expiry without openssl, whose output differs between LibreSSL (macOS) and OpenSSL
 *  (Linux): parses the DER just far enough to find notAfter. */
export function certNotAfter(pem: string): Date | null {
  const b64 = pem
    .split(/-----BEGIN CERTIFICATE-----/)[1]
    ?.split(/-----END CERTIFICATE-----/)[0]
    ?.replace(/\s+/g, '')
  if (!b64) return null
  let der: Uint8Array
  try {
    der = Uint8Array.from(atob(b64), c => c.charCodeAt(0))
  } catch {
    return null
  }
  // Two consecutive time values (UTCTime 0x17 or GeneralizedTime 0x18); the SECOND is
  // notAfter. Scanning for the pair copes with v1 and v3 layouts.
  for (let i = 0; i + 1 < der.length; i++) {
    const tag = der[i]!
    if (tag !== 0x17 && tag !== 0x18) continue
    const len = der[i + 1]!
    if (len === 0 || len > 0x7f) continue // long-form length: not a time field
    const first = parseAsn1Time(tag, der.subarray(i + 2, i + 2 + len))
    if (!first) continue
    const j = i + 2 + len
    const tag2 = der[j]
    if (tag2 !== 0x17 && tag2 !== 0x18) continue
    const len2 = der[j + 1]!
    if (len2 === 0 || len2 > 0x7f) continue
    const second = parseAsn1Time(tag2, der.subarray(j + 2, j + 2 + len2))
    if (second) return second
  }
  return null
}

function parseAsn1Time(tag: number, bytes: Uint8Array): Date | null {
  const s = new TextDecoder().decode(bytes)
  // UTCTime: YYMMDDHHMMSSZ (RFC 5280 pivots at 50). GeneralizedTime: YYYYMMDD…
  const m =
    tag === 0x17
      ? s.match(/^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/)
      : s.match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/)
  if (!m) return null
  const yy = Number(m[1])
  const year = tag === 0x17 ? (yy < 50 ? 2000 + yy : 1900 + yy) : yy
  const d = new Date(Date.UTC(year, Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6])))
  return Number.isNaN(d.getTime()) ? null : d
}

/** Inspect the certificate currently on disk. */
export async function inspectCert(certPath: string, now = new Date()): Promise<CertState> {
  const pem = await readFile(certPath, 'utf8').catch(() => null)
  if (pem === null) return { daysLeft: null, notAfter: null, missing: true }
  const notAfter = certNotAfter(pem)
  if (!notAfter) return { daysLeft: null, notAfter: null, missing: false }
  return { daysLeft: (notAfter.getTime() - now.getTime()) / 86_400_000, notAfter, missing: false }
}

/** The tailnet name this host can get a certificate for, or null. Read, not configured, so
 *  a rename or a move follows. */
export async function tailnetCertDomain(): Promise<string | null> {
  const r = await execCapture(['tailscale', 'status', '--json']).catch(() => null)
  if (!r || r.code !== 0) return null
  try {
    const j = JSON.parse(r.stdout) as { CertDomains?: string[] }
    return j.CertDomains?.[0] ?? null
  } catch {
    return null
  }
}

/** Why this host can or cannot get a certificate. HTTPS is a per-tailnet toggle in the admin
 *  console that nothing on the machine can set, so the reason has to name it. */
export type TlsDiagnosis =
  | { ok: true; domain: string }
  | { ok: false; reason: 'no-tailscale'; message: string }
  | { ok: false; reason: 'not-running'; message: string }
  | { ok: false; reason: 'https-disabled'; message: string }

export async function diagnoseTls(): Promise<TlsDiagnosis> {
  const which = await execCapture(['sh', '-c', 'command -v tailscale']).catch(() => null)
  if (!which || which.code !== 0 || !which.stdout.trim()) {
    return {
      ok: false,
      reason: 'no-tailscale',
      message:
        'Tailscale is not installed (or not on PATH).\n' +
        '  The HTTPS certificate comes from your tailnet, so this is the prerequisite.\n' +
        '  Install: https://tailscale.com/download — then run this again.\n' +
        '  Without Tailscale the dashboard stays HTTP on localhost. To reach it from\n' +
        '  another machine on your LAN, set SEEYOURAI_TRUSTED_CIDRS (e.g. 192.168.1.0/24)\n' +
        '  — but understand that exposes the API, which can read bot tokens.',
    }
  }
  const st = await execCapture(['tailscale', 'status', '--json']).catch(() => null)
  if (!st || st.code !== 0) {
    return {
      ok: false,
      reason: 'not-running',
      message: 'Tailscale is installed but not running or not logged in.\n  Try: tailscale up',
    }
  }
  let domain: string | null = null
  try {
    domain = (JSON.parse(st.stdout) as { CertDomains?: string[] }).CertDomains?.[0] ?? null
  } catch {
    domain = null
  }
  if (!domain) {
    return {
      ok: false,
      reason: 'https-disabled',
      message:
        'HTTPS certificates are not enabled on this tailnet.\n' +
        '  This is a one-time switch in the admin console, and nothing on this\n' +
        '  machine can flip it for you:\n' +
        '    https://login.tailscale.com/admin/dns  →  enable HTTPS Certificates\n' +
        '  Then run this again.',
    }
  }
  return { ok: true, domain }
}

export type EnsureResult = {
  /** Did we write a new certificate this time? */
  renewed: boolean
  /** Certificate state after the attempt. */
  state: CertState
  /** Human-readable outcome for the daemon log. */
  note: string
}

/**
 * Ensure a usable certificate in `tlsDir`, renewing when missing, unreadable or inside the
 * renewal window. Temp file + rename, so a crash cannot leave a truncated one. `tailscale
 * cert` returns its cached certificate until close to expiry, so a daily call is cheap.
 */
export async function ensureCert(opts: {
  tlsDir: string
  domain?: string | null
  now?: Date
  /** Provision even when the current certificate is fine (first-time setup). */
  force?: boolean
  /** Injectable for tests: runs `tailscale cert` and returns {cert, key}. */
  issue?: (domain: string) => Promise<{ cert: string; key: string } | null>
}): Promise<EnsureResult> {
  const now = opts.now ?? new Date()
  const certPath = join(opts.tlsDir, 'cert.pem')
  const keyPath = join(opts.tlsDir, 'key.pem')
  const before = await inspectCert(certPath, now)

  const needs = opts.force || before.missing || before.daysLeft === null || before.daysLeft <= RENEW_WHEN_DAYS_LEFT
  if (!needs) {
    return { renewed: false, state: before, note: `cert valid for ${Math.floor(before.daysLeft!)}d` }
  }

  // `undefined` = work it out; `null` = the caller knows there is no cert domain. `??` would
  // ask again.
  const domain = 'domain' in opts ? opts.domain : await tailnetCertDomain()
  if (!domain) {
    // Not an error: plenty of hosts have no Tailscale HTTPS. Say so once, at the
    // level of detail someone can act on, and leave any existing cert alone.
    return { renewed: false, state: before, note: 'no tailnet cert domain (Tailscale HTTPS not enabled) — leaving cert as-is' }
  }

  const issued = await (opts.issue ?? issueViaTailscale)(domain)
  if (!issued) {
    const left = before.daysLeft === null ? 'unknown' : `${Math.floor(before.daysLeft)}d`
    return { renewed: false, state: before, note: `RENEWAL FAILED for ${domain} — ${left} of validity left` }
  }

  // Most calls return the cached certificate. Rebinding on it would drop live connections
  // daily, so only a different one counts as a renewal.
  const current = await readFile(certPath, 'utf8').catch(() => null)
  if (current !== null && current.trim() === issued.cert.trim()) {
    const left = before.daysLeft === null ? 'unknown' : `${Math.floor(before.daysLeft)}d`
    return { renewed: false, state: before, note: `cert unchanged (${left} left) — Tailscale will reissue closer to expiry` }
  }

  await mkdir(opts.tlsDir, { recursive: true })
  // Key first: a reader between the two fails at the handshake either way, for a moment.
  await writeFileAtomic(keyPath, issued.key, { mode: 0o600 })
  await writeFileAtomic(certPath, issued.cert, { mode: 0o644 })

  const after = await inspectCert(certPath, now)
  return { renewed: true, state: after, note: `renewed ${domain}, now valid for ${Math.floor(after.daysLeft ?? 0)}d` }
}

async function issueViaTailscale(domain: string): Promise<{ cert: string; key: string } | null> {
  // "-" is stdout: the private key goes into no file but ours. Without --min-validity
  // Tailscale keeps returning its cached certificate and our renewal window means nothing.
  const r = await execCapture([
    'tailscale',
    'cert',
    '--min-validity',
    `${RENEW_WHEN_DAYS_LEFT * 24}h`,
    '--cert-file',
    '-',
    '--key-file',
    '-',
    domain,
  ]).catch(() => null)
  if (!r || r.code !== 0 || !r.stdout.includes('BEGIN CERTIFICATE')) return null
  const out = r.stdout
  const certEnd = out.indexOf('-----END CERTIFICATE-----')
  if (certEnd === -1) return null
  // Tailscale emits the full chain then the key; split at the first PEM block
  // that is a private key rather than assuming a fixed number of certificates.
  const keyStart = out.search(/-----BEGIN (RSA |EC )?PRIVATE KEY-----/)
  if (keyStart === -1) return null
  return { cert: out.slice(0, keyStart).trim() + '\n', key: out.slice(keyStart).trim() + '\n' }
}

/** The address a browser should use: the port-less :443 one when `tailscale serve` maps `/`
 *  to our port. Detected, because that is per-host configuration this code does not own. */
export async function publicDashboardUrl(localPort: number, tlsPort: number): Promise<string | null> {
  const domain = await tailnetCertDomain().catch(() => null)
  if (!domain) return null
  const r = await execCapture(['tailscale', 'serve', 'status', '--json']).catch(() => null)
  if (r && r.code === 0) {
    try {
      const j = JSON.parse(r.stdout) as { Web?: Record<string, { Handlers?: Record<string, { Proxy?: string }> }> }
      const root = j.Web?.[`${domain}:443`]?.Handlers?.['/']?.Proxy ?? ''
      if (root.includes(`:${localPort}`)) return `https://${domain}`
    } catch {
      // Fall through to the explicit-port form.
    }
  }
  return `https://${domain}:${tlsPort}`
}

/** A log line proportional to how worried we should be. */
export function renewalLogLine(r: EnsureResult): string {
  const d = r.state.daysLeft
  const urgent = r.note.includes('FAILED') || (d !== null && d <= ALARM_WHEN_DAYS_LEFT)
  return `daemon: tls ${urgent ? '🔴 ' : ''}${r.note}`
}
