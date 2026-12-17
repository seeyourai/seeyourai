// Who is allowed in: credentials, sessions and enrollment, on disk in
// ~/.seeyourai/auth/ at 0600. The perimeter (lib/access/peer-access) says whether an
// address is inside the network; this is the identity half. Passkeys are primary,
// a password is the fallback, and a recovery code covers a lost phone.
//
// Nothing is encrypted at rest: anyone who can read the directory can already
// read the bot tokens. Nothing recoverable is stored: passwords are argon2id
// hashes and session tokens are SHA-256 digests.

import { lstat, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { defaultHarnessHome } from '../core/harness-home.ts'
import { dirname, join } from 'node:path'
import { withMachineLock } from '../system/machine-lock.ts'
import { initShortSignInIfFresh } from './short-signin.ts'
import { writeFileAtomic } from '../core/atomic-write.ts'
import { isSessionScope, sessionScope, type SessionScope } from './scope-policy.ts'

export type StoredCredential = {
  /** base64url credential id from the authenticator. */
  id: string
  /** base64url SPKI public key bytes, as the browser reported them. */
  publicKeySpki: string
  /** COSE algorithm identifier (-7 = ES256, -257 = RS256). */
  algorithm: number
  /** Operator-facing name, e.g. "My phone". */
  label: string
  createdAt: number
  lastUsedAt: number | null
  /** Authenticator signature counter; 0 when the authenticator does not use one. */
  signCount: number
  /** Made for `localhost` (the Mac's own browser, lib/access/local-link): it signs in there and nowhere else. */
  localOnly?: true
  /** A localhost passkey stops signing in at this time (lib/access/local-link): the terminal step is needed again. */
  expiresAt?: number
}

/**
 * One live session. `kind: 'device'` marks one minted by device approval
 * (lib/access/device-requests): it carries the request id as its public handle and
 * what was known about the device, so the Access page can list and revoke it.
 */
export type SessionRecord = {
  createdAt: number
  expiresAt: number
  label: string
  kind?: 'device'
  requestId?: string
  ip?: string
  hostname?: string | null
  device?: string
  /**
   * May this browser use the Terminal (lib/access/capabilities: unset = its default). Set only
   * from the devices page, by a signed-in session.
   */
  terminal?: boolean
  /** The name an approved device was given (kind 'device'). */
  name?: string
  /** How it signed in: passkey, password, PIN, recovery code or approved device. Says who it is; decides nothing. */
  method?: string
  /** The approved device this session belongs to (`devices` below; kind 'device'). Names it; lets nothing in. */
  deviceId?: string
  /** What this session is allowed to do (lib/access/scope-policy). Absent = 'full'. */
  scope?: SessionScope
  /**
   * An approved device raised to Owner is Owner until this time (30 days after the grant), then Full
   * until it signs in again. Absent on a sign-in session: its own 30-day life is the limit.
   */
  ownerUntil?: number
  /** Whether the browser got its cookie on the HTTPS address (Secure). Owner is granted only to a session that did. */
  secure?: boolean
  /**
   * When a fingerprint on a device key (lib/access/device-key) last proved this session is the owner's. Read through
   * lastProofAt() with the sign-in time; never set by anything else.
   */
  proofAt?: number
  /** Made at http://localhost (the Mac's own browser): its cookie goes to every localhost port, so it lives 12 hours and Owner actions want fresh proof. */
  local?: true
  /**
   * The digest of the window key (lib/access/window-key) made with a sign-in at the computer. The 12-hour window at the
   * computer needs the cookie AND this key, which only the dashboard's own origin (its page, its port) holds.
   * Absent on a session made before this, and on any not made at the computer: those never get the window.
   */
  windowDigest?: string
  /**
   * Set by sessionRecord() / allSessions() on a session read from `personSessions`, in memory only; never written to
   * `sessions` (a stored session that says so is refused). The person it belongs to is `personId`.
   */
  person?: true
  personId?: string
}

/**
 * A signing key held by one device's secure hardware, enrolled under a fresh proof (lib/access/device-key). Its
 * fingerprint-signed challenge counts as a fresh proof for the one session it was enrolled under. One per session.
 */
export type DeviceKeyRecord = {
  /** "dk_" and base32. */
  id: string
  /** The session's token digest it belongs to. */
  sessionKey: string
  /** The approved device it was made on, when the session is one. */
  deviceId?: string
  /** The dashboard address the key was made for. A signature for another one is refused. */
  origin: string
  /** base64 SPKI of the P-256 public key. */
  publicKeySpki: string
  /** The owner's name for it (control characters stripped, bounded). */
  label: string
  createdAt: number
  lastUsedAt: number | null
  /** The phone's key attestation chain (base64 DER certificates, leaf first), kept as it was sent. Not checked yet. */
  attestation?: string[]
}

/** A grant waiting to be told to the other Owner devices (lib/access/owner-notice). */
export type OwnerNotice = { id: string; at: number; device: string; /** The new Owner's session handle: it is not told. */ handle: string; /** Times it could not be told to anyone (lib/access/owner-notice). */ tries?: number; /** Words to send instead of the "is now Owner" line, for a notice that is not a grant. */ text?: string }

/**
 * An approved device (lib/access/devices.ts). Its `id` is issued here by the server, at random,
 * and is the device's identity in messages: it does not change when the device is renamed, and
 * it is not a credential (nothing accepts it to let anyone in). Removing the record removes the id.
 */
export type DeviceRecord = {
  id: string
  /** The name it was approved under; may change, the id does not. */
  name: string
  /** "Chrome on Android", from the fixed vocabulary of summarizeUserAgent. */
  device: string
  createdAt: number
  /** What the device's page last said it runs (lib/access/device-app-version). A label for the owner, never read for access. */
  appVersion?: string
  appKind?: 'android-app' | 'web'
  /** When it last said so. */
  seenAt?: number
  /** The person this device was approved for (lib/access/people). Absent: the owner's device, as before. */
  personId?: string
}

/** A person the owner lets in (lib/access/people.ts). */
export type PersonRecord = {
  /** "per_" and 26 base32 characters, 128 random bits, made by newPersonId(). Never from anything a device sends. */
  id: string
  /** Display name, cleaned like a device name (at most 40). */
  name: string
  role: 'owner' | 'member'
  /** How far the agent trusts this person's asks: 'talk' (conversation only; the agent checks with the owner before anything outward-facing) or 'full' (as the owner's own). Missing = 'talk'. Tells the AGENT only: it never widens what the person's device can open. */
  trust?: 'talk' | 'full'
  /** The agents this person may reach, on this computer. Bound to the agent's permanent id (BOT_ID), with the name beside it. */
  agents: { id: string; name: string }[]
  /** Reserved for a later slice (linking chat-app ids). Not read by anything yet. */
  links?: { kind: string; id: string }[]
  createdAt: number
  updatedAt: number
}

/** The sign-in of a device approved for a person. Kept apart from `sessions` on purpose: see docs/design/agent-scoped-access.md 2.3. */
export type PersonSessionRecord = {
  createdAt: number
  expiresAt: number
  label: string
  personId: string
  deviceId: string
  requestId: string
  method: 'approved device'
  ip?: string
  hostname?: string | null
  device?: string
  secure?: boolean
}

export type AuthState = {
  /** Passkeys, the primary method. */
  credentials: StoredCredential[]
  /** argon2id hash of the fallback password, or null when none is set. */
  passwordHash: string | null
  /** argon2id hash of the single recovery code, or null. */
  recoveryHash: string | null
  /** SHA-256 digests of live session tokens → metadata. */
  sessions: Record<string, SessionRecord>
  /** Approved devices, by their id. */
  devices: Record<string, DeviceRecord>
  /** Device keys (fingerprint proof), one per session. Absent: none. Changed only through updateAuth. */
  deviceKeys?: DeviceKeyRecord[]
  /** People the owner lets in, by id (lib/access/people). Absent: none. */
  people?: Record<string, PersonRecord>
  /**
   * Sessions of devices approved for a person, by token digest. NOT in `sessions`: an older daemon keeps unknown keys and
   * ignores them, so a rolled-back install signs these devices out instead of reading them as a level (design doc 2.3).
   */
  personSessions?: Record<string, PersonSessionRecord>
  /** One-time enrollment codes, hashed, with expiry. */
  enrollments: Record<string, { expiresAt: number }>
  /**
   * Whether a credential is required to reach the dashboard. Separate from whether
   * one is configured, so a newly registered passkey can be tested before the
   * lock is on.
   */
  enforce: boolean
  /** `auth require watch`: say who WOULD be refused, refuse nobody. Ignored once `enforce` is on. */
  watch: boolean
  /** argon2id hash of the PIN, or null. Set on this machine only (`seeyourai auth pin`). */
  pinHash: string | null
  /** Other seeyourai hosts of the same tailnet owner that may use the machine routes (lib/access/host-credential). */
  hosts: ListedHost[]
  /** When every sign-in was last ended: nothing begun before then may still become one. */
  logoutAllAt: number
  /**
   * How this computer is let in (lib/access/access-profile). 'locked': sign-in for every
   * browser, this machine's too; trusted-address settings in the environment ignored; Terminal
   * off until the owner turns it on. 'home' (or absent, as every install from before there were
   * profiles): what the sign-in settings say, as always.
   */
  profile?: AccessProfile
  /** The Terminal tab and its routes. Absent: on in 'home', off in 'locked'. */
  terminal?: boolean
  /**
   * Whether PIN or password sign-in is allowed from another device (outside direct loopback).
   * Absent or false = refused from other devices (pair via QR or use a passkey).
   */
  remoteSignIn?: { pin?: boolean; password?: boolean }
  /**
   * Require HTTPS (port 4301) for other devices: plain HTTP answers only this machine
   * (isDirectLocal) and host-to-host calls. ON by default for new installs, OFF for existing.
   */
  httpsOnly?: boolean
  /** Owner grants not yet told to the other Owner devices and the operator (lib/access/owner-notice). */
  ownerNotices?: OwnerNotice[]
  /** How many times every Owner device was signed out at once ("sign out all owners"): a queue run notes it when it starts and ends if it changes. */
  ownerRevokes?: number
  /** The one-time link for this Mac's own browser (lib/access/local-link): its token's digest, when it ends, the code to match. */
  localLinks?: Record<string, { expiresAt: number; code: string; /** When it was spent: it is then dead, and only remembered. */ usedAt?: number }>
  /** Set by loadAuth, never stored: the file is there and cannot be read, so nothing in it is known. */
  damaged?: true
}

export function remoteSignInMethods(s: Pick<AuthState, 'remoteSignIn'>): { pin: boolean; password: boolean } {
  return { pin: s.remoteSignIn?.pin === true, password: s.remoteSignIn?.password === true }
}

/** Whether plain HTTP is refused for other devices (default ON for new installs, OFF for existing). */
export function httpsOnlyOn(s: Pick<AuthState, 'httpsOnly'>): boolean {
  return s.httpsOnly === true
}

/** A host let in by `seeyourai auth hosts add`: its tailnet node id, which a rename does not change. */
export type ListedHost = {
  name: string
  nodeId: string
  addedAt: number
  /** It may also use the chats here; without this it has mail and the bot list. */
  chat?: boolean
}

export type SignInMode = 'off' | 'watch' | 'on'
/** A file we cannot read may have said "on", so it counts as on. Locked is always on. */
export const signInMode = (s: AuthState): SignInMode => (s.enforce || s.damaged || s.profile === 'locked' ? 'on' : s.watch ? 'watch' : 'off')

export type AccessProfile = 'locked' | 'home'
/** The profile in force: 'home' unless the file says 'locked'. */
export const accessProfile = (s: AuthState): AccessProfile => (s.profile === 'locked' ? 'locked' : 'home')
/** Whether the Terminal tab and its routes are on. */
export const terminalOn = (s: AuthState): boolean => s.terminal ?? accessProfile(s) === 'home'
/** The state with `profile` switched. Locking turns Terminal off (the owner may turn it on again). */
export const lockedTo = (s: AuthState, profile: AccessProfile): AuthState => {
  const { terminal, ...rest } = s
  return profile === 'locked' ? { ...rest, profile } : { ...rest, profile, ...(terminal === undefined ? {} : { terminal }) }
}
/** Sign-in must be required: the marker beside the directory is kept while this holds. */
const mustSignIn = (s: AuthState): boolean => s.enforce || s.profile === 'locked'

const EMPTY: AuthState = {
  credentials: [],
  passwordHash: null,
  recoveryHash: null,
  sessions: {},
  devices: {},
  enrollments: {},
  enforce: false,
  watch: false,
  pinHash: null,
  hosts: [],
  logoutAllAt: 0,
}

export function authDir(seeyouraiHome?: string): string {
  return join(seeyouraiHome ?? defaultHarnessHome(), 'auth')
}

function statePath(dir: string): string {
  return join(dir, 'auth.json')
}

/**
 * Exists while sign-in is required, beside the auth directory and not in it, so that
 * auth.json going MISSING (or its whole directory) is not mistaken for a host that
 * never set sign-in up. Kept in step by saveAuth and by markEnforced at daemon start.
 */
export const enforceMarkerPath = (dir: string): string => `${dir.replace(/\/+$/, '')}.enforced`

/**
 * The profile (Home or Locked) last in force, beside the auth directory like the marker above.
 * A reset moves auth.json away; this stays, so the computer keeps its profile instead of being
 * decided again as if it were new (lib/access/access-profile). Names nothing but the profile.
 */
export const profileMarkerPath = (dir: string): string => `${dir.replace(/\/+$/, '')}.profile`

/** The profile a reset left behind, or null when none was ever recorded. */
export async function readProfileMarker(dir: string): Promise<AccessProfile | null> {
  try {
    const v = (await readFile(profileMarkerPath(dir), 'utf8')).trim()
    return v === 'locked' || v === 'home' ? v : null
  } catch { return null }
}

/** Bring the profile record in line with a state known to be on disk (an install from before it existed). */
export async function syncProfileMarker(dir: string, state: AuthState): Promise<void> {
  if (!state.profile || state.damaged) return
  if ((await readProfileMarker(dir)) === state.profile) return
  await mkdir(dirname(profileMarkerPath(dir)), { recursive: true })
  await writeFileAtomic(profileMarkerPath(dir), state.profile + '\n', { mode: 0o600 })
}

/** Bring the marker in line with a state known to be on disk (also: an install from before there was one). */
export async function markEnforced(dir: string, on: boolean): Promise<void> {
  const p = enforceMarkerPath(dir)
  if (!on) return rm(p, { force: true })
  await mkdir(dirname(p), { recursive: true })
  await writeFile(p, 'Sign-in is required on this computer. Removed by: seeyourai auth require off\n', { mode: 0o600, flag: 'wx' }).catch(err => {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
  })
}

type Shape = Record<string, (v: unknown) => boolean>
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const text = (v: unknown) => typeof v === 'string'
const num = (v: unknown) => typeof v === 'number'
const opt = (is: (v: unknown) => boolean) => (v: unknown) => v === undefined || is(v)
const fits = (shape: Shape) => (v: unknown) => isObj(v) && Object.entries(shape).every(([k, is]) => is(v[k]))
const listOf = (shape: Shape) => (v: unknown) => Array.isArray(v) && v.every(fits(shape))
const mapOf = (shape: Shape) => (v: unknown) => isObj(v) && Object.values(v).every(fits(shape))
const hash = (v: unknown) => v === null || text(v)
const bool = (v: unknown) => typeof v === 'boolean'

/** Every entry, not only the outside: one `null` in a list must not take the daemon down. */
const looksLikeState = fits({
  credentials: opt(listOf({ id: text, publicKeySpki: text, algorithm: num, label: text })),
  sessions: opt(mapOf({ createdAt: num, expiresAt: num, label: text, terminal: opt(bool), scope: opt(isSessionScope) })),
  devices: opt(mapOf({ id: text, name: text, device: text, createdAt: num, personId: opt(text) })),
  people: opt(mapOf({
    id: text, name: text, role: v => v === 'owner' || v === 'member', createdAt: num, updatedAt: num,
    agents: listOf({ id: text, name: text }),
    links: opt(listOf({ kind: text, id: text })),
  })),
  deviceKeys: opt(listOf({ id: text, sessionKey: text, origin: text, publicKeySpki: text, label: text, createdAt: num })),
  personSessions: opt(mapOf({ createdAt: num, expiresAt: num, label: text, personId: text, deviceId: text, requestId: text, method: v => v === 'approved device' })),
  enrollments: opt(mapOf({ expiresAt: num })),
  hosts: opt(listOf({ name: text, nodeId: text, addedAt: num, chat: opt(bool) })),
  passwordHash: opt(hash), recoveryHash: opt(hash), pinHash: opt(hash),
  enforce: opt(bool), watch: opt(bool), logoutAllAt: opt(num), ownerRevokes: opt(num),
  profile: opt(v => v === 'locked' || v === 'home'), terminal: opt(bool),
  remoteSignIn: opt(fits({ pin: opt(bool), password: opt(bool) })),
  httpsOnly: opt(bool),
  localLinks: opt(mapOf({ expiresAt: num, code: text, usedAt: opt(num) })),
  ownerNotices: opt(listOf({ id: text, at: num, device: text, handle: text, tries: opt(num) })),
})

export async function loadAuth(dir: string): Promise<AuthState> {
  const damaged = (): AuthState => ({ ...structuredClone(EMPTY), damaged: true })
  let raw: string
  try {
    raw = await readFile(statePath(dir), 'utf8')
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code
    if (code !== 'ENOENT' && code !== 'ENOTDIR') return damaged()
    // No file. That means "never set up" only if sign-in was never required here: a
    // marker that is there, or that cannot be looked at, says it may have been.
    const marker = await lstat(enforceMarkerPath(dir)).then(() => 'there', er => (er as NodeJS.ErrnoException).code)
    return marker === 'ENOENT' || marker === 'ENOTDIR' ? structuredClone(EMPTY) : damaged()
  }
  try {
    const v: unknown = JSON.parse(raw)
    if (!looksLikeState(v)) return damaged()
    // Merge over EMPTY so a file from an older version, missing a newer field, loads
    // as "unconfigured" instead of throwing and locking the operator out.
    const { damaged: _, ...state } = { ...structuredClone(EMPTY), ...(v as Partial<AuthState>) }
    return state
  } catch {
    return damaged()
  }
}

/** Writes what it is given. Everything in src/ goes through updateAuth instead. */
export async function saveAuth(dir: string, state: AuthState): Promise<void> {
  // Writing over a file we could not read would drop whatever it asked for.
  if (state.damaged) throw new Error(`${statePath(dir)} is damaged: fix it, or move it away to start over`)
  // Nor one that the next read would call damaged: that locks everybody out.
  if (!looksLikeState(state)) throw new Error('not saved: that is not a sign-in state')
  await mkdir(dir, { recursive: true })
  // Before the file when locking, after it when unlocking: a crash in between leaves
  // the marker up, which only matters if the file then goes missing.
  if (mustSignIn(state)) await markEnforced(dir, true)
  // First state on this computer: start an empty short sign-in list (a missing one
  // means every sign-in is short).
  await initShortSignInIfFresh(dir)
  // The profile record follows the same order: Locked is written before the file, Home after it,
  // so a crash between the two can never leave a record looser than the file.
  const record = () => state.profile ? writeFileAtomic(profileMarkerPath(dir), state.profile + '\n', { mode: 0o600 }) : Promise.resolve()
  if (state.profile === 'locked') await record()
  await writeFileAtomic(statePath(dir), JSON.stringify(state, null, 2), { mode: 0o600 })
  if (state.profile !== 'locked') await record()
  if (!mustSignIn(state)) await markEnforced(dir, false)
}

/**
 * THE way to change auth.json: read it, change that, write it, with nobody else
 * writing in between (this process or another: the daemon and the CLI share the
 * file). `change` gets the file as it is now, never as it was when a request
 * began; null means write nothing. Do slow work (hashing) before, not inside.
 */
export function updateAuth(dir: string, change: (now: AuthState) => AuthState | null | Promise<AuthState | null>): Promise<AuthState> {
  return withMachineLock(join(dir, 'auth.json.lock'), async () => {
    const state = await loadAuth(dir)
    const next = await change(state)
    if (next) await saveAuth(dir, next)
    return next ?? state
  })
}

/** Is any login method configured? Until one is, the dashboard cannot be locked. */
export function isConfigured(s: AuthState): boolean {
  return s.credentials.some(c => !c.localOnly) || s.passwordHash !== null || s.pinHash !== null
}

/** Why sign-in cannot be required yet, as a code the dashboard can act on; null = it can. */
export function requireBlocker(s: AuthState): 'no-credential' | 'passkey-only' | null {
  if (!isConfigured(s)) return 'no-credential'
  if (s.credentials.some(c => !c.localOnly) && !s.recoveryHash && !s.passwordHash && !s.pinHash) return 'passkey-only'
  return null
}

// base64url everywhere, as WebAuthn uses it on the wire.

export function toB64Url(bytes: Uint8Array | ArrayBuffer): string {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function fromB64Url(s: string): Uint8Array {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4)
  return Uint8Array.from(atob(b64), c => c.charCodeAt(0))
}

export function randomToken(bytes = 32): string {
  return toB64Url(crypto.getRandomValues(new Uint8Array(bytes)))
}

/**
 * Session tokens and enrollment codes are stored as plain SHA-256 digests: they
 * are 256 bits of random data, so no slow KDF is needed. The human-chosen
 * password gets argon2id.
 */
export async function digest(token: string): Promise<string> {
  return toB64Url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)))
}

/** A new window key (random, 256 bits) and its digest. The key goes to the dashboard once; only the digest is stored. */
export async function newWindowKey(): Promise<{ key: string; digest: string }> {
  const key = randomToken()
  return { key, digest: await digest(key) }
}

/** Compare two strings without leaking their common prefix through timing. */
export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}


export async function hashPassword(plain: string): Promise<string> {
  return Bun.password.hash(plain, { algorithm: 'argon2id' })
}

export async function verifyPassword(plain: string, hash: string | null): Promise<boolean> {
  if (!hash) return false
  return Bun.password.verify(plain, hash).catch(() => false)
}


/** Digits only, six or more; the cap only keeps a paste out of the slow hash. */
export const PIN_RE = /^\d{6,12}$/

/** Why this PIN will not do, or null. */
export function pinProblem(pin: string): string | null {
  if (!PIN_RE.test(pin)) return 'a PIN is 6 to 12 digits'
  // 0 = all one digit; 1 and 9 = counting up or down, through 9-0 too.
  const steps = [...pin].slice(1).map((d, i) => (Number(d) - Number(pin[i]) + 10) % 10)
  if ([0, 1, 9].includes(steps[0]!) && steps.every(d => d === steps[0])) return 'too easy to guess (all one digit, or counting up or down)'
  for (let n = 2; n <= pin.length / 2; n++) if ([...pin].every((d, i) => i < n || d === pin[i - n])) return 'too easy to guess (the same few digits again)'
  return null
}

/** How long a browser that entered the PIN stays signed in. */
export const PIN_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000


export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000 // 30 days

/**
 * Mint a session, returning the raw token (stored only as a digest), or null when
 * `allowed` says the credential it is for is no longer good. `also` changes the
 * state in the same write.
 */
export async function createSession(
  dir: string,
  label: string,
  o: { now?: number; ttlMs?: number; meta?: Omit<SessionRecord, 'createdAt' | 'expiresAt' | 'label'>; allowed?: (s: AuthState) => boolean; also?: (s: AuthState) => AuthState; carryKeysFrom?: { sessionKey: string; origin: string } } = {},
): Promise<string | null> {
  const now = o.now ?? Date.now()
  const token = randomToken()
  const key = await digest(token)
  let ok = false
  await updateAuth(dir, s => {
    ok = o.allowed?.(s) ?? true
    if (!ok) return null
    const next = o.also?.(s) ?? s
    const fresh: SessionRecord = { ...o.meta, createdAt: now, expiresAt: now + (o.ttlMs ?? SESSION_TTL_MS), label }
    let sessions = { ...pruneSessions(next.sessions, now), [key]: fresh }
    let deviceKeys = next.deviceKeys
    const from = o.carryKeysFrom
    if (from && next.deviceKeys?.some(k => k.sessionKey === from.sessionKey && k.origin === from.origin)) {
      const old = Object.hasOwn(next.sessions, from.sessionKey) ? next.sessions[from.sessionKey] : undefined
      // Only an Owner sign-in on https, replacing a live Owner session on https that is not a person's: its fingerprint keys follow.
      if (old && old.expiresAt > now && old.secure === true && !old.person && old.personId === undefined && sessionScope(old, now) === 'owner' && fresh.secure === true && sessionScope(fresh, now) === 'owner') {
        deviceKeys = next.deviceKeys.map(k => (k.sessionKey === from.sessionKey && k.origin === from.origin ? { ...k, sessionKey: key } : k))
        const { [from.sessionKey]: _gone, ...rest } = sessions
        sessions = rest
      }
    }
    // A key lives and dies with its session: an expired session's keys go with it.
    if (deviceKeys) deviceKeys = deviceKeys.filter(k => Object.hasOwn(sessions, k.sessionKey))
    return { ...next, ...(deviceKeys ? { deviceKeys } : {}), ...(next.personSessions ? { personSessions: prunePersonSessions(next.personSessions, now) } : {}), sessions }
  })
  return ok ? token : null
}

function pruneSessions(sessions: AuthState['sessions'], now = Date.now()): AuthState['sessions'] {
  return Object.fromEntries(Object.entries(sessions).filter(([, v]) => v.expiresAt > now))
}

function prunePersonSessions(sessions: NonNullable<AuthState['personSessions']>, now = Date.now()): NonNullable<AuthState['personSessions']> {
  return Object.fromEntries(Object.entries(sessions).filter(([, v]) => v.expiresAt > now))
}

/**
 * A person's session as a SessionRecord, in memory only. It says `person: true` and `scope: 'member'` so that nothing
 * that reads a session as a level can ever take it for the owner's (a session with no scope is Owner).
 */
export function asSessionRecord(p: PersonSessionRecord): SessionRecord {
  const { personId, ...rest } = p
  return { ...rest, kind: 'device', scope: 'member', person: true, personId }
}

/** The session with this key (a token digest) from `sessions` or from `personSessions`, whichever holds it, expired or not. */
export function anySession(state: AuthState, key: string): SessionRecord | undefined {
  if (Object.hasOwn(state.sessions, key)) {
    const s = state.sessions[key]!
    // A stored session may never claim to be a person's: person sessions live in personSessions only.
    return s.person || s.personId !== undefined || s.scope === 'member' ? undefined : s
  }
  const ps = state.personSessions
  return ps && Object.hasOwn(ps, key) ? asSessionRecord(ps[key]!) : undefined
}

/** Every session, both kinds, by key (a token digest). Person sessions come as in anySession(). */
export function allSessions(state: AuthState): [string, SessionRecord][] {
  const own = Object.entries(state.sessions).filter(([k]) => anySession(state, k) !== undefined)
  const persons = Object.entries(state.personSessions ?? {}).filter(([k]) => !Object.hasOwn(state.sessions, k)).map(([k, v]): [string, SessionRecord] => [k, asSessionRecord(v)])
  return [...own, ...persons]
}

/** The live SessionRecord for this raw token, or null. A person's has `person: true` (see asSessionRecord). */
export async function sessionRecord(state: AuthState, token: string | null | undefined, now = Date.now()): Promise<SessionRecord | null> {
  if (!token) return null
  const s = anySession(state, await digest(token))
  return s && s.expiresAt > now ? s : null
}

/** Is this raw token a live session? */
export async function checkSession(state: AuthState, token: string | null, now = Date.now()): Promise<boolean> {
  return (await sessionRecord(state, token, now)) !== null
}

/** Writes nothing unless there is such a session: anyone may ask for this. */
export async function revokeSession(dir: string, token: string): Promise<void> {
  const key = await digest(token)
  const has = (s: AuthState) => Object.hasOwn(s.sessions, key) || Object.hasOwn(s.personSessions ?? {}, key)
  if (!has(await loadAuth(dir))) return
  await updateAuth(dir, s => {
    if (!has(s)) return null
    const { [key]: _, ...sessions } = s.sessions
    const { [key]: __, ...personSessions } = s.personSessions ?? {}
    const ended: AuthState = { ...s, sessions, ...(s.personSessions ? { personSessions } : {}) }
    return s.deviceKeys ? { ...ended, deviceKeys: keysOfLiveSessions(ended) } : ended
  })
}

/**
 * The sessions with the PIN-signed-in ones ended, except `keep` (a session digest): what a PIN change does, so a browser
 * that learned the old PIN does not stay in. Passkey, password and approved-device sessions are not the PIN's.
 */
export function withoutPinSessions(sessions: AuthState['sessions'], keep?: string): AuthState['sessions'] {
  return Object.fromEntries(Object.entries(sessions).filter(([k, v]) => k === keep || v.method !== 'PIN'))
}

/** The device keys whose session is still in the state: a key lives and dies with its session. */
export function keysOfLiveSessions(s: AuthState): DeviceKeyRecord[] | undefined {
  if (!s.deviceKeys) return undefined
  return s.deviceKeys.filter(k => Object.hasOwn(s.sessions, k.sessionKey))
}

/** Drop every session, and whatever was on its way to becoming one (and every approved device with them). Returns how many sessions there were. */
export async function revokeAllSessions(dir: string, now = Date.now(), keep?: string): Promise<number> {
  let n = 0
  await updateAuth(dir, s => {
    const kept = keep !== undefined ? s.sessions[keep] : undefined
    // Every person's device goes too (it is a sign-in like any other): the count includes them.
    n = Object.keys(s.sessions).length - (kept ? 1 : 0) + Object.keys(s.personSessions ?? {}).length
    // `keep` is one session's key (the caller's own): it stays signed in, with its approved-device record.
    const devices = kept?.deviceId && s.devices?.[kept.deviceId] ? { [kept.deviceId]: s.devices[kept.deviceId]! } : {}
    const ended: AuthState = { ...s, sessions: kept ? { [keep!]: kept } : {}, ...(s.personSessions ? { personSessions: {} } : {}), devices, enrollments: {}, logoutAllAt: now }
    return s.deviceKeys ? { ...ended, deviceKeys: keysOfLiveSessions(ended) } : ended
  })
  return n
}


export const ENROLL_TTL_MS = 10 * 60 * 1000 // 10 minutes

/**
 * A short-lived code, shown once in the operator's terminal, that authorises
 * registering a new passkey. Ten minutes, long enough to reach your phone and
 * short enough not to linger in scrollback.
 */
export async function createEnrollment(dir: string, now = Date.now()): Promise<string> {
  // Nine digits (~30 bits) are too few to resist online guessing alone. Safe only
  // because the code expires in minutes, is single-use, and is reachable only
  // inside the perimeter. The route rate-limits.
  const code = Array.from(crypto.getRandomValues(new Uint8Array(9)), b => String(b % 10)).join('')
  const key = await digest(code)
  await updateAuth(dir, s => ({ ...s, enrollments: { ...pruneEnrollments(s.enrollments, now), [key]: { expiresAt: now + ENROLL_TTL_MS } } }))
  return code
}

function pruneEnrollments(e: AuthState['enrollments'], now = Date.now()): AuthState['enrollments'] {
  return Object.fromEntries(Object.entries(e).filter(([, v]) => v.expiresAt > now))
}

/** Spend an enrollment code. Single-use: valid once, then gone. */
export async function consumeEnrollment(dir: string, code: string, now = Date.now()): Promise<boolean> {
  const key = await digest(code)
  const good = (s: AuthState) => Object.hasOwn(s.enrollments, key) && s.enrollments[key]!.expiresAt > now
  if (!good(await loadAuth(dir))) return false
  let ok = false
  await updateAuth(dir, s => {
    ok = good(s)
    if (!ok) return null
    const { [key]: _, ...enrollments } = s.enrollments
    return { ...s, enrollments }
  })
  return ok
}


/**
 * One recovery code, shown once at setup. A passkey lives on the device, so a
 * lost or wiped phone takes it along; without this the fix is a shell on the host.
 */
export async function setRecoveryCode(dir: string, notice?: { device: string; handle: string; now?: number }): Promise<string> {
  // Grouped for reading aloud; the dashes are cosmetic and stripped on entry.
  const raw = randomToken(15).replace(/[-_]/g, '').slice(0, 20).toUpperCase()
  const code = (raw.match(/.{1,5}/g) ?? []).join('-')
  const recoveryHash = await hashPassword(normalizeRecovery(code))
  // With a notice, the other Owner devices are told in the same write (lib/access/owner-notice), as for a new passkey.
  await updateAuth(dir, s => ({ ...s, recoveryHash, ...(notice ? { ownerNotices: [...(s.ownerNotices ?? []), { id: toB64Url(crypto.getRandomValues(new Uint8Array(9))), at: notice.now ?? Date.now(), device: notice.device, handle: notice.handle }] } : {}) }))
  return code
}

function normalizeRecovery(code: string): string {
  return code.replace(/[^A-Za-z0-9]/g, '').toUpperCase()
}

export async function verifyRecovery(state: AuthState, code: string): Promise<boolean> {
  return verifyPassword(normalizeRecovery(code), state.recoveryHash)
}
