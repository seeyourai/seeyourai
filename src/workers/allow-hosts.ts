// The hosts a job may be allowed to reach (`job run --allow-host`): which names are acceptable, which addresses
// they may resolve to, and the install-wide list any agent may ask for without the owner.
//
// A job's sandbox network is the one thing standing between a job and the worker's own loopback and private
// network (the daemon treats loopback as full access), so a name is refused when it is a special-use name
// (localhost, .local, .internal, .ts.net, ...) or a wildcard-DNS service that points anywhere, and the worker
// resolves every host before the job starts and refuses one that lands on a loopback, private, link-local,
// shared (CGNAT), unique-local or unspecified address.

import { lookup } from 'node:dns/promises'
import { join } from 'node:path'
import { readFile } from 'node:fs/promises'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'

/** Most hosts one job may be allowed to reach. */
export const MAX_ALLOW_HOSTS = 20
const HOST_RE = /^(?=.{3,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/

/** Names (and everything under them) that are local, private or reserved by standard, or that exist to point at any address. */
const SPECIAL_SUFFIXES = [
  'localhost', 'local', 'internal', 'home.arpa', 'test', 'invalid', 'example', 'onion', 'ts.net', 'lan', 'localdomain', 'intranet', 'corp', 'home', 'arpa',
  'localtest.me', 'lvh.me', 'vcap.me', 'nip.io', 'sslip.io', 'xip.io', 'traefik.me', 'lacolhost.com', 'fuf.me',
  'localho.st', 'localh.st', 'local.gd', 'nip.direct', '1u.ms', 'rbndr.us',
]

/** Why this lowercase name may not be allowed, or null. */
export function specialUseReason(host: string): string | null {
  for (const s of SPECIAL_SUFFIXES) if (host === s || host.endsWith(`.${s}`)) return `.${s} names reach this computer or its private network`
  return null
}

/** A single list of plain host names: lowercase, de-duplicated; no address, port, wildcard, path or special-use name. */
export function validateAllowHosts(raw: unknown): { ok: true; hosts: string[] } | { ok: false; error: string } {
  if (raw === undefined) return { ok: true, hosts: [] }
  if (!Array.isArray(raw)) return { ok: false, error: 'allowHosts must be a list of host names' }
  const hosts: string[] = []
  for (const h of raw) {
    const v = typeof h === 'string' ? h.trim().toLowerCase() : ''
    // A name ending in a letter is never an IP address; no wildcard, port, scheme or path gets through the pattern.
    if (!HOST_RE.test(v)) return { ok: false, error: `not a host name: ${JSON.stringify(String(h).slice(0, 60))} (a name like github.com: no address, port, wildcard or path)` }
    const why = specialUseReason(v)
    if (why) return { ok: false, error: `${v} is refused: ${why}` }
    if (!hosts.includes(v)) hosts.push(v)
  }
  if (hosts.length > MAX_ALLOW_HOSTS) return { ok: false, error: `at most ${MAX_ALLOW_HOSTS} allowed hosts` }
  return { ok: true, hosts }
}

/** An IPv4 address as 4 bytes, or null. */
function v4Bytes(s: string): number[] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s)
  if (!m) return null
  const b = m.slice(1).map(Number)
  return b.every(n => n <= 255) ? b : null
}

/** An IPv6 address (compressed, uncompressed or with a dotted IPv4 tail; a zone is ignored) as 16 bytes, or null. */
function v6Bytes(raw: string): number[] | null {
  let s = raw.toLowerCase().replace(/^\[|\]$/g, '').replace(/%.*$/, '')
  const tail = /(\d+\.\d+\.\d+\.\d+)$/.exec(s)
  if (tail) {
    const v = v4Bytes(tail[1]!)
    if (!v) return null
    s = s.slice(0, -tail[1]!.length) + ((v[0]! << 8) | v[1]!).toString(16) + ':' + ((v[2]! << 8) | v[3]!).toString(16)
  }
  const halves = s.split('::')
  if (halves.length > 2) return null
  const groups = (t: string) => (t === '' ? [] : t.split(':'))
  const head = groups(halves[0]!)
  const rest = halves.length === 2 ? groups(halves[1]!) : []
  if (halves.length === 1 ? head.length !== 8 : head.length + rest.length > 7) return null
  const all = halves.length === 1 ? head : [...head, ...Array(8 - head.length - rest.length).fill('0'), ...rest]
  const out: number[] = []
  for (const g of all) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return null
    const n = parseInt(g, 16)
    out.push(n >> 8, n & 255)
  }
  return out
}

/** One spelling for an address, so two spellings of it compare equal (IPv4-mapped IPv6 as its IPv4); null when it is not one. */
export function addressKey(addr: string): string | null {
  const v4 = v4Bytes(addr)
  if (v4) return v4.join('.')
  const b = v6Bytes(addr)
  if (!b) return null
  if (b.slice(0, 10).every(x => x === 0) && b[10] === 255 && b[11] === 255) return b.slice(12).join('.')
  return b.map(x => x.toString(16).padStart(2, '0')).join('')
}

const internalV4 = ([a, b, c]: number[]): boolean =>
  a === 0 || a === 10 || a === 127 || (a === 100 && b! >= 64 && b! <= 127) || (a === 169 && b === 254) || (a === 172 && b! >= 16 && b! <= 31) ||
  (a === 192 && b === 168) || (a === 192 && b === 0 && c === 0) || (a === 198 && (b === 18 || b === 19)) || a! >= 224

/**
 * Loopback, private (RFC 1918), link-local, shared (100.64/10), unique-local, unspecified, multicast or reserved? Addresses are parsed to
 * bytes, so every spelling counts (uncompressed IPv6, IPv4-mapped ::ffff:0:0/96, IPv4-compatible ::/96, NAT64 64:ff9b::/96, 6to4).
 * Something that is not an address counts as unsafe.
 */
export function isInternalAddress(addr: string): boolean {
  const v4 = v4Bytes(addr)
  if (v4) return internalV4(v4)
  const b = v6Bytes(addr)
  if (!b) return true
  const zeros = (n: number) => b.slice(0, n).every(x => x === 0)
  if (zeros(12)) return true // ::/96: unspecified, loopback and the old IPv4-compatible form
  if (zeros(10) && b[10] === 255 && b[11] === 255) return internalV4(b.slice(12)) // ::ffff:0:0/96
  if (b[0] === 0 && b[1] === 0x64 && b[2] === 0xff && b[3] === 0x9b && b.slice(4, 12).every(x => x === 0)) return internalV4(b.slice(12)) // 64:ff9b::/96
  const hi = (b[0]! << 8) | b[1]!
  return (hi & 0xfe00) === 0xfc00 || (hi & 0xffc0) === 0xfe80 || (hi & 0xffc0) === 0xfec0 || (hi & 0xff00) === 0xff00 || hi === 0x2002 || (hi === 0x2001 && b[2] === 0x0d && b[3] === 0xb8) || (hi === 0x2001 && b[2] === 0 && b[3] === 0)
}

export type HostResolver = (host: string) => Promise<string[]>
const systemResolver: HostResolver = async host => (await lookup(host, { all: true })).map(a => a.address)

/**
 * Resolve every host now and say which ones the job may not have: one that does not resolve, or any address of it that is internal.
 * Run on the worker before the job starts. (The sandbox's own proxy resolves again when the job connects; this is a check, not a pin.)
 */
export async function refusedHosts(hosts: readonly string[], resolve: HostResolver = systemResolver): Promise<{ host: string; why: string }[]> {
  const out: { host: string; why: string }[] = []
  for (const host of hosts) {
    let addrs: string[]
    try { addrs = await resolve(host) } catch { out.push({ host, why: 'does not resolve' }); continue }
    const bad = addrs.find(isInternalAddress)
    if (!addrs.length) out.push({ host, why: 'resolves to nothing' })
    else if (bad) out.push({ host, why: `resolves to ${bad}, an address on this computer or its private network` })
  }
  return out
}

/** Hosts any agent may ask for without the owner (install-wide; the owner changes it). Empty until the owner opts in: any host a job may reach is somewhere it can send what it can read. */
export const DEFAULT_ALLOWED_HOSTS: readonly string[] = []

const hostsFile = (home: string) => join(home, 'job-allowed-hosts.json')

export async function loadAllowedHosts(home: string): Promise<string[]> {
  const raw = await readFile(hostsFile(home), 'utf8').catch(() => null)
  if (raw === null) return [...DEFAULT_ALLOWED_HOSTS]
  try {
    const v = validateAllowHosts((JSON.parse(raw) as { hosts?: unknown }).hosts ?? [])
    return v.ok ? v.hosts : [...DEFAULT_ALLOWED_HOSTS]
  } catch { return [...DEFAULT_ALLOWED_HOSTS] }
}

export async function saveAllowedHosts(home: string, hosts: readonly string[]): Promise<void> {
  await writeFileAtomic(hostsFile(home), `${JSON.stringify({ hosts }, null, 2)}\n`, { mode: 0o600 })
}
