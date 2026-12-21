// PORTAL CHECK-IN (v2): an optional, OUTBOUND-ONLY summary this computer sends to a portal it was
// paired with (`seeyourai portal pair CODE`). Nothing is sent until it is paired.
//
// Keys. Pairing makes an Ed25519 key pair here. The private key stays in <home>/portal/key (mode
// 0600) and never leaves this computer; the portal keeps the public key. Every request is signed:
//
//   X-Key-Id:    the first 32 hex characters of sha256(raw 32-byte public key)
//   X-Signature: Ed25519 over  METHOD \n PATH \n ts \n seq \n sha256hex(body bytes),
//                base64url without padding; ts and seq are the body's own fields (0 for pairing)
//
// What is sent (buildPortalBody): the computer's name, kind, its dashboard https address (exactly
// the one given at pairing), the version, whether it is locked, and agent COUNTS (total, working,
// idle, off). Agent names and their state only with PORTAL_SHARE_NAMES=1 (at most 20). Never task
// titles, descriptions, paths, tokens or usage. `seq` rises by one on every request and is saved
// before the request goes out, so a number is never used twice.
//
// THE REPLY RULE: only the status is read, and from a 200 whether the body is exactly {"ok":true}.
// 410 means the portal does not know this key (never paired or removed there): sending stops.
// Nothing else in a reply is kept, shown or acted on.

import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto'
import { chmod, link, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'

export const PORTAL_URL_KEY = 'PORTAL_URL'
export const PORTAL_SHARE_NAMES_KEY = 'PORTAL_SHARE_NAMES'

export const SEND_EVERY_MS = 2 * 60_000
export const MIN_GAP_MS = 20_000
export const MAX_BODY_BYTES = 2048
export const MAX_NAMES = 20
export const MAX_AGENTS = 1000
export const TIMEOUT_MS = 10_000
const MAX_REPLY_BYTES = 1024

export const NAME_RULE = /^[a-z0-9][a-z0-9-]{0,31}$/

export type Kind = 'mac' | 'linux' | 'other'
export type AgentState = 'working' | 'idle' | 'off'

export const portalDir = (home: string): string => join(home, 'portal')
export const keyFile = (home: string): string => join(portalDir(home), 'key')
export const stateFile = (home: string): string => join(portalDir(home), 'portal.json')

// ------------------------------------------------------------------ settings

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost'])

export type PortalUrlRead = { state: 'off' } | { state: 'bad'; error: string } | { state: 'on'; url: string }

/** The portal's base address: https (http only for localhost), no user name or password, no query or fragment. */
export function readPortalUrl(cfg: Readonly<Record<string, string | undefined>>): PortalUrlRead {
  const raw = (cfg[PORTAL_URL_KEY] ?? '').trim()
  if (!raw) return { state: 'off' }
  return checkPortalUrl(raw)
}

export function checkPortalUrl(raw: string): PortalUrlRead {
  let u: URL
  try { u = new URL(raw) } catch { return { state: 'bad', error: `${PORTAL_URL_KEY} is not a web address` } }
  if (u.username || u.password) return { state: 'bad', error: `${PORTAL_URL_KEY} must not contain a user name or password` }
  if (u.search || u.hash) return { state: 'bad', error: `${PORTAL_URL_KEY} must not have a query or fragment` }
  const local = u.protocol === 'http:' && LOCAL_HOSTS.has(u.hostname)
  if (u.protocol !== 'https:' && !local) return { state: 'bad', error: `${PORTAL_URL_KEY} must start with https:// (http:// is only allowed for localhost)` }
  return { state: 'on', url: `${u.origin}${u.pathname.replace(/\/+$/, '')}` }
}

export const shareNames = (cfg: Readonly<Record<string, string | undefined>>): boolean => (cfg[PORTAL_SHARE_NAMES_KEY] ?? '').trim() === '1'

/** The dashboard address the portal may show: https only, no user name, password, query, fragment or path (the portal needs the address at "/"). null = not acceptable. */
export function strictDashboardUrl(raw: string | null | undefined): string | null {
  if (!raw) return null
  try {
    const u = new URL(raw.trim())
    if (u.protocol !== 'https:' || u.username || u.password || u.search || u.hash || !u.hostname || u.pathname !== '/') return null
    return u.origin
  } catch { return null }
}

/** True when `raw` is a web address that carries a path other than "/". */
export function dashboardUrlHasPath(raw: string): boolean {
  try { return new URL(raw.trim()).pathname !== '/' } catch { return false }
}

/** A computer name the portal accepts: lower case, letters, digits and dashes, at most 32. null = cannot be made one. */
export function portalName(raw: string): string | null {
  const n = raw.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+/, '').slice(0, 32).replace(/-+$/, '')
  return NAME_RULE.test(n) ? n : null
}

export const kindOf = (platform: string): Kind => (platform === 'darwin' ? 'mac' : platform === 'linux' ? 'linux' : 'other')

// ------------------------------------------------------------------ keys and signing

export const b64url = (b: Uint8Array): string => Buffer.from(b).toString('base64url')
export const sha256hex = (data: string | Uint8Array): string => createHash('sha256').update(data).digest('hex')

/** The raw 32-byte Ed25519 public key. */
export function rawPublicKey(key: KeyObject): Buffer {
  const pub = key.type === 'private' ? createPublicKey(key.export({ format: 'pem', type: 'pkcs8' }).toString()) : key
  const x = pub.export({ format: 'jwk' }).x
  if (typeof x !== 'string') throw new Error('not an Ed25519 key')
  return Buffer.from(x, 'base64url')
}

export const keyIdOf = (raw: Uint8Array): string => sha256hex(raw).slice(0, 32)

export function newKeyPair(): { privatePem: string; privateKey: KeyObject; publicRaw: Buffer; keyId: string } {
  const { privateKey } = generateKeyPairSync('ed25519')
  const publicRaw = rawPublicKey(privateKey)
  return { privatePem: privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(), privateKey, publicRaw, keyId: keyIdOf(publicRaw) }
}

export const signedString = (method: string, path: string, ts: number, seq: number, body: string): string =>
  `${method}\n${path}\n${ts}\n${seq}\n${sha256hex(Buffer.from(body, 'utf8'))}`

export const signString = (key: KeyObject, s: string): string => b64url(sign(null, Buffer.from(s, 'utf8'), key))

// ------------------------------------------------------------------ local state

export interface PortalState {
  /** The portal's base address at pairing. */
  portal: string
  keyId: string
  /** The last seq used (0 = none yet). */
  seq: number
  name: string
  /** The dashboard address given at pairing; every check-in sends exactly this. */
  url: string
  pairedAt: number
  lastAttemptAt?: number
  lastOkAt?: number
  /** Plain words from a fixed set, never reply text. */
  lastResult?: string
  /** The working count of the last check-in sent. */
  lastWorking?: number
  /** The portal answered 410: this computer was removed there. Nothing is sent. */
  removedAt?: number
}

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)

export async function readPortalState(home: string): Promise<PortalState | null> {
  try {
    const r = JSON.parse(await readFile(stateFile(home), 'utf8')) as Record<string, unknown>
    if (typeof r.portal !== 'string' || typeof r.keyId !== 'string' || typeof r.name !== 'string' || typeof r.url !== 'string') return null
    const s: PortalState = { portal: r.portal, keyId: r.keyId, seq: num(r.seq) ?? 0, name: r.name, url: r.url, pairedAt: num(r.pairedAt) ?? 0 }
    for (const k of ['lastAttemptAt', 'lastOkAt', 'lastWorking', 'removedAt'] as const) { const v = num(r[k]); if (v !== undefined) s[k] = v }
    if (typeof r.lastResult === 'string') s.lastResult = r.lastResult
    return s
  } catch { return null }
}

export const writePortalState = (home: string, s: PortalState): Promise<void> => writeFileAtomic(stateFile(home), JSON.stringify(s, null, 2) + '\n', { mode: 0o600 })

export async function readPrivateKey(home: string): Promise<KeyObject | null> {
  try { return createPrivateKey(await readFile(keyFile(home), 'utf8')) } catch { return null }
}

export async function writePrivateKey(home: string, pem: string): Promise<void> {
  await mkdir(portalDir(home), { recursive: true, mode: 0o700 })
  await chmod(portalDir(home), 0o700).catch(() => {})
  await writeFileAtomic(keyFile(home), pem, { mode: 0o600 })
}

export async function forgetLocal(home: string): Promise<void> {
  await rm(keyFile(home), { force: true })
  await rm(stateFile(home), { force: true })
}

// ------------------------------------------------------------------ the lock

export const lockFile = (home: string): string => join(portalDir(home), 'portal.lock')
/** A lock older than this is from a run that died: taken over. */
const STALE_LOCK_MS = 60_000
/** A lock file with no pid in it (left by an older version that died between creating and writing it) this long is taken over. */
const EMPTY_LOCK_MS = 5_000

const alive = (pid: number): boolean => {
  try { process.kill(pid, 0); return true } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM' }
}

/**
 * One reader-and-writer of the portal state at a time, across processes (the daemon's check-in pass
 * and `portal leave`): an exclusive lock file holding the pid. A lock whose process is gone, or that is
 * older than a minute, is taken over. Hold it only around read + seq + write, never around a request.
 *
 * The pid is written to a file of our own first and that file is hard-linked into place, so the lock
 * appears with its pid already in it: a waiter never sees an empty lock and takes a live holder for dead.
 */
export async function withPortalLock<T>(home: string, fn: () => Promise<T>, o: { waitMs?: number } = {}): Promise<T> {
  const file = lockFile(home)
  await mkdir(portalDir(home), { recursive: true, mode: 0o700 })
  const until = Date.now() + (o.waitMs ?? 15_000)
  const mine = `${file}.${process.pid}.${randomBytes(6).toString('hex')}`
  try {
    await writeFile(mine, String(process.pid), { mode: 0o600 })
    for (;;) {
      try {
        await link(mine, file)
        break
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
      }
      // Gone between our link and here: the holder let go, so try again (never remove what we did not look at).
      const text = await readFile(file, 'utf8').catch(() => null)
      const st = await stat(file).catch(() => null)
      if (text === null || !st) continue
      const pid = Number(text.trim())
      const age = Date.now() - st.mtimeMs
      const dead = pid > 0 ? !alive(pid) : age > EMPTY_LOCK_MS
      if (dead || age > STALE_LOCK_MS) { await rm(file, { force: true }); continue }
      if (Date.now() >= until) throw new Error('another portal run holds the lock')
      await new Promise<void>(r => setTimeout(r, 50))
    }
  } finally {
    await rm(mine, { force: true })
  }
  try {
    return await fn()
  } finally {
    await rm(file, { force: true })
  }
}

/**
 * Under the lock: read the state, take the next seq and save it before it is used. null when there
 * is no state, the key file is gone, or the pairing is not `keyId` any more: nothing is written then.
 */
export async function reserveSeq(home: string, keyId?: string): Promise<{ state: PortalState; key: KeyObject; seq: number } | null> {
  return withPortalLock(home, async () => {
    const st = await readPortalState(home)
    if (!st || (keyId !== undefined && st.keyId !== keyId)) return null
    const key = await readPrivateKey(home)
    if (!key) return null
    const seq = await nextSeq(home, st)
    return { state: st, key, seq }
  })
}

/**
 * Under the lock: save the result of a request on the state as it is NOW (so a seq taken meanwhile
 * is kept). Writes nothing when the pairing was left or its key is gone. Returns whether it wrote.
 */
export async function recordResult(home: string, keyId: string, patch: Partial<PortalState>): Promise<boolean> {
  return withPortalLock(home, async () => {
    const st = await readPortalState(home)
    if (!st || st.keyId !== keyId || !(await readPrivateKey(home))) return false
    await writePortalState(home, { ...st, ...patch })
    return true
  })
}

/** Under the lock: delete the key and the state. */
export const forgetLocked = (home: string): Promise<void> => withPortalLock(home, () => forgetLocal(home))

/** Take the next seq and save it before it is used. Call it under the lock (see reserveSeq). */
export async function nextSeq(home: string, s: PortalState): Promise<number> {
  s.seq += 1
  await writePortalState(home, s)
  return s.seq
}

// ------------------------------------------------------------------ the body

export interface AgentCount { total: number; working: number; idle: number; off: number }
export interface AgentSeen { name: string; state: AgentState }

export interface CheckinV2 {
  v: 2; seq: number; ts: number; name: string; kind: Kind; url: string; version: string; locked: boolean
  agents: AgentCount
  names?: AgentSeen[]
}

export function countAgents(agents: readonly AgentSeen[]): AgentCount {
  const c = { total: agents.length, working: 0, idle: 0, off: 0 }
  for (const a of agents) c[a.state] += 1
  return c
}

const STATES = new Set<AgentState>(['working', 'idle', 'off'])

/** The whole body, field by field: nothing reaches it that is not named here. */
export function buildPortalBody(o: {
  seq: number; ts: number; name: string; kind: Kind; url: string; version: string; locked: boolean
  agents: readonly AgentSeen[]; shareNames: boolean
}): CheckinV2 {
  const body: CheckinV2 = {
    v: 2, seq: o.seq, ts: o.ts, name: o.name, kind: o.kind, url: o.url, version: String(o.version).slice(0, 64), locked: o.locked === true,
    agents: countAgents(o.agents),
  }
  if (o.shareNames) {
    body.names = o.agents
      .filter(a => NAME_RULE.test(a.name) && STATES.has(a.state))
      .slice(0, MAX_NAMES)
      .map(a => ({ name: a.name, state: a.state }))
  }
  return body
}

// ------------------------------------------------------------------ sending

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>
export type Outcome = 'ok' | 'gone' | 'failed'
export interface SendOutcome { outcome: Outcome; status?: number; error?: string }

async function readCapped(res: Response): Promise<string | null> {
  if (!res.body) return ''
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > MAX_REPLY_BYTES) { void reader.cancel().catch(() => {}); return null }
    chunks.push(value)
  }
  return Buffer.concat(chunks).toString('utf8')
}

const FIXED: Record<number, string> = {
  400: 'the portal refused the request as malformed (400)',
  401: 'the portal did not accept the signature or the time (401); check this computer\'s clock',
  403: 'the pairing code is wrong, used or expired (403)',
  409: 'the portal refused it (409): a repeated number, a different name or address, or the name is taken',
  413: 'the request was too big for the portal (413)',
  503: 'the portal cannot pair computers right now (503)',
}

/**
 * Sign and post one request. `body` is the exact text sent. Only the status (and, for a 200,
 * whether the body is {"ok":true}) is looked at.
 */
export async function postSigned(o: {
  base: string; path: string; body: string; ts: number; seq: number; key: KeyObject; keyId?: string; fetch?: FetchLike
}): Promise<SendOutcome> {
  const checked = checkPortalUrl(o.base)
  if (checked.state !== 'on') return { outcome: 'failed', error: checked.state === 'bad' ? checked.error : 'no portal address' }
  if (Buffer.byteLength(o.body, 'utf8') > MAX_BODY_BYTES) return { outcome: 'failed', error: 'the check-in would be over 2 KB, so it is not sent' }
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    'x-signature': signString(o.key, signedString('POST', o.path, o.ts, o.seq, o.body)),
  }
  if (o.keyId) headers['x-key-id'] = o.keyId
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS)
  const doFetch = o.fetch ?? ((u, i) => fetch(u, i))
  try {
    const res = await doFetch(`${checked.url}${o.path}`, { method: 'POST', redirect: 'manual', signal: ctl.signal, headers, body: o.body })
    if (res.status === 410) { void res.body?.cancel().catch(() => {}); return { outcome: 'gone', status: 410 } }
    if (res.status !== 200) {
      void res.body?.cancel().catch(() => {})
      return { outcome: 'failed', status: res.status, error: FIXED[res.status] ?? `the portal did not accept it (HTTP ${res.status})` }
    }
    const text = await readCapped(res)
    let ok = false
    try {
      const p: unknown = text === null ? null : JSON.parse(text)
      ok = typeof p === 'object' && p !== null && !Array.isArray(p) && (p as { ok?: unknown }).ok === true
    } catch { /* not JSON */ }
    return ok ? { outcome: 'ok', status: 200 } : { outcome: 'failed', status: 200, error: 'the portal\'s reply did not confirm it' }
  } catch {
    return { outcome: 'failed', error: 'could not reach the portal' }
  } finally {
    clearTimeout(timer)
  }
}

// ------------------------------------------------------------------ status

const ago = (ms: number): string => {
  const s = Math.max(0, Math.round(ms / 1000))
  return s < 90 ? `${s}s ago` : s < 90 * 60 ? `${Math.round(s / 60)} min ago` : s < 36 * 3600 ? `${Math.round(s / 3600)}h ago` : `${Math.round(s / 86400)} days ago`
}

export interface PortalStatus { state: 'ok' | 'warn'; detail: string }

/** One plain line: not paired, paired (last check-in), or removed. Never the key. */
export function describePortal(s: PortalState | null, hasKey: boolean, now: number): PortalStatus {
  if (!s) return { state: 'ok', detail: 'Not paired. To pair: get a code on the portal, then run seeyourai portal pair CODE.' }
  if (s.removedAt !== undefined) return { state: 'warn', detail: `Removed from the portal ${ago(now - s.removedAt)}; nothing is sent. To pair again: seeyourai portal leave, then seeyourai portal pair CODE.` }
  if (!hasKey) return { state: 'warn', detail: 'Paired, but the key file is missing, so nothing is sent. Remove it on the portal, then pair again.' }
  const last = s.lastOkAt !== undefined ? `last check-in ok ${ago(now - s.lastOkAt)}` : 'no check-in received yet'
  if (s.lastResult && s.lastResult !== 'ok') return { state: 'warn', detail: `Paired as ${s.name}, ${last}. Last problem: ${s.lastResult}.` }
  return { state: 'ok', detail: `Paired as ${s.name}, ${last}.` }
}
