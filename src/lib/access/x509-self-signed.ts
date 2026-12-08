// Minimal pure-Node/Bun X.509 v3 self-signed certificate generator (EC P-256 + SHA-256).
// Zero external dependencies (no `openssl` binary required) and supports an injected clock.

import { generateKeyPairSync, randomBytes, sign } from 'node:crypto'

export interface SelfSignedOptions {
  /** Common Name for issuer/subject (typically the hostname). */
  commonName: string
  /** DNS names for SubjectAltName (e.g. ['demo-host', 'demo-host.local', 'localhost']). */
  dnsNames: string[]
  /** IPv4 addresses for SubjectAltName (e.g. ['192.0.2.10', '127.0.0.1']). */
  ipAddresses: string[]
  /** Validity start; defaults to now. */
  notBefore?: Date
  /** Validity length in days; defaults to 365. */
  days?: number
}

function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((n, p) => n + p.length, 0)
  const out = new Uint8Array(total)
  let offset = 0
  for (const p of parts) {
    out.set(p, offset)
    offset += p.length
  }
  return out
}

function derLength(len: number): Uint8Array {
  if (len < 0x80) return new Uint8Array([len])
  const bytes: number[] = []
  let n = len
  while (n > 0) {
    bytes.unshift(n & 0xff)
    n >>= 8
  }
  return new Uint8Array([0x80 | bytes.length, ...bytes])
}

function derTlv(tag: number, ...parts: Uint8Array[]): Uint8Array {
  const body = concatBytes(...parts)
  return concatBytes(new Uint8Array([tag]), derLength(body.length), body)
}

const derSeq = (...parts: Uint8Array[]) => derTlv(0x30, ...parts)
const derSet = (...parts: Uint8Array[]) => derTlv(0x31, ...parts)
const derOctet = (bytes: Uint8Array) => derTlv(0x04, bytes)
const derBool = (v: boolean) => derTlv(0x01, new Uint8Array([v ? 0xff : 0x00]))
const derUtf8 = (s: string) => derTlv(0x0c, new TextEncoder().encode(s))

function derInt(raw: Uint8Array): Uint8Array {
  let i = 0
  while (i < raw.length - 1 && raw[i] === 0 && (raw[i + 1]! & 0x80) === 0) i++
  const trimmed = raw.subarray(i)
  const needsZero = (trimmed[0]! & 0x80) !== 0
  return derTlv(0x02, needsZero ? concatBytes(new Uint8Array([0]), trimmed) : trimmed)
}

function derBitString(bytes: Uint8Array): Uint8Array {
  return derTlv(0x03, new Uint8Array([0]), bytes)
}

function derOid(oid: string): Uint8Array {
  const arcs = oid.split('.').map(Number)
  const out: number[] = [40 * arcs[0]! + arcs[1]!]
  for (let i = 2; i < arcs.length; i++) {
    let v = arcs[i]!
    const enc: number[] = [v & 0x7f]
    v >>= 7
    while (v > 0) {
      enc.unshift(0x80 | (v & 0x7f))
      v >>= 7
    }
    out.push(...enc)
  }
  return derTlv(0x06, new Uint8Array(out))
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

function derTime(d: Date): Uint8Array {
  const year = d.getUTCFullYear()
  const rest = `${pad2(d.getUTCMonth() + 1)}${pad2(d.getUTCDate())}${pad2(d.getUTCHours())}${pad2(d.getUTCMinutes())}${pad2(d.getUTCSeconds())}Z`
  if (year >= 1950 && year < 2050) {
    return derTlv(0x17, new TextEncoder().encode(`${pad2(year % 100)}${rest}`))
  }
  return derTlv(0x18, new TextEncoder().encode(`${String(year).padStart(4, '0')}${rest}`))
}

function derExtension(oid: string, critical: boolean, value: Uint8Array): Uint8Array {
  return critical
    ? derSeq(derOid(oid), derBool(true), derOctet(value))
    : derSeq(derOid(oid), derOctet(value))
}

function ipv4Bytes(ip: string): Uint8Array | null {
  const parts = ip.split('.')
  if (parts.length !== 4) return null
  const nums = parts.map(Number)
  if (nums.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return null
  return new Uint8Array(nums)
}

function toPem(label: string, der: Uint8Array): string {
  const b64 = Buffer.from(der).toString('base64')
  const lines = b64.match(/.{1,64}/g) ?? []
  return `-----BEGIN ${label}-----\n${lines.join('\n')}\n-----END ${label}-----\n`
}

/** Generate a self-signed EC P-256 X.509 v3 certificate and PKCS#8 private key in PEM format. */
export function generateSelfSignedCert(opts: SelfSignedOptions): { cert: string; key: string } {
  const notBefore = opts.notBefore ?? new Date()
  const days = opts.days ?? 365
  const notAfter = new Date(notBefore.getTime() + days * 86_400_000)

  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  const keyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }) as string
  const spkiDer = new Uint8Array(publicKey.export({ type: 'spki', format: 'der' }))

  // Positive 16-byte serial number.
  const serial = randomBytes(16)
  serial[0] = (serial[0]! & 0x7f) || 1

  // ecdsa-with-SHA256 (RFC 5758 — no parameters).
  const sigAlg = derSeq(derOid('1.2.840.10045.4.3.2'))
  const name = derSeq(derSet(derSeq(derOid('2.5.4.3'), derUtf8(opts.commonName))))

  const sanEntries: Uint8Array[] = []
  for (const dns of [...new Set(opts.dnsNames.filter(Boolean))]) {
    sanEntries.push(derTlv(0x82, new TextEncoder().encode(dns)))
  }
  for (const ip of [...new Set(opts.ipAddresses.filter(Boolean))]) {
    const bytes = ipv4Bytes(ip)
    if (bytes) sanEntries.push(derTlv(0x87, bytes))
  }

  const extensions = derSeq(
    // basicConstraints: cA=false
    derExtension('2.5.29.19', true, derSeq()),
    // keyUsage: digitalSignature (bit 0)
    derExtension('2.5.29.15', true, derTlv(0x03, new Uint8Array([7, 0x80]))),
    // extKeyUsage: id-kp-serverAuth
    derExtension('2.5.29.37', false, derSeq(derOid('1.3.6.1.5.5.7.3.1'))),
    // subjectAltName
    derExtension('2.5.29.17', false, derSeq(...sanEntries)),
  )

  const tbs = derSeq(
    derTlv(0xa0, derInt(new Uint8Array([2]))), // v3
    derInt(serial),
    sigAlg,
    name, // issuer
    derSeq(derTime(notBefore), derTime(notAfter)),
    name, // subject === issuer
    spkiDer,
    derTlv(0xa3, extensions),
  )

  const sig = new Uint8Array(sign('sha256', tbs, privateKey))
  const certDer = derSeq(tbs, sigAlg, derBitString(sig))

  return { cert: toPem('CERTIFICATE', certDer), key: keyPem }
}
