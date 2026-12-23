// HOW A WORKER AND ITS PRIMARY TRUST EACH OTHER (docs/WORKERS.md), one file for both sides.
//
//   - The primary has its own self-signed certificate for worker traffic, <home>/auth/worker-tls/,
//     made once and kept (20 years): no public CA, no `tailscale cert`. Its public key's SHA-256
//     is the PIN.
//   - The join link the owner copies carries the primary's https address, that pin, a one-time
//     token and the name the owner chose: `seeyourai://join?primary=…&pin=…&token=…&name=…`.
//     It is pasted into `seeyourai worker join '<link>'` or the worker's own setup page.
//   - The worker refuses an http address, and any certificate whose key is not the pinned one.
//     It keeps the certificate it checked and, after that, trusts that one certificate and
//     nothing else (fetch `tls.ca`), with the pin checked again on every connection.
//   - At join the worker makes its own Ed25519 key pair and sends the public half; the primary
//     keeps it beside the worker's token, and every later call is signed (method, path, time,
//     a nonce, the body's hash). A call that is unsigned, stale or replayed is refused.

import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign, verify, X509Certificate } from 'node:crypto'
import { mkdir, readFile } from 'node:fs/promises'
import { connect } from 'node:tls'
import { join } from 'node:path'
import { generateSelfSignedCert } from '../lib/core/x509-self-signed.ts'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'
import { withMachineLock } from '../lib/core/machine-lock.ts'

/** The port the primary serves worker traffic on, over pinned HTTPS, and nothing else there. */
export const DEFAULT_WORKER_PORT = 4303
export const workerPortFromEnv = (env: NodeJS.ProcessEnv = process.env): number => Number(env.SEEYOURAI_WORKER_PORT) || DEFAULT_WORKER_PORT

const PIN_RE = /^sha256-[A-Za-z0-9_-]{43}$/
/** Prefix of a join token: recognisable in a paste or a log. */
export const JOIN_TOKEN_PREFIX = 'syaj_'
const JOIN_TOKEN_RE = /^syaj_[A-Za-z0-9_-]{43}$/

// ---------------------------------------------------------------- the primary's certificate

export const workerTlsDir = (authDirPath: string): string => join(authDirPath, 'worker-tls')

/** `sha256-<base64url>` of a certificate's public key (SubjectPublicKeyInfo, DER). */
export function spkiPin(cert: string | Buffer): string {
  const der = new X509Certificate(cert).publicKey.export({ type: 'spki', format: 'der' })
  return `sha256-${createHash('sha256').update(der).digest('base64url')}`
}

/** The primary's worker certificate, made now if there is none. Two processes never make two. */
export async function ensureWorkerCert(authDirPath: string, now = new Date()): Promise<{ cert: string; key: string; pin: string }> {
  const dir = workerTlsDir(authDirPath)
  const read = async () => {
    const cert = await readFile(join(dir, 'cert.pem'), 'utf8').catch(() => null)
    const key = await readFile(join(dir, 'key.pem'), 'utf8').catch(() => null)
    if (!cert || !key) return null
    try {
      // The pair must belong together: a key that is not the certificate's would serve nothing.
      const spki = (k: ReturnType<typeof createPublicKey>) => k.export({ type: 'spki', format: 'der' })
      if (!spki(createPublicKey(key)).equals(spki(new X509Certificate(cert).publicKey))) return null
      return { cert, key, pin: spkiPin(cert) }
    } catch {
      return null
    }
  }
  const have = await read()
  if (have) return have
  await mkdir(dir, { recursive: true, mode: 0o700 })
  return withMachineLock(join(dir, 'make.lock'), async () => {
    const again = await read()
    if (again) return again
    const made = generateSelfSignedCert({ commonName: 'seeyourai primary', dnsNames: ['seeyourai-primary.invalid'], ipAddresses: [], notBefore: now, days: 7300 })
    await writeFileAtomic(join(dir, 'key.pem'), made.key, { mode: 0o600 })
    await writeFileAtomic(join(dir, 'cert.pem'), made.cert, { mode: 0o600 })
    return { cert: made.cert, key: made.key, pin: spkiPin(made.cert) }
  })
}

// ---------------------------------------------------------------- the join link

export interface JoinLink {
  /** The primary's worker address: always https, a host (or IP) and a port, nothing else. */
  url: string
  pin: string
  token: string
  /** The name the owner gave this worker (shown; the primary decides it from the token). */
  name: string
}

export const newJoinToken = (): string => `${JOIN_TOKEN_PREFIX}${randomBytes(32).toString('base64url')}`
export const isJoinToken = (t: unknown): t is string => typeof t === 'string' && JOIN_TOKEN_RE.test(t)

/** `https://host:port` for a host or address. */
export function workerUrl(host: string, port: number): string {
  const h = host.includes(':') && !host.startsWith('[') ? `[${host}]` : host
  return new URL(`https://${h}:${port}`).origin
}

export function formatJoinLink(l: JoinLink): string {
  const q = new URLSearchParams({ primary: l.url, pin: l.pin, token: l.token, name: l.name })
  return `seeyourai://join?${q.toString()}`
}

/** A pasted join link, checked; never trusted beyond what it says. Plain http is refused. */
export function parseJoinLink(raw: string): JoinLink | { error: string } {
  const s = raw.trim()
  let u: URL
  try { u = new URL(s) } catch { return { error: 'that is not a join link (it starts with seeyourai://join?)' } }
  if (u.protocol !== 'seeyourai:' || u.host !== 'join') return { error: 'that is not a join link (it starts with seeyourai://join?)' }
  const primary = u.searchParams.get('primary') ?? ''
  const pin = u.searchParams.get('pin') ?? ''
  const token = u.searchParams.get('token') ?? ''
  const name = u.searchParams.get('name') ?? ''
  let p: URL
  try { p = new URL(primary) } catch { return { error: 'the join link has no primary address' } }
  if (p.protocol !== 'https:') return { error: `the primary address must be https, not ${p.protocol.replace(':', '')}: plain http is refused` }
  if (p.username || p.password || (p.pathname !== '/' && p.pathname !== '') || p.search || p.hash) return { error: 'the primary address in the join link is not a plain https://host:port' }
  if (!PIN_RE.test(pin)) return { error: 'the join link has no certificate pin (pin=sha256-…): it is not safe to use' }
  if (!isJoinToken(token)) return { error: 'the join link has no valid token' }
  if (!/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(name)) return { error: 'the join link has no valid worker name' }
  return { url: p.origin, pin, token, name }
}

// ---------------------------------------------------------------- pinned HTTPS, the worker's side

/** Connect, take whatever certificate is offered, and keep it only if its key is the pinned one. */
export function probeCert(url: string, pin: string, timeoutMs = 10_000): Promise<{ cert: string } | { error: string }> {
  const u = new URL(url)
  if (u.protocol !== 'https:') return Promise.resolve({ error: 'plain http is refused: the primary must be https' })
  const host = u.hostname.replace(/^\[|\]$/g, '')
  return new Promise(resolve => {
    let done = false
    const finish = (r: { cert: string } | { error: string }) => { if (!done) { done = true; clearTimeout(timer); sock.destroy(); resolve(r) } }
    // Checked by hand below: the pin is the trust, not a CA (a self-signed certificate has none).
    const sock = connect({ host, port: Number(u.port || 443), rejectUnauthorized: false, ...(/^[\d.:]+$/.test(host) ? {} : { servername: host }) }, () => {
      const raw = sock.getPeerCertificate()?.raw
      if (!raw) return finish({ error: `${u.host} offered no certificate` })
      let got: string
      try { got = spkiPin(raw) } catch { return finish({ error: `${u.host} offered a certificate that cannot be read` }) }
      if (got !== pin) return finish({ error: `${u.host} offered a certificate whose key is not the one in the join link (expected ${pin}, got ${got}): refused` })
      finish({ cert: new X509Certificate(raw).toString() })
    })
    sock.on('error', e => finish({ error: `could not reach ${u.host} over https: ${e.message}` }))
    const timer = setTimeout(() => finish({ error: `${u.host} did not answer over https in time` }), timeoutMs)
  })
}

/**
 * The certificate a server offers, taken without trusting it yet (the short-code join: the person
 * compares `pinFingerprint(pin)` with the one the primary's dialog shows, and only then is anything sent).
 */
export function peekCert(url: string, timeoutMs = 10_000): Promise<{ cert: string; pin: string } | { error: string }> {
  const u = new URL(url)
  if (u.protocol !== 'https:') return Promise.resolve({ error: 'plain http is refused: the primary must be https' })
  const host = u.hostname.replace(/^\[|\]$/g, '')
  return new Promise(resolve => {
    let done = false
    const finish = (r: { cert: string; pin: string } | { error: string }) => { if (!done) { done = true; clearTimeout(timer); sock.destroy(); resolve(r) } }
    const sock = connect({ host, port: Number(u.port || 443), rejectUnauthorized: false, ...(/^[\d.:]+$/.test(host) ? {} : { servername: host }) }, () => {
      const raw = sock.getPeerCertificate()?.raw
      if (!raw) return finish({ error: `${u.host} offered no certificate` })
      try { finish({ cert: new X509Certificate(raw).toString(), pin: spkiPin(raw) }) } catch { finish({ error: `${u.host} offered a certificate that cannot be read` }) }
    })
    sock.on('error', e => finish({ error: `could not reach ${u.host} over https: ${e.message}` }))
    const timer = setTimeout(() => finish({ error: `${u.host} did not answer over https in time` }), timeoutMs)
  })
}

/** A short, readable form of a certificate pin (40 bits, like 1A2B3-C4D5E): shown on both computers to be compared by eye. */
export function pinFingerprint(pin: string): string {
  const h = createHash('sha256').update(pin).digest('hex').slice(0, 10).toUpperCase()
  return `${h.slice(0, 5)}-${h.slice(5)}`
}

/** TLS options for fetch that trust exactly this certificate, and check its key again every time. */
export function pinnedTls(cert: string, pin: string): { ca: string; rejectUnauthorized: true; checkServerIdentity: (host: string, peer: { raw?: Buffer }) => Error | undefined } {
  return {
    ca: cert,
    // Said, not left to the default: NODE_TLS_REJECT_UNAUTHORIZED=0 in the environment would turn both checks off.
    rejectUnauthorized: true,
    // The host name is not what is trusted (a tailnet address, a self-signed certificate): the key is.
    checkServerIdentity: (_host, peer) => {
      try { return peer.raw && spkiPin(peer.raw) === pin ? undefined : new Error('the primary’s certificate key does not match the pin') }
      catch { return new Error('the primary’s certificate cannot be read') }
    },
  }
}

// ---------------------------------------------------------------- signed requests

/** How far a signed call's clock may be from ours, either way. */
export const SIGNATURE_WINDOW_MS = 5 * 60 * 1000
const NONCE_RE = /^[0-9a-f]{32}$/
const PUBLIC_KEY_RE = /^[A-Za-z0-9_-]{40,80}$/

/** A worker's new key pair: the private half stays on the worker (PEM), the public half goes to the primary. */
export function newWorkerKeys(): { privateKey: string; publicKey: string } {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  return {
    privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string,
    publicKey: (publicKey.export({ type: 'spki', format: 'der' }) as Buffer).toString('base64url'),
  }
}

/** An Ed25519 public key as sent at join, or null. */
export function parseWorkerPublicKey(raw: unknown): string | null {
  if (typeof raw !== 'string' || !PUBLIC_KEY_RE.test(raw)) return null
  try {
    const k = createPublicKey({ key: Buffer.from(raw, 'base64url'), format: 'der', type: 'spki' })
    return k.asymmetricKeyType === 'ed25519' ? raw : null
  } catch {
    return null
  }
}

const bodyHash = (body: Uint8Array | string): string => createHash('sha256').update(body).digest('hex')
const signed = (method: string, target: string, time: string, nonce: string, hash: string) =>
  Buffer.from(['seeyourai-worker-v1', method.toUpperCase(), target, time, nonce, hash].join('\n'))

/** The headers that sign one call. `target` is the path and query, as the primary will see them. */
export function signWorkerRequest(privateKey: string, method: string, target: string, body: Uint8Array | string, now: number): Record<string, string> {
  const time = String(now)
  const nonce = randomBytes(16).toString('hex')
  const sig = sign(null, signed(method, target, time, nonce, bodyHash(body)), createPrivateKey(privateKey)).toString('base64url')
  return { 'x-worker-time': time, 'x-worker-nonce': nonce, 'x-worker-signature': sig }
}

/** Checks one call's signature; `seen` remembers nonces so a call cannot be played twice. */
export function verifyWorkerSignature(
  publicKey: string, req: { method: string; target: string; headers: Headers; body: Uint8Array },
  now: number, seen: NonceCache,
): 'ok' | 'unsigned' | 'stale' | 'replayed' | 'bad' {
  const time = req.headers.get('x-worker-time') ?? ''
  const nonce = req.headers.get('x-worker-nonce') ?? ''
  const sig = req.headers.get('x-worker-signature') ?? ''
  if (!time || !nonce || !sig) return 'unsigned'
  if (!/^\d{1,16}$/.test(time) || !NONCE_RE.test(nonce) || sig.length > 200) return 'bad'
  if (Math.abs(now - Number(time)) > SIGNATURE_WINDOW_MS || Number(time) < seen.since) return 'stale'
  let ok = false
  try {
    const key = createPublicKey({ key: Buffer.from(publicKey, 'base64url'), format: 'der', type: 'spki' })
    ok = verify(null, signed(req.method, req.target, time, nonce, bodyHash(req.body)), key, Buffer.from(sig, 'base64url'))
  } catch {
    ok = false
  }
  if (!ok) return 'bad'
  // Only a good signature spends a nonce, so nobody can use up another's.
  if (!seen.add(`${publicKey}:${nonce}`, now)) return 'replayed'
  return 'ok'
}

export interface NonceCache {
  /** False when it was already there (a replay). */
  add: (key: string, now: number) => boolean
  /** Calls stamped before this are refused: the cache is memory only, so what was spent before this process began is unknown. */
  since: number
}

/** Nonces of the last window, and no older: a call older than that is refused as stale anyway. */
export function createNonceCache(max = 100_000, since = 0): NonceCache {
  const seen = new Map<string, number>()
  let pruned = 0
  return {
    since,
    add: (key, now) => {
      if (now - pruned > SIGNATURE_WINDOW_MS || seen.size >= max) {
        pruned = now
        for (const [k, at] of seen) if (now - at > 2 * SIGNATURE_WINDOW_MS) seen.delete(k)
      }
      if (seen.has(key)) return false
      // Full of fresh nonces: refuse rather than forget one that could then be played again.
      if (seen.size >= max) return false
      seen.set(key, now)
      return true
    },
  }
}
