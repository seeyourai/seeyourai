// Keeps the daemon's TLS certificate alive: Let's Encrypt, issued by Tailscale for the
// host's MagicDNS name (e.g. alphabot.tail1234.ts.net). WebAuthn needs a real domain and
// refuses a bare IP, so passkeys depend on it. It lasts ~90 days; if it lapses the dashboard
// and passkey sign-in stop together, so renewal is the daemon's own job and a failure is
// loud while there is time.

import { execCapture } from '../lib/core/proc.ts'
import { tailscaleCommand } from '../lib/system/tailscale.ts'
import { readFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { X509Certificate } from 'node:crypto'
import { hostname as osHostname, networkInterfaces } from 'node:os'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'
import { generateSelfSignedCert } from '../lib/core/x509-self-signed.ts'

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

/** Tailscale's command with these arguments; without Tailscale here it fails, as a command that is not there does. */
const tailscale = (...args: string[]) => execCapture([...(tailscaleCommand() ?? ['tailscale']), ...args])

/** The tailnet name this computer can get a certificate for, or null. Read, not configured, so
 *  a rename or a move follows. */
export async function tailnetCertDomain(): Promise<string | null> {
  const r = await tailscale('status', '--json').catch(() => null)
  if (!r || r.code !== 0) return null
  try {
    const j = JSON.parse(r.stdout) as { CertDomains?: string[] }
    return j.CertDomains?.[0] ?? null
  } catch {
    return null
  }
}

/** Why this computer can or cannot get a certificate. HTTPS is a per-tailnet toggle in the admin
 *  console that nothing on the machine can set, so the reason has to name it. */
export type TlsDiagnosis =
  | { ok: true; domain: string }
  | { ok: false; reason: 'no-tailscale'; message: string }
  | { ok: false; reason: 'not-running'; message: string }
  | { ok: false; reason: 'https-disabled'; message: string }

/** `timeoutMs`: how long Tailscale may take to answer; for a page, which must not hang on it. */
export async function diagnoseTls(o: { timeoutMs?: number } = {}): Promise<TlsDiagnosis> {
  const command = tailscaleCommand()
  if (!command) {
    return {
      ok: false,
      reason: 'no-tailscale',
      message:
        'Tailscale was not found on this computer.\n' +
        '  The HTTPS certificate comes from your tailnet, so this is the prerequisite.\n' +
        '  Install: https://tailscale.com/download — then run this again.\n' +
        '  Without Tailscale the dashboard stays HTTP on localhost. Other devices\n' +
        '  sign in from the sign-in page; who may get in is the owner\'s call.\n' +
        '  Or for HTTPS on your LAN without Tailscale (browser warns once, no passkeys):\n' +
        '    seeyourai tls setup --self-signed',
    }
  }
  const st = await execCapture([...command, 'status', '--json'], { ...(o.timeoutMs ? { timeoutMs: o.timeoutMs } : {}) }).catch(() => null)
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

export type TlsSource = {
  kind: 'tailscale' | 'self-signed'
  createdAt?: string
}

export async function readTlsSource(tlsDir: string): Promise<TlsSource | null> {
  const raw = await readFile(join(tlsDir, 'source.json'), 'utf8').catch(() => null)
  if (!raw) return null
  try {
    const j = JSON.parse(raw) as { kind?: unknown; createdAt?: unknown }
    if (j.kind === 'tailscale' || j.kind === 'self-signed') {
      return { kind: j.kind, ...(typeof j.createdAt === 'string' ? { createdAt: j.createdAt } : {}) }
    }
  } catch {
    // ignore corrupt source.json
  }
  return null
}

async function writeTlsSource(tlsDir: string, source: TlsSource): Promise<void> {
  await writeFileAtomic(join(tlsDir, 'source.json'), JSON.stringify(source, null, 2) + '\n', { mode: 0o644 })
}

export function isSelfSignedCert(pem: string): boolean {
  try {
    const x = new X509Certificate(pem)
    return x.issuer === x.subject
  } catch {
    return false
  }
}

/** Non-loopback, non-link-local IPv4 addresses on this computer's interfaces. */
export function localLanIps(): string[] {
  const out: string[] = []
  const ifaces = networkInterfaces()
  for (const list of Object.values(ifaces)) {
    for (const addr of list ?? []) {
      if (addr.family !== 'IPv4' || addr.internal) continue
      if (addr.address.startsWith('127.') || addr.address.startsWith('169.254.')) continue
      if (!out.includes(addr.address)) out.push(addr.address)
    }
  }
  return out
}

/** Hostname variants for self-signed SANs: hostname, short name, <short>.local, localhost. */
export function localHostnames(hostname = osHostname()): string[] {
  const clean = hostname.trim().replace(/\.$/, '')
  const base = clean.replace(/\.local$/i, '')
  const out = [clean, base, base ? `${base}.local` : '', 'localhost']
  return [...new Set(out.filter(Boolean))]
}

/** Which of `lanIps` are NOT covered by `pem`'s SubjectAltName. */
export function missingCertIps(pem: string, lanIps: string[]): string[] {
  if (lanIps.length === 0) return []
  try {
    const x = new X509Certificate(pem)
    return lanIps.filter(ip => !x.checkIP(ip))
  } catch {
    return []
  }
}

export interface SelfSignedSetupOpts {
  tlsDir: string
  force?: boolean
  now?: Date
  days?: number
  /** Injectable for tests so nothing inspects the real machine's interfaces. */
  lanIps?: string[]
  hostname?: string
}

export type SelfSignedSetupResult =
  | {
      ok: true
      certPath: string
      keyPath: string
      notAfter: Date
      dnsNames: string[]
      ipAddresses: string[]
      replaced?: string
    }
  | {
      ok: false
      reason: 'existing-cert'
      existingDescription: string
    }

function describeExistingCert(pem: string, state: CertState): string {
  const parts: string[] = []
  try {
    const x = new X509Certificate(pem)
    if (x.subject) parts.push(x.subject.replace(/\n/g, ', '))
  } catch {
    // unreadable
  }
  if (state.notAfter) parts.push(`expires ${state.notAfter.toISOString().slice(0, 10)}`)
  return parts.length > 0 ? `existing certificate (${parts.join(', ')})` : 'existing certificate on disk'
}

/** Generate and write a self-signed certificate for LAN use without Tailscale. */
export async function provisionSelfSigned(opts: SelfSignedSetupOpts): Promise<SelfSignedSetupResult> {
  const now = opts.now ?? new Date()
  const days = opts.days ?? 365
  const certPath = join(opts.tlsDir, 'cert.pem')
  const keyPath = join(opts.tlsDir, 'key.pem')

  const existingPem = await readFile(certPath, 'utf8').catch(() => null)
  let replaced: string | undefined
  if (existingPem !== null) {
    const source = await readTlsSource(opts.tlsDir)
    const isSelf = source ? source.kind === 'self-signed' : isSelfSignedCert(existingPem)
    if (!isSelf) {
      const state = await inspectCert(certPath, now)
      const desc = describeExistingCert(existingPem, state)
      if (!opts.force) {
        return { ok: false, reason: 'existing-cert', existingDescription: desc }
      }
      replaced = desc
    }
  }

  const lanIps = opts.lanIps ?? localLanIps()
  const dnsNames = localHostnames(opts.hostname)
  const ipAddresses = [...new Set([...lanIps, '127.0.0.1'])]
  const commonName = dnsNames[0] ?? 'localhost'

  const { cert, key } = generateSelfSignedCert({
    commonName,
    dnsNames,
    ipAddresses,
    notBefore: now,
    days,
  })

  await mkdir(opts.tlsDir, { recursive: true })
  await writeFileAtomic(keyPath, key, { mode: 0o600 })
  await writeFileAtomic(certPath, cert, { mode: 0o644 })
  await writeTlsSource(opts.tlsDir, { kind: 'self-signed', createdAt: now.toISOString() })

  const notAfter = new Date(now.getTime() + days * 86_400_000)
  return { ok: true, certPath, keyPath, notAfter, dnsNames, ipAddresses, ...(replaced ? { replaced } : {}) }
}

export interface TlsSummary {
  kind: 'none' | 'tailscale' | 'self-signed' | 'broken'
  expiresAt?: string
  daysLeft?: number
  nearExpiry?: boolean
  expired?: boolean
  missingIps?: string[]
}

/** Structured TLS status for `seeyourai tls status` and the dashboard. */
export async function inspectTlsSummary(
  tlsDir: string,
  opts: { now?: Date; lanIps?: string[] } = {},
): Promise<TlsSummary> {
  const now = opts.now ?? new Date()
  const certPath = join(tlsDir, 'cert.pem')
  const pem = await readFile(certPath, 'utf8').catch(() => null)
  if (pem === null) return { kind: 'none' }

  const notAfter = certNotAfter(pem)
  if (!notAfter) return { kind: 'broken' }

  const daysLeft = (notAfter.getTime() - now.getTime()) / 86_400_000
  const source = await readTlsSource(tlsDir)
  const kind = source ? source.kind : isSelfSignedCert(pem) ? 'self-signed' : 'tailscale'
  const expiresAt = notAfter.toISOString().slice(0, 10)
  const expired = daysLeft < 0
  const nearExpiry = daysLeft <= RENEW_WHEN_DAYS_LEFT

  if (kind === 'self-signed') {
    const lanIps = opts.lanIps ?? localLanIps()
    const missingIps = missingCertIps(pem, lanIps)
    return {
      kind,
      expiresAt,
      daysLeft,
      nearExpiry,
      expired,
      ...(missingIps.length > 0 ? { missingIps } : {}),
    }
  }
  return { kind, expiresAt, daysLeft, nearExpiry, expired }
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

  const source = await readTlsSource(opts.tlsDir)
  // A cert made by hand (no source.json) counts too: issuer == subject means it is self-signed,
  // and `tailscale cert` must never be asked to replace it.
  const pem = source ? null : await readFile(certPath, 'utf8').catch(() => null)
  const selfSigned = source ? source.kind === 'self-signed' : !!pem && isSelfSignedCert(pem)
  if (selfSigned && !opts.force) {
    if (before.missing) {
      return { renewed: false, state: before, note: 'self-signed cert missing — run seeyourai tls setup --self-signed' }
    }
    if (before.daysLeft === null) {
      return { renewed: false, state: before, note: 'self-signed cert unreadable — run seeyourai tls setup --self-signed' }
    }
    const exp = before.notAfter?.toISOString().slice(0, 10) ?? 'unknown'
    if (before.daysLeft < 0) {
      return { renewed: false, state: before, note: `self-signed cert expired ${exp} — run seeyourai tls setup --self-signed again` }
    }
    if (before.daysLeft <= RENEW_WHEN_DAYS_LEFT) {
      return { renewed: false, state: before, note: `self-signed cert expires ${exp} — run seeyourai tls setup --self-signed again` }
    }
    return { renewed: false, state: before, note: `self-signed cert valid for ${Math.floor(before.daysLeft)}d` }
  }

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
  await writeTlsSource(opts.tlsDir, { kind: 'tailscale', createdAt: now.toISOString() })

  const after = await inspectCert(certPath, now)
  return { renewed: true, state: after, note: `renewed ${domain}, now valid for ${Math.floor(after.daysLeft ?? 0)}d` }
}

async function issueViaTailscale(domain: string): Promise<{ cert: string; key: string } | null> {
  // "-" is stdout: the private key goes into no file but ours. Without --min-validity
  // Tailscale keeps returning its cached certificate and our renewal window means nothing.
  const r = await tailscale(
    'cert',
    '--min-validity',
    `${RENEW_WHEN_DAYS_LEFT * 24}h`,
    '--cert-file',
    '-',
    '--key-file',
    '-',
    domain,
  ).catch(() => null)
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
  const r = await tailscale('serve', 'status', '--json').catch(() => null)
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
