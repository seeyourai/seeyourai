// DEVICE APPROVAL — "ask the owner to let this browser in".
//
// A caller the daemon would send to /login (an untrusted LAN peer, or one on a
// login-only network) can ask for access instead of typing the password. The owner says yes or
// no somewhere else (a notifier bot relays it to their phone, or the Access page),
// and only then does THAT BROWSER get an admin session.
//
// What is approved is a BROWSER, never an address. The request hands the
// requester a 32-byte secret that only that browser holds; the session is minted
// only for a caller presenting it, after approval, exactly once. Approving an IP
// would be wrong twice over: DHCP hands the address to another device tomorrow,
// and on a shared NAT the "device" is everyone behind it.
//
//   <SEEYOURAI_HOME>/auth/device-requests.json   (0600, tmp+rename)
//       { requests: [ DeviceRequest ] }
//
// The secret is stored only as a SHA-256 digest (256 random bits: no dictionary
// to attack, so no slow KDF needed — the same reasoning as session tokens).
//
// Everything that came FROM the requesting device (its typed name, its
// user-agent) is untrusted: the name is reduced to a tiny charset, the UA is
// never stored — only a summary picked from a fixed vocabulary — and the reverse
// DNS name is reduced to hostname characters. Those values end up in a mail
// a bot reads, so they must not be able to carry instructions.

import { mkdir, readFile } from 'node:fs/promises'
import { reverse } from 'node:dns/promises'
import { hostname as osHostname } from 'node:os'
import { join } from 'node:path'
import { addDevice, defaultDeviceName, deviceOf, newDeviceId } from './devices.ts'
import { allSessions, createSession, digest, keysOfLiveSessions, randomToken, signInMode, timingSafeEqual, updateAuth, toB64Url, type AuthState } from './auth-store.ts'
import { withMachineLock } from '../system/machine-lock.ts'
import { normalizeIp } from './peer-access.ts'
import { cleanLabel } from './short-signin.ts'
import { capabilitiesOf, type Capability } from './capabilities.ts'
import { DEFAULT_DEVICE_SCOPE, isGrantableScope, isSessionScope, OWNER_SESSION_MS, sessionScope, type SessionScope } from './scope-policy.ts'
import { writeFileAtomic } from '../core/atomic-write.ts'
import { isPersonId } from './people.ts'

/** A request is open for this long. */
export const REQUEST_TTL_MS = 15 * 60 * 1000
/** After approval, the waiting browser has this long to collect its session. */
export const CLAIM_WINDOW_MS = 15 * 60 * 1000
/** An approved device's admin session. (An address on the short sign-in list gets the 2 h rule instead.) */
export const DEVICE_SESSION_TTL_MS = 90 * 24 * 60 * 60 * 1000
export const MAX_REQUESTS_PER_IP_PER_HOUR = 3
export const MAX_REQUESTS_PER_HOUR = 10
/** Decided / expired records are kept this long (so the limits and the waiting page can see them), then dropped. */
export const KEEP_RECORDS_MS = 24 * 60 * 60 * 1000
const HOUR = 60 * 60 * 1000
const MAX_RECORDS = 500

export const NAME_MAX = 30
export const HOSTNAME_MAX = 60
/** 32 symbols, so a random byte maps without bias. No 0/O, no 1/I. */
export const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
export const ID_RE = /^[0-9a-f]{32}$/
export const SECRET_RE = /^[A-Za-z0-9_-]{43}$/

/**
 * 'approved-member': approved FOR A PERSON (lib/access/people). A status of its own, not 'approved' with a field, so an older
 * daemon, which drops a record whose status it does not know, makes the device ask again instead of collecting a default session.
 */
export type DeviceRequestStatus = 'pending' | 'approved' | 'approved-member' | 'denied' | 'expired' | 'claimed'

export type DeviceRequest = {
  id: string
  code: string
  /** SHA-256 (base64url) of the requester's secret. Never leaves this file. */
  secretHash: string
  ip: string
  hostname: string | null
  /** e.g. "Chrome on Android" — derived, never the raw user-agent. */
  device: string
  /** What the device typed, sanitized. Untrusted. */
  name: string
  /** Set when this device only gets a short sign-in (lib/access/short-signin). */
  shortSignIn: { label: string } | null
  createdAt: number
  expiresAt: number
  status: DeviceRequestStatus
  decidedAt: number | null
  claimedAt: number | null
  /** Chosen by the owner on approval (lib/access/scope-policy). */
  scope?: SessionScope
  /** The owner's optional words with the answer (sanitized, short). Untrusted by whoever reads it later. */
  reason?: string
  /** Made over the HTTPS address. Only such a request can be approved as Owner: its id and secret never crossed plain http. */
  https?: boolean
  /** The person the owner approved this device for (status 'approved-member', and 'claimed' after it). Never from the device. */
  personId?: string
  /** The browser already holds a person's session: who (lib/access/people). Set by the route from the cookie, never from the body; only the owner's card reads it. */
  heldPerson?: string
}

/** A request as the admin API / the requester may see it (no secret hash). */
export type PublicDeviceRequest = Omit<DeviceRequest, 'secretHash'>

export function publicRequest(r: DeviceRequest): PublicDeviceRequest {
  const { secretHash: _drop, ...rest } = r
  return rest
}

// --- sanitizers ------------------------------------------------------------

/** The owner's optional reason with an answer: plain text, controls and line breaks to spaces, at most 120 characters. */
export function sanitizeReason(v: unknown): string {
  if (typeof v !== 'string') return ''
  return v.replace(/[\u0000-\u001F\u007F-\u009F\u2028\u2029\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120)
}

/**
 * The name the requester typed. Anything outside letters, digits, space, `'`
 * and `-` is STRIPPED (so a quote, a newline, a backtick, a URL can never reach
 * the mail), runs of spaces collapse, and the result is cut to 30 characters.
 * A non-string, or an absurdly long input, is refused outright.
 */
export function sanitizeRequestName(raw: unknown): { ok: true; name: string } | { ok: false; error: string } {
  if (raw === undefined || raw === null) return { ok: true, name: '' }
  if (typeof raw !== 'string') return { ok: false, error: 'name must be text' }
  if (raw.length > 200) return { ok: false, error: `name is too long (at most ${NAME_MAX} characters)` }
  const name = raw.replace(/[^A-Za-z0-9 '\-]/g, '').replace(/ +/g, ' ').trim().slice(0, NAME_MAX).trim()
  return { ok: true, name }
}

const sanitizeName = (raw: string): string => {
  const r = sanitizeRequestName(raw)
  return r.ok ? r.name : ''
}

/** The owner's display name (SEEYOURAI_OWNER_NAME): same charset as a request name; null when unset/empty. */
export function sanitizeOwnerName(raw: string | undefined | null): string | null {
  const r = sanitizeRequestName(raw ?? '')
  return r.ok && r.name ? r.name : null
}

/** A reverse-DNS answer reduced to hostname characters, ≤ 60, no trailing dot; null if nothing is left. */
export function sanitizeHostname(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const h = raw.trim().replace(/\.$/, '').replace(/[^A-Za-z0-9.-]/g, '').slice(0, HOSTNAME_MAX)
  return h && /[A-Za-z0-9]/.test(h) ? h : null
}

/**
 * "Chrome on Android", from a fixed vocabulary. The raw user-agent is attacker
 * text and is never stored or forwarded; this can only ever produce one of the
 * strings below.
 */
export function summarizeUserAgent(ua: string | null | undefined): string {
  const s = String(ua ?? '').slice(0, 1000)
  if (!s) return 'unknown browser'
  const browser =
    /\bEdg(A|iOS)?\//.test(s) ? 'Edge'
    : /\bSamsungBrowser\//.test(s) ? 'Samsung Internet'
    : /\b(OPR|Opera)\//.test(s) ? 'Opera'
    : /\bFirefox\/|\bFxiOS\//.test(s) ? 'Firefox'
    : /\bCriOS\/|\bChrome\//.test(s) ? 'Chrome'
    : /\bSafari\//.test(s) && /\bVersion\//.test(s) ? 'Safari'
    : /\bcurl\//i.test(s) ? 'curl'
    : /^Mozilla\//.test(s) ? 'a browser'
    : 'a program'
  const os =
    /\bCrOS\b/.test(s) ? 'ChromeOS'
    : /\bAndroid\b/.test(s) ? 'Android'
    : /\biPad\b/.test(s) ? 'iPadOS'
    : /\biPhone\b|\biPod\b/.test(s) ? 'iOS'
    : /\bWindows\b/.test(s) ? 'Windows'
    : /\bMac OS X\b|\bMacintosh\b/.test(s) ? 'macOS'
    : /\bLinux\b/.test(s) ? 'Linux'
    : null
  return os ? `${browser} on ${os}` : browser
}

/** Best-effort reverse DNS with a hard timeout. Never throws. */
export async function reverseDns(ip: string, timeoutMs = 1000): Promise<string | null> {
  try {
    const names = await Promise.race([
      reverse(ip),
      new Promise<string[]>(resolve => setTimeout(() => resolve([]), timeoutMs).unref?.()),
    ])
    return sanitizeHostname(names[0])
  } catch {
    return null
  }
}

export function randomCode(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(4)), b => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('')
}
const randomHex = (bytes: number) => Array.from(crypto.getRandomValues(new Uint8Array(bytes)), b => b.toString(16).padStart(2, '0')).join('')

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

// --- the store ---------------------------------------------------------------

type File = { requests: DeviceRequest[] }

export const deviceRequestsPath = (authDirPath: string) => join(authDirPath, 'device-requests.json')

function sanitizeFile(raw: unknown): File {
  const out: File = { requests: [] }
  const list = (raw as { requests?: unknown } | null)?.requests
  if (!Array.isArray(list)) return out
  for (const v of list) {
    if (!v || typeof v !== 'object') continue
    const r = v as Record<string, unknown>
    const si = r.shortSignIn
    if (
      typeof r.id === 'string' && ID_RE.test(r.id) && typeof r.code === 'string' && typeof r.secretHash === 'string' &&
      typeof r.ip === 'string' && typeof r.createdAt === 'number' && typeof r.expiresAt === 'number' &&
      ['pending', 'approved', 'approved-member', 'denied', 'expired', 'claimed'].includes(String(r.status))
    ) {
      out.requests.push({
        id: r.id, code: r.code, secretHash: r.secretHash, ip: r.ip,
        hostname: sanitizeHostname(r.hostname),
        device: typeof r.device === 'string' ? r.device : 'unknown browser',
        name: typeof r.name === 'string' ? sanitizeName(r.name) : '',
        shortSignIn: si ? { label: cleanLabel((si as { label?: unknown }).label) } : null,
        createdAt: r.createdAt, expiresAt: r.expiresAt, status: r.status as DeviceRequestStatus,
        decidedAt: typeof r.decidedAt === 'number' ? r.decidedAt : null,
        claimedAt: typeof r.claimedAt === 'number' ? r.claimedAt : null,
        ...(isSessionScope(r.scope) ? { scope: r.scope } : {}),
        ...(typeof r.reason === 'string' && sanitizeReason(r.reason) ? { reason: sanitizeReason(r.reason) } : {}),
        ...(r.https === true ? { https: true } : {}),
        ...(isPersonId(r.personId) ? { personId: r.personId } : {}),
        ...(isPersonId(r.heldPerson) ? { heldPerson: r.heldPerson } : {}),
      })
    }
  }
  return out
}

async function loadFile(authDirPath: string): Promise<File> {
  const raw = await readFile(deviceRequestsPath(authDirPath), 'utf8').catch(() => null)
  if (raw === null) return { requests: [] }
  try { return sanitizeFile(JSON.parse(raw)) } catch { return { requests: [] } }
}

async function saveFile(authDirPath: string, f: File): Promise<void> {
  await mkdir(authDirPath, { recursive: true })
  const path = deviceRequestsPath(authDirPath)
  await writeFileAtomic(path, JSON.stringify(f, null, 2), { mode: 0o600 })
}

/** Mark lapsed requests expired and drop old records. Mutates. */
function sweep(f: File, now: number): void {
  for (const r of f.requests) {
    if ((r.status === 'pending' || r.status === 'approved' || r.status === 'approved-member') && r.expiresAt <= now) r.status = 'expired'
  }
  f.requests = f.requests.filter(r => now - r.createdAt < KEEP_RECORDS_MS).slice(-MAX_RECORDS)
}

export type RequestInput = {
  ip: string
  name: string
  device: string
  shortSignIn: { label: string } | null
  /** Made over the HTTPS address (see DeviceRequest.https). */
  https?: boolean
  /** The browser holds a person's session (lib/access/people): the card then offers that person first. */
  heldPerson?: string
}

export type RequestOutcome =
  | { kind: 'created'; request: PublicDeviceRequest; secret: string }
  /** This address already has a request waiting: same code, no new secret, no new mail. */
  | { kind: 'existing'; request: PublicDeviceRequest }
  | { kind: 'limited'; scope: 'ip' | 'global'; retryAfterSec: number }

export type DecideOutcome =
  | { kind: 'ok'; request: PublicDeviceRequest }
  | { kind: 'not-found' }
  | { kind: 'expired' }
  | { kind: 'already'; status: DeviceRequestStatus }
  /** Owner was asked for, but the request was made over plain http: it must be asked again from the https address. Nothing changed. */
  | { kind: 'not-https' }

export type ClaimOutcome =
  /** Unknown id or wrong secret — indistinguishable on purpose. */
  | { kind: 'not-found' }
  | { kind: 'pending'; expiresAt: number }
  | { kind: 'denied' }
  | { kind: 'expired' }
  | { kind: 'claimed' }
  /** Approved as Owner, but collected over plain http: Owner is granted only on the HTTPS address. The approval is ended (denied): its id and secret have crossed plain http. */
  | { kind: 'needs-https' }
  /** Approved and now spent: the caller mints the session. */
  | { kind: 'approved'; request: PublicDeviceRequest }

export interface DeviceRequestStore {
  request(input: RequestInput, now?: number): Promise<RequestOutcome>
  setHostname(id: string, hostname: string | null): Promise<void>
  /**
   * `'approved-member'` approves FOR the person in `o.personId` (no level: a person's device is always a member). The caller
   * has checked the person and that sign-in is on; the claim checks them again.
   */
  decide(id: string, verdict: 'approved' | 'approved-member' | 'denied', now?: number, scope?: SessionScope, reason?: string, o?: { personId?: string }): Promise<DecideOutcome>
  /** `https`: whether the browser collects on the HTTPS address; Owner is not handed out on plain http. */
  claim(id: string, secret: string, now?: number, o?: { https?: boolean }): Promise<ClaimOutcome>
  list(now?: number): Promise<PublicDeviceRequest[]>
}

export function createDeviceRequestStore(authDirPath: string): DeviceRequestStore {
  // Every read-modify-write goes through one chain, so two requests at once
  // cannot both see "no pending request" or both claim the same approval. The
  // lock is for the command line, which decides from another process.
  let chain: Promise<unknown> = Promise.resolve()
  const mutate = <T>(fn: (f: File) => T | Promise<T>, write = true): Promise<T> => {
    const once = async () => {
      const f = await loadFile(authDirPath)
      const r = await fn(f)
      if (write) await saveFile(authDirPath, f)
      return r
    }
    const run = chain.then(async () => {
      if (!write) return once()
      await mkdir(authDirPath, { recursive: true })
      return withMachineLock(`${deviceRequestsPath(authDirPath)}.lock`, once)
    })
    chain = run.catch(() => {})
    return run
  }
  const retryAfter = (oldest: number, now: number) => Math.max(1, Math.ceil((oldest + HOUR - now) / 1000))

  return {
    request(input, now = Date.now()) {
      return mutate(async f => {
        sweep(f, now)
        const ip = normalizeIp(input.ip)
        const waiting = f.requests.find(r => r.ip === ip && r.status === 'pending')
        if (waiting) return { kind: 'existing', request: publicRequest(waiting) } as RequestOutcome
        const recent = f.requests.filter(r => now - r.createdAt < HOUR)
        const mine = recent.filter(r => r.ip === ip)
        if (mine.length >= MAX_REQUESTS_PER_IP_PER_HOUR) {
          return { kind: 'limited', scope: 'ip', retryAfterSec: retryAfter(Math.min(...mine.map(r => r.createdAt)), now) } as RequestOutcome
        }
        if (recent.length >= MAX_REQUESTS_PER_HOUR) {
          return { kind: 'limited', scope: 'global', retryAfterSec: retryAfter(Math.min(...recent.map(r => r.createdAt)), now) } as RequestOutcome
        }
        const secret = toB64Url(crypto.getRandomValues(new Uint8Array(32)))
        const codes = new Set(f.requests.filter(r => r.status === 'pending').map(r => r.code))
        let code = randomCode()
        for (let i = 0; i < 20 && codes.has(code); i++) code = randomCode()
        const rec: DeviceRequest = {
          id: randomHex(16), code, secretHash: await digest(secret), ip, hostname: null,
          device: input.device, name: input.name, shortSignIn: input.shortSignIn,
          createdAt: now, expiresAt: now + REQUEST_TTL_MS, status: 'pending', decidedAt: null, claimedAt: null,
          ...(input.https === true ? { https: true } : {}),
          ...(isPersonId(input.heldPerson) ? { heldPerson: input.heldPerson } : {}),
        }
        f.requests.push(rec)
        return { kind: 'created', request: publicRequest(rec), secret } as RequestOutcome
      })
    },
    setHostname(id, hostname) {
      return mutate(f => {
        const r = f.requests.find(x => x.id === id)
        if (r) r.hostname = sanitizeHostname(hostname)
      })
    },
    decide(id, verdict, now = Date.now(), scope?: SessionScope, reason?: string, o = {}) {
      return mutate(f => {
        sweep(f, now)
        const r = f.requests.find(x => x.id === id)
        if (!r) return { kind: 'not-found' } as DecideOutcome
        if (r.status === 'expired') return { kind: 'expired' } as DecideOutcome
        // A yes can be taken back until the browser has collected it.
        const takeBack = verdict === 'denied' && (r.status === 'approved' || r.status === 'approved-member')
        if (r.status !== 'pending' && !takeBack) return { kind: 'already', status: r.status } as DecideOutcome
        if (verdict === 'approved' && scope === 'owner' && r.https !== true) return { kind: 'not-https' } as DecideOutcome
        if (verdict === 'approved-member' && !isPersonId(o.personId)) return { kind: 'not-found' } as DecideOutcome
        r.status = verdict
        r.decidedAt = now
        const why = sanitizeReason(reason)
        if (why) r.reason = why
        else delete r.reason
        if (verdict === 'approved') {
          r.expiresAt = now + CLAIM_WINDOW_MS
          // Owner arrives only from a route or command that asked for a fresh proof first.
          r.scope = isSessionScope(scope) ? scope : DEFAULT_DEVICE_SCOPE
          delete r.personId
        }
        if (verdict === 'approved-member') {
          r.expiresAt = now + CLAIM_WINDOW_MS
          // No level: the gate derives 'member' from the person. A stored scope would only be a way to read it as something else.
          delete r.scope
          r.personId = o.personId
        }
        if (verdict === 'denied') delete r.personId
        return { kind: 'ok', request: publicRequest(r) } as DecideOutcome
      })
    },
    async claim(id, secret, now = Date.now(), o = {}) {
      if (!ID_RE.test(id) || !SECRET_RE.test(secret)) return { kind: 'not-found' }
      const hash = await digest(secret)
      return mutate(f => {
        sweep(f, now)
        const r = f.requests.find(x => x.id === id)
        if (!r || !timingSafeEqual(hash, r.secretHash)) return { kind: 'not-found' } as ClaimOutcome
        if (r.status === 'pending') return { kind: 'pending', expiresAt: r.expiresAt } as ClaimOutcome
        if (r.status === 'denied') return { kind: 'denied' } as ClaimOutcome
        if (r.status === 'expired') return { kind: 'expired' } as ClaimOutcome
        if (r.status === 'claimed') return { kind: 'claimed' } as ClaimOutcome
        // Owner is collected only on https, and only for a request that was made there. An http try ends the
        // approval: its secret has been seen on plain http, so an eavesdropper must not be able to use it on https.
        if (r.scope === 'owner' && (o.https !== true || r.https !== true)) {
          r.status = 'denied'
          r.decidedAt = now
          return { kind: 'needs-https' } as ClaimOutcome
        }
        r.status = 'claimed'
        r.claimedAt = now
        return { kind: 'approved', request: publicRequest(r) } as ClaimOutcome
      })
    },
    list(now = Date.now()) {
      // Read-only: the sweep is applied to the copy, never written back, so a
      // CLI listing cannot clobber a request the daemon is writing.
      return mutate(f => {
        sweep(f, now)
        return f.requests.map(publicRequest)
      }, false)
    },
  }
}

// --- device sessions ---------------------------------------------------------

/** Mint the admin session an approved request earns. null: every sign-in was ended after the approval. */
export async function mintDeviceSession(
  authDirPath: string,
  request: PublicDeviceRequest,
  opts: { shortSignIn: boolean; ttlMs: number; now?: number; secure?: boolean },
): Promise<{ token: string; expiresAt: number } | null> {
  const now = opts.now ?? Date.now()
  const who = request.name ? `"${request.name}" — ${request.device}` : request.device
  const label = `${who} (approved, code ${request.code})${opts.shortSignIn ? ' (short sign-in)' : ''}`
  // The approved device gets its record, and its id, here (lib/access/devices.ts).
  const deviceId = newDeviceId()
  const scope = isSessionScope(request.scope) ? request.scope : DEFAULT_DEVICE_SCOPE
  // Owner is granted only to a session on the HTTPS address, and lasts 30 days.
  if (scope === 'owner' && opts.secure !== true) return null
  const token = await createSession(authDirPath, label, {
    allowed: s => (request.decidedAt ?? 0) > s.logoutAllAt,
    also: s => addDevice(s, { id: deviceId, name: defaultDeviceName(request.name, request.device), device: request.device, createdAt: now }),
    now, ttlMs: opts.ttlMs, meta: {
      kind: 'device', method: 'approved device', deviceId, scope,
      ...(scope === 'owner' ? { ownerUntil: now + OWNER_SESSION_MS } : {}),
      ...(opts.secure === true ? { secure: true } : {}),
      ...(scope !== 'full' && scope !== 'owner' ? { terminal: false } : {}),
      ...(request.name ? { name: request.name } : {}), requestId: request.id, ip: request.ip, hostname: request.hostname, device: request.device,
    },
  })
  return token === null ? null : { token, expiresAt: now + opts.ttlMs }
}

/**
 * Mint the session an approved-member request earns: into `personSessions`, with a device record that names the person.
 * null (the device sees `denied`, nothing is made) when every sign-in was ended after the approval, the person was removed
 * or is no longer a member, has no agents, or sign-in is no longer required: without it the network, not the person's
 * agents, would hold this device.
 */
export async function mintPersonSession(
  authDirPath: string,
  request: PublicDeviceRequest,
  opts: { shortSignIn: boolean; ttlMs: number; now?: number; secure?: boolean },
): Promise<{ token: string; expiresAt: number; personId: string } | null> {
  const now = opts.now ?? Date.now()
  const personId = request.personId
  if (!isPersonId(personId)) return null
  const token = randomToken()
  const key = await digest(token)
  const deviceId = newDeviceId()
  const who = request.name ? `"${request.name}" — ${request.device}` : request.device
  let ok = false
  await updateAuth(authDirPath, s => {
    const person = Object.hasOwn(s.people ?? {}, personId) ? s.people![personId] : undefined
    ok = !!person && person.role === 'member' && person.agents.length > 0 && signInMode(s) === 'on' && (request.decidedAt ?? 0) > s.logoutAllAt
    if (!ok || !person) return null
    const next = addDevice(s, { id: deviceId, name: defaultDeviceName(request.name, request.device), device: request.device, createdAt: now, personId })
    const live = Object.fromEntries(Object.entries(next.personSessions ?? {}).filter(([, v]) => v.expiresAt > now))
    return {
      ...next,
      personSessions: {
        ...live,
        [key]: {
          createdAt: now, expiresAt: now + opts.ttlMs, label: `${who} (approved for ${person.name}, code ${request.code})${opts.shortSignIn ? ' (short sign-in)' : ''}`,
          personId, deviceId, requestId: request.id, method: 'approved device', ip: request.ip, hostname: request.hostname, device: request.device,
          ...(opts.secure === true ? { secure: true } : {}),
        },
      },
    }
  })
  return ok ? { token, expiresAt: now + opts.ttlMs, personId } : null
}

/** A session's public handle: the request id for an approved device, else `s-` + a digest prefix. */
export const sessionHandle = (key: string, s: AuthState['sessions'][string]) =>
  s.kind === 'device' && s.requestId ? s.requestId : `s-${key.replace(/[^A-Za-z0-9]/g, '').slice(0, 16)}`

export type SessionView = {
  id: string
  kind: 'device' | 'login'
  label: string
  createdAt: number
  expiresAt: number
  ip: string | null
  hostname: string | null
  device: string | null
  lastSeenAt: number | null
  /** What this browser may do (lib/access/capabilities), defaults filled in. */
  capabilities: Record<Capability, boolean>
  /** An approved device's id and current display name (lib/access/devices.ts); null for a login, or a device with no record yet. */
  deviceId: string | null
  name: string | null
  /** When the device was approved (its record was made). */
  approvedAt: number | null
  /** What the device's page reported about its app (lib/access/device-app-version); null = never said. */
  appVersion: string | null
  appKind: 'android-app' | 'web' | null
  appSeenAt: number | null
  /** What this session is allowed to do (lib/access/scope-policy). */
  scope: SessionScope
  /** An approved device raised to Owner: when that ends (then it is Full until it signs in again). */
  ownerUntil?: number
  /** Its cookie was set on the HTTPS address, so it can be made Owner. */
  secure: boolean
  /** The person this device was approved for (lib/access/people); null for every other session. Its scope is then 'member'. */
  personId: string | null
}

/** Every live session, as the Access page / CLI lists them. Never includes a token or digest. */
export function listSessions(state: AuthState, seen?: { get(key: string): number | undefined }, now = Date.now()): SessionView[] {
  return allSessions(state)
    .filter(([, s]) => s.expiresAt > now)
    .map(([key, s]) => ({
      id: sessionHandle(key, s),
      kind: s.kind === 'device' ? 'device' : 'login',
      label: s.label,
      createdAt: s.createdAt,
      expiresAt: s.expiresAt,
      ip: s.ip ?? null,
      hostname: s.hostname ?? null,
      device: s.device ?? null,
      lastSeenAt: seen?.get(key) ?? null,
      capabilities: capabilitiesOf(s),
      deviceId: deviceOf(state, s)?.id ?? null,
      name: deviceOf(state, s)?.name ?? null,
      approvedAt: deviceOf(state, s)?.createdAt ?? null,
      appVersion: deviceOf(state, s)?.appVersion ?? null,
      appKind: deviceOf(state, s)?.appKind ?? null,
      appSeenAt: deviceOf(state, s)?.seenAt ?? null,
      scope: sessionScope(s, now),
      secure: s.secure === true,
      personId: s.person ? s.personId ?? null : null,
      ...(s.scope === 'owner' && typeof s.ownerUntil === 'number' ? { ownerUntil: s.ownerUntil } : {}),
    }) as SessionView)
    .sort((a, b) => b.createdAt - a.createdAt)
}

/** Revoke the session(s) with this handle, and an approved device left with no session. Returns how many were removed. */
export async function revokeSessionByHandle(authDirPath: string, handle: string): Promise<number> {
  let removed = 0
  await updateAuth(authDirPath, s => {
    const all = allSessions(s)
    const keep = all.filter(([k, v]) => sessionHandle(k, v) !== handle)
    removed = all.length - keep.length
    if (!removed) return null
    // A revoked device is a removed device: its record (and so its id) goes too.
    const still = new Set(keep.map(([, v]) => v.deviceId).filter(Boolean))
    const gone = all.filter(([k, v]) => sessionHandle(k, v) === handle && v.deviceId && !still.has(v.deviceId)).map(([, v]) => v.deviceId!)
    const devices = Object.fromEntries(Object.entries(s.devices ?? {}).filter(([id]) => !gone.includes(id)))
    const kept = new Set(keep.map(([k]) => k))
    const personSessions = Object.fromEntries(Object.entries(s.personSessions ?? {}).filter(([k]) => kept.has(k)))
    const ended: AuthState = { ...s, sessions: Object.fromEntries(Object.entries(s.sessions).filter(([k]) => kept.has(k))), ...(s.personSessions ? { personSessions } : {}), devices }
    return s.deviceKeys ? { ...ended, deviceKeys: keysOfLiveSessions(ended) } : ended
  })
  return removed
}

/**
 * Set one capability for the session(s) with this handle. Returns how many there were (0 = no such
 * session). Stored either way, so changing a default keeps the owner's choices.
 */
export async function setCapabilityByHandle(authDirPath: string, handle: string, name: Capability, on: boolean, now = Date.now()): Promise<number> {
  let found = 0
  await updateAuth(authDirPath, s => {
    const sessions = Object.fromEntries(Object.entries(s.sessions).map(([k, v]) => {
      if (sessionHandle(k, v) !== handle || v.expiresAt <= now) return [k, v]
      found++
      return [k, { ...v, [name]: on }]
    }))
    return found ? { ...s, sessions } : null
  })
  return found
}

/** What the level routes say to a person's device: it has no level to change. */
export const PERSON_DEVICE_TEXT = (person: string) => `This device belongs to ${person}. Remove it from ${person} and approve it again to change what it can do.`

/**
 * The person whose device this handle is, when it is one (their name for the refusal), else undefined. The level routes ask
 * first: a person's device never changes level in place, and is never raised to Owner.
 */
export function personDeviceOfHandle(state: AuthState, handle: string, now = Date.now()): { personId: string; name: string } | undefined {
  for (const [k, v] of allSessions(state)) {
    if (!v.person || v.expiresAt <= now || sessionHandle(k, v) !== handle) continue
    return { personId: v.personId!, name: state.people?.[v.personId!]?.name ?? 'a person' }
  }
  return undefined
}

/** Set the access scope for the session(s) with this handle. Returns how many were updated. A person's device is never changed (0). */
export async function setScopeByHandle(authDirPath: string, handle: string, scope: SessionScope, now = Date.now()): Promise<number> {
  // Owner is never set here: the grant flow is its own step.
  if (!isGrantableScope(scope)) return 0
  let found = 0
  await updateAuth(authDirPath, s => {
    if (personDeviceOfHandle(s, handle, now)) return null
    const sessions = Object.fromEntries(Object.entries(s.sessions).map(([k, v]) => {
      if (sessionHandle(k, v) !== handle || v.expiresAt <= now) return [k, v]
      found++
      return [k, { ...v, scope, terminal: scope === 'full' || scope === 'owner' }]
    }))
    return found ? { ...s, sessions } : null
  })
  return found
}

export type OwnerGrantOutcome =
  | { kind: 'ok'; device: string; handle: string; until: number }
  | { kind: 'not-found' }
  | { kind: 'not-a-device' }
  | { kind: 'already-owner' }
  /** The device's cookie was not set on the HTTPS address (or we cannot tell): Owner is granted only there. */
  | { kind: 'not-https' }
  /** A person's device: it has no level to raise (the name is the person's, for the text). */
  | { kind: 'person-device'; person: string }

/**
 * Raise an approved device to Owner, for 30 days. Only the grant flow calls this, after a fresh proof
 * (route: POST /api/devices/grant-owner; command: seeyourai auth owner grant). The plain scope change
 * (setScopeByHandle) keeps refusing 'owner'. Also queues the notice (lib/access/owner-notice).
 */
export async function grantOwnerByHandle(authDirPath: string, handle: string, now = Date.now()): Promise<OwnerGrantOutcome> {
  let out: OwnerGrantOutcome = { kind: 'not-found' }
  await updateAuth(authDirPath, s => {
    const person = personDeviceOfHandle(s, handle, now)
    if (person) { out = { kind: 'person-device', person: person.name }; return null }
    const hit = Object.entries(s.sessions).find(([k, v]) => v.expiresAt > now && sessionHandle(k, v) === handle)
    if (!hit) return null
    const [key, v] = hit
    if (v.kind !== 'device') { out = { kind: 'not-a-device' }; return null }
    if (sessionScope(v, now) === 'owner') { out = { kind: 'already-owner' }; return null }
    if (v.secure !== true) { out = { kind: 'not-https' }; return null }
    const until = now + OWNER_SESSION_MS
    const name = deviceOf(s, v)?.name ?? v.name ?? v.device ?? 'A device'
    out = { kind: 'ok', device: name, handle, until }
    return {
      ...s,
      sessions: { ...s.sessions, [key]: { ...v, scope: 'owner', terminal: true, ownerUntil: until } },
      ownerNotices: [...(s.ownerNotices ?? []), { id: toB64Url(crypto.getRandomValues(new Uint8Array(9))), at: now, device: name, handle }],
    }
  })
  return out
}

/** The handles of every live Owner session (sign-ins and devices raised to Owner). */
export function ownerHandles(state: AuthState, now = Date.now()): string[] {
  return Object.entries(state.sessions).filter(([, v]) => v.expiresAt > now && sessionScope(v, now) === 'owner').map(([k, v]) => sessionHandle(k, v))
}

/**
 * Sign out every Owner device at once (the Access page's button, `auth owner revoke --all`), the
 * caller's own too. Only sessions go: no passkey, PIN or password is touched, so the console on this
 * computer, which asks for those, always still works. Returns the handles that were removed.
 */
export async function revokeOwnerSessions(authDirPath: string, now = Date.now()): Promise<string[]> {
  const gone: string[] = []
  await updateAuth(authDirPath, s => {
    const keep: [string, AuthState['sessions'][string]][] = []
    const dropped: [string, AuthState['sessions'][string]][] = []
    for (const e of Object.entries(s.sessions)) (e[1].expiresAt > now && sessionScope(e[1], now) === 'owner' ? dropped : keep).push(e)
    for (const [k, v] of dropped) gone.push(sessionHandle(k, v))
    const still = new Set(keep.map(([, v]) => v.deviceId).filter(Boolean))
    const goneDevices = dropped.map(([, v]) => v.deviceId).filter((d): d is string => !!d && !still.has(d))
    const devices = Object.fromEntries(Object.entries(s.devices ?? {}).filter(([id]) => !goneDevices.includes(id)))
    const ended: AuthState = { ...s, sessions: Object.fromEntries(keep), devices, ownerRevokes: (s.ownerRevokes ?? 0) + 1 }
    return s.deviceKeys ? { ...ended, deviceKeys: keysOfLiveSessions(ended) } : ended
  })
  return gone
}

/** The same for an approval not collected yet: no session, but it would become one. */
export async function revokeHandle(authDirPath: string, store: DeviceRequestStore, handle: string): Promise<number> {
  const waiting = (await store.list()).some(r => r.id === handle && (r.status === 'approved' || r.status === 'approved-member')) && (await store.decide(handle, 'denied')).kind === 'ok'
  return (await revokeSessionByHandle(authDirPath, handle)) + (waiting ? 1 : 0)
}

/** When each session was last seen by the daemon — in memory only (a write per request would race revokes). */
export function createSeenTracker() {
  const m = new Map<string, number>()
  return {
    async touch(token: string, now = Date.now()) {
      if (m.size > 5000) m.clear()
      m.set(await digest(token), now)
    },
    get: (key: string) => m.get(key),
  }
}
export type SeenTracker = ReturnType<typeof createSeenTracker>
