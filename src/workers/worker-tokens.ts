// WORKERS: other computers of the owner's that run one-off jobs for this one (docs/WORKERS.md).
//
// Stored at <harness home>/auth/workers.json (0600), beside apps.json (access/app-tokens.ts),
// in the same shape and by the same rules:
//
//   { "workers": [ { "name": "demo-linux", "tokenHash": "<sha256 b64url>", "nodeId": "<tailnet node>",
//                    "publicKey": "<Ed25519 SPKI b64url>", "createdAt": 1700000000000 } ],
//     "invites": [ { "name": "demo-linux", "codeHash": "<sha256 b64url>", "expiresAt": 1700003600000 } ] }
//
// An invite is the owner's approval (the Computers page's Add worker, or `seeyourai worker invite
// <name>`): a one-time token inside a join link (workers/worker-trust.ts), one hour, one use,
// for the name the owner typed, revocable until used. Joining spends it, records the worker's
// public key and the machine it joined from (its Tailscale node id), and mints the worker's
// bearer token, given to the worker once; only digests are kept here. A worker call needs the
// token, a signature by the worker's key, AND that machine, so a copied token is useless.
// The file is re-read on every request: invite, join and revoke need no daemon restart.

import { DEFAULT_IN_USE_CAP, limitsInUse } from './in-use.ts'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { RESERVED_WORKER_NAMES } from '../lib/core/local-worker.ts'
import { isJoinToken, newJoinToken, parseWorkerPublicKey } from './worker-trust.ts'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'
import { withMachineLock } from '../lib/core/machine-lock.ts'
import { digest, randomToken, timingSafeEqual } from '../lib/core/secrets.ts'

export interface Worker {
  /** The name the owner gave it when inviting; unique. Also the handle `revoke` takes. */
  name: string
  /** SHA-256 (base64url) of the bearer token. Never the token itself. */
  tokenHash: string
  /** The machine's stable Tailscale node id: calls from any other machine are refused. */
  nodeId: string
  /** The worker's Ed25519 public key (SPKI DER, base64url): every call must be signed by it. */
  publicKey: string
  createdAt: number
  /** How many jobs it runs at once, set by the owner; absent = Auto (DEFAULT_CAPACITY). */
  capacity?: WorkerCapacity
  /** The owner keeps it out of automatic routing: only a job that names it runs there. Absent = it takes jobs nobody placed. */
  autoRoute?: false
  /** The owner switched it off: no new job or clone starts there (switched-off.ts). `capacity` is kept for when it is on again. */
  off?: true
}

/** The most jobs one worker may run at once. */
export const MAX_WORKER_SLOTS = 10
/**
 * How many jobs a worker takes at once. `auto`: another job starts only while the worker's memory in use and load stay under
 * the shares (the same check as this computer's own jobs, workers/local-jobs.ts autoRoom) and its free disk is above the
 * floor; never more than `cap`. Not auto: exactly `cap`, whatever the machine is doing. A worker that cannot read its own
 * memory and load runs one job at a time in Auto.
 */
export interface WorkerCapacity { auto: boolean; cap: number; memoryPct: number; cpuPct: number; minFreeDiskGb: number; /** The most while a person is using the computer (in-use.ts), Auto or not; 0 = no such limit. */ inUseCap: number }
export const DEFAULT_CAPACITY: WorkerCapacity = { auto: true, cap: MAX_WORKER_SLOTS, memoryPct: 80, cpuPct: 80, minFreeDiskGb: 10, inUseCap: DEFAULT_IN_USE_CAP }
/** A slot count made safe: a whole number from 1 to MAX_WORKER_SLOTS (anything else is 1). */
export const clampSlots = (n: unknown): number => typeof n === 'number' && Number.isFinite(n) ? Math.min(MAX_WORKER_SLOTS, Math.max(1, Math.floor(n))) : 1
const clampNum = (n: unknown, lo: number, hi: number, dflt: number): number => typeof n === 'number' && Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt
/** A capacity read from a file or a request, with every field made safe; anything missing is the default. */
export function sanitizeCapacity(raw: unknown, base: WorkerCapacity = DEFAULT_CAPACITY): WorkerCapacity {
  const r = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
  return {
    auto: typeof r.auto === 'boolean' ? r.auto : base.auto,
    cap: r.cap === undefined ? base.cap : clampSlots(r.cap),
    memoryPct: Math.round(clampNum(r.memoryPct, 10, 95, base.memoryPct)),
    cpuPct: Math.round(clampNum(r.cpuPct, 10, 95, base.cpuPct)),
    minFreeDiskGb: Math.round(clampNum(r.minFreeDiskGb, 0, 10_000, base.minFreeDiskGb) * 10) / 10,
    inUseCap: Math.floor(clampNum(r.inUseCap, 0, MAX_WORKER_SLOTS, base.inUseCap)),
  }
}
/** How a worker takes jobs now (a worker with no setting is in Auto). */
export const workerCapacity = (w: Pick<Worker, 'capacity'> | undefined): WorkerCapacity => w?.capacity ? sanitizeCapacity(w.capacity) : DEFAULT_CAPACITY
/** The setting in plain words: "Auto, up to 10 at once (memory and CPU under 80%, 10 GB of disk kept free)" or "3 at once". */
export function capacityWords(c: WorkerCapacity): string {
  const used = limitsInUse(c) ? `, at most ${c.inUseCap} while someone is using it` : ''
  return (c.auto
    ? `Auto, up to ${c.cap} at once (memory under ${c.memoryPct}% and CPU under ${c.cpuPct}%, ${c.minFreeDiskGb} GB of disk kept free)`
    : `${c.cap} at once`) + used
}
/** The header a worker is told its setting in (GET /api/worker/next), and its reading of it. Wire form: "auto=1;cap=10;mem=80;cpu=80;disk=10;used=3". An older primary says no `used`: then there is no such limit. */
export const capacityHeader = (c: WorkerCapacity): string => `auto=${c.auto ? 1 : 0};cap=${c.cap};mem=${c.memoryPct};cpu=${c.cpuPct};disk=${c.minFreeDiskGb};used=${c.inUseCap}`
export function parseCapacityHeader(h: string | null): WorkerCapacity | null {
  if (!h || h.length > 200) return null
  const kv = Object.fromEntries(h.split(';').map(p => p.split('=') as [string, string]))
  if (kv.cap === undefined) return null
  return sanitizeCapacity({ auto: kv.auto === '1', cap: Number(kv.cap), memoryPct: Number(kv.mem), cpuPct: Number(kv.cpu), minFreeDiskGb: Number(kv.disk), inUseCap: kv.used === undefined ? 0 : Number(kv.used) })
}
/** The most jobs the worker may have open at once. */
export const workerSlots = (w: Pick<Worker, 'capacity'> | undefined): number => workerCapacity(w).cap

export interface WorkerInvite {
  name: string
  /** SHA-256 (base64url) of the join token. */
  codeHash: string
  expiresAt: number
  /** SHA-256 of the short code typed at the worker's own keyboard (normalised), when the invite has one. */
  shortHash?: string
  /** Wrong short codes tried since it was made; at SHORT_CODE_TRIES the whole invite is burned. */
  fails?: number
}

export interface WorkerFile {
  workers: Worker[]
  invites: WorkerInvite[]
}

/** Prefix that makes a leaked token recognisable in a log or a paste. */
export const WORKER_TOKEN_PREFIX = 'syaw_'
export const INVITE_TTL_MS = 60 * 60 * 1000
/** Wrong short codes allowed before the invite is withdrawn (the link would be useless to a guesser anyway). */
export const SHORT_CODE_TRIES = 5
/** No 0/O, 1/I/L or U: a code read off a screen and typed by hand. 30 symbols, 7 of them: about 2^34. */
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTVWXYZ23456789'
export const newShortCode = (): string => {
  // Rejection sampling: 240 = 8 * 30, so a byte below it maps to a symbol with no bias.
  let c = ''
  while (c.length < 7) for (const x of crypto.getRandomValues(new Uint8Array(16))) if (x < 240 && c.length < 7) c += CODE_ALPHABET[x % 30]
  return `${c.slice(0, 3)}-${c.slice(3)}`
}
/** What was typed, forgiven (case, a dash, spaces), or null when it cannot be a code. */
export function normalizeShortCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const c = raw.toUpperCase().replace(/[\s-]/g, '')
  return c.length === 7 && [...c].every(ch => CODE_ALPHABET.includes(ch)) ? c : null
}
/** A worker's name: one DNS label, as the owner types it. */
export const WORKER_NAME_RE = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/
const HASH_RE = /^[A-Za-z0-9_-]{43}$/

export function workersPath(authDirPath: string): string {
  return join(authDirPath, 'workers.json')
}

/**
 * Drop anything malformed rather than failing: a bad entry must never authorize, and must not
 * lock out the rest. A worker without a public key (enrolled before calls were signed) is
 * dropped too: it can no longer sign, so it has to join again.
 */
export function sanitizeWorkers(raw: unknown): WorkerFile {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const workers: Worker[] = []
  const seen = new Set<string>()
  for (const w of Array.isArray(r.workers) ? r.workers : []) {
    const x = w && typeof w === 'object' ? (w as Record<string, unknown>) : {}
    if (typeof x.name !== 'string' || !WORKER_NAME_RE.test(x.name) || seen.has(x.name)) continue
    if (typeof x.tokenHash !== 'string' || !HASH_RE.test(x.tokenHash)) continue
    if (typeof x.nodeId !== 'string' || !x.nodeId) continue
    const publicKey = parseWorkerPublicKey(x.publicKey)
    if (!publicKey) continue
    seen.add(x.name)
    workers.push({ name: x.name, tokenHash: x.tokenHash, nodeId: x.nodeId, publicKey, createdAt: typeof x.createdAt === 'number' ? x.createdAt : 0, ...(x.capacity && typeof x.capacity === 'object' ? { capacity: sanitizeCapacity(x.capacity) } : {}), ...(x.autoRoute === false ? { autoRoute: false as const } : {}), ...(x.off === true ? { off: true as const } : {}) })
  }
  const invites: WorkerInvite[] = []
  for (const i of Array.isArray(r.invites) ? r.invites : []) {
    const x = i && typeof i === 'object' ? (i as Record<string, unknown>) : {}
    if (typeof x.name !== 'string' || !WORKER_NAME_RE.test(x.name)) continue
    if (typeof x.codeHash !== 'string' || !HASH_RE.test(x.codeHash) || typeof x.expiresAt !== 'number') continue
    invites.push({
      name: x.name, codeHash: x.codeHash, expiresAt: x.expiresAt,
      ...(typeof x.shortHash === 'string' && HASH_RE.test(x.shortHash) ? { shortHash: x.shortHash } : {}),
      ...(typeof x.fails === 'number' && x.fails > 0 ? { fails: x.fails } : {}),
    })
  }
  return { workers, invites }
}

export async function loadWorkers(authDirPath: string): Promise<WorkerFile> {
  const text = await readFile(workersPath(authDirPath), 'utf8').catch(() => null)
  if (text === null) return { workers: [], invites: [] }
  try {
    return sanitizeWorkers(JSON.parse(text))
  } catch {
    return { workers: [], invites: [] }
  }
}

/** The line shown wherever workers are listed, when some were enrolled before join links and so cannot sign calls. */
export const LEGACY_WORKERS_NOTE = 'Some workers joined before join links and are no longer accepted: revoke each and add it again (seeyourai worker invite <name>).'

/** How many entries of workers.json load drops only for having no public key (enrolled before calls were signed). */
export async function countLegacyWorkers(authDirPath: string): Promise<number> {
  const text = await readFile(workersPath(authDirPath), 'utf8').catch(() => null)
  if (text === null) return 0
  try {
    const raw = JSON.parse(text) as { workers?: unknown }
    const kept = new Set(sanitizeWorkers(raw).workers.map(w => w.name))
    return (Array.isArray(raw.workers) ? raw.workers : []).filter(w => {
      const x = w && typeof w === 'object' ? (w as Record<string, unknown>) : {}
      return typeof x.name === 'string' && WORKER_NAME_RE.test(x.name) && !kept.has(x.name) && typeof x.tokenHash === 'string' && !parseWorkerPublicKey(x.publicKey)
    }).length
  } catch {
    return 0
  }
}

async function saveWorkers(authDirPath: string, file: WorkerFile): Promise<void> {
  await mkdir(authDirPath, { recursive: true, mode: 0o700 })
  await writeFileAtomic(workersPath(authDirPath), `${JSON.stringify(file, null, 2)}\n`, { mode: 0o600 })
}

function change<T>(authDirPath: string, fn: (f: WorkerFile) => Promise<{ file: WorkerFile | null; out: T }>): Promise<T> {
  return withMachineLock(join(authDirPath, 'workers.lock'), async () => {
    const { file, out } = await fn(await loadWorkers(authDirPath))
    if (file) await saveWorkers(authDirPath, file)
    return out
  })
}

/** A one-time join token for the worker the owner calls `name`. A new invite for the same name replaces the old one. */
export async function createInvite(authDirPath: string, name: string, now = Date.now(), gen: () => string = newShortCode): Promise<{ ok: true; token: string; code: string; expiresAt: number } | { ok: false; error: string }> {
  const n = name.trim().toLowerCase()
  if (!WORKER_NAME_RE.test(n)) return { ok: false, error: `'${name}' is not a worker name (letters, digits and '-', like demo-linux)` }
  if (RESERVED_WORKER_NAMES.includes(n)) return { ok: false, error: `'${n}' is the name of this computer's own job runner: pick another name` }
  const token = newJoinToken()
  const codeHash = await digest(token)
  type Out = { ok: true; token: string; code: string; expiresAt: number } | { ok: false; error: string }
  return change<Out>(authDirPath, async f => {
    if (f.workers.some(w => w.name === n)) return { file: null, out: { ok: false as const, error: `'${n}' is already a worker. To enroll it again, first revoke it (seeyourai worker revoke ${n})` } }
    const expiresAt = now + INVITE_TTL_MS
    const invites = f.invites.filter(i => i.name !== n && i.expiresAt > now)
    // A code is how the invite is found, so it must not match another open one: draw again until it differs.
    let code = gen()
    let shortHash = await digest(normalizeShortCode(code)!)
    for (let k = 0; invites.some(i => i.shortHash === shortHash); k++) {
      if (k >= 50) return { file: null, out: { ok: false as const, error: 'could not make a unique code: try again' } }
      code = gen(); shortHash = await digest(normalizeShortCode(code)!)
    }
    invites.push({ name: n, codeHash, expiresAt, shortHash })
    return { file: { ...f, invites }, out: { ok: true as const, token, code, expiresAt } }
  })
}

/** Withdraw an invite before it is used. False when there is no open invite of that name. */
export async function cancelInvite(authDirPath: string, name: string, now = Date.now()): Promise<boolean> {
  return change(authDirPath, async f => {
    if (!f.invites.some(i => i.name === name && i.expiresAt > now)) return { file: null, out: false }
    return { file: { ...f, invites: f.invites.filter(i => i.name !== name && i.expiresAt > now) }, out: true }
  })
}

/**
 * Who presents an invite. `hold`, asked only once the invite is found valid: true keeps the invite unspent and answers
 * `held` (a computer on another person's account that the owner has not approved yet, workers/worker-approvals.ts);
 * a string refuses the join with that reason, the invite also unspent (another machine already asked under that name).
 * A held or refused right code is not a wrong one: it does not count toward SHORT_CODE_TRIES.
 */
export interface JoinCaller { nodeId: string; publicKey: string; hold?: (inviteName: string) => Promise<boolean | string> }
export type ConsumeResult = { ok: true; token: string; worker: Worker } | { ok: false; error: string; held?: true; name?: string }

/**
 * Spend an invite: the token must be right, unexpired, unused and not withdrawn, and the caller
 * an owner's machine (`caller`, from Tailscale, never from the request) not already a worker
 * here. Records the worker's public key and mints its bearer token, returned ONCE.
 */
export async function consumeInvite(
  authDirPath: string, token: string, caller: JoinCaller, now = Date.now(),
): Promise<ConsumeResult> {
  const given = isJoinToken(token) ? await digest(token) : ''
  const publicKey = parseWorkerPublicKey(caller.publicKey)
  type Out = ConsumeResult
  if (!publicKey) return { ok: false, error: 'the worker sent no valid public key' }
  return change<Out>(authDirPath, async f => {
    const live = f.invites.filter(i => i.expiresAt > now)
    let hit: WorkerInvite | undefined
    for (const i of live) if (given && timingSafeEqual(given, i.codeHash) && !hit) hit = i
    if (!hit) {
      return { file: live.length === f.invites.length ? null : { ...f, invites: live }, out: { ok: false as const, error: 'that join link is wrong, used, expired or revoked: make a new one (Computers page, Add worker)' } }
    }
    const held = caller.hold ? await caller.hold(hit.name) : false
    if (held) return { file: null, out: heldOut(held, hit.name) }
    return spend(f, live, hit, caller.nodeId, publicKey, now)
  })
}

const heldOut = (held: true | string, name: string): ConsumeResult =>
  held === true ? { ok: false, held: true, name, error: 'waiting for the owner' } : { ok: false, name, error: held }

/** Spent whatever happens next: one use. Enrols the worker under the invite's name. */
async function spend(f: WorkerFile, live: WorkerInvite[], hit: WorkerInvite, nodeId: string, publicKey: string, now: number) {
  const invites = live.filter(i => i !== hit)
  if (f.workers.some(w => w.name === hit.name || w.nodeId === nodeId)) {
    return { file: { ...f, invites }, out: { ok: false as const, error: `'${hit.name}' or this computer is already a worker here` } }
  }
  const bearer = `${WORKER_TOKEN_PREFIX}${randomToken(32)}`
  const worker: Worker = { name: hit.name, tokenHash: await digest(bearer), nodeId, publicKey, createdAt: now }
  return { file: { workers: [...f.workers, worker], invites }, out: { ok: true as const, token: bearer, worker } }
}

/**
 * Spend an invite by its SHORT code (typed at the worker's keyboard). The same rules as the join
 * token, and a wrong code counts: SHORT_CODE_TRIES wrong ones withdraw every open invite that has
 * a code, so it cannot be guessed (make a new one). The code is never written to a log.
 */
export async function consumeInviteByCode(
  authDirPath: string, code: string, caller: JoinCaller, now = Date.now(),
): Promise<ConsumeResult> {
  const norm = normalizeShortCode(code)
  const publicKey = parseWorkerPublicKey(caller.publicKey)
  type Out = ConsumeResult
  if (!publicKey) return { ok: false, error: 'the worker sent no valid public key' }
  const given = norm ? await digest(norm) : ''
  return change<Out>(authDirPath, async f => {
    const live = f.invites.filter(i => i.expiresAt > now)
    let hit: WorkerInvite | undefined
    for (const i of live) if (given && i.shortHash && timingSafeEqual(given, i.shortHash) && !hit) hit = i
    const held = hit && caller.hold ? await caller.hold(hit.name) : false
    if (hit && held) return { file: null, out: heldOut(held, hit.name) }
    if (hit) return spend(f, live, hit, caller.nodeId, publicKey, now)
    const withCode = live.filter(i => i.shortHash)
    if (!withCode.length) return { file: live.length === f.invites.length ? null : { ...f, invites: live }, out: { ok: false as const, error: 'that code is wrong, used, expired or revoked: make a new one (Computers page, Add worker)' } }
    const bumped = live.map(i => i.shortHash ? { ...i, fails: (i.fails ?? 0) + 1 } : i)
    const burned = bumped.filter(i => !i.shortHash || (i.fails ?? 0) < SHORT_CODE_TRIES)
    const gone = burned.length < bumped.length
    return { file: { ...f, invites: burned }, out: { ok: false as const, error: gone ? 'too many wrong codes: that invite is withdrawn. Make a new one (Computers page, Add worker)' : 'that code is wrong, used, expired or revoked: check it and try again' } }
  })
}

export async function revokeWorker(authDirPath: string, name: string): Promise<boolean> {
  return change(authDirPath, async f => {
    const workers = f.workers.filter(w => w.name !== name)
    const invites = f.invites.filter(i => i.name !== name)
    if (workers.length === f.workers.length && invites.length === f.invites.length) return { file: null, out: false }
    return { file: { workers, invites }, out: true }
  })
}

/** Change how a worker takes jobs (only the fields given). Returns what is kept, or null when no such worker. */
export async function setWorkerCapacity(authDirPath: string, name: string, patch: Partial<WorkerCapacity>): Promise<WorkerCapacity | null> {
  return change(authDirPath, async f => {
    const w = f.workers.find(x => x.name === name)
    if (!w) return { file: null, out: null }
    const next = sanitizeCapacity({ ...workerCapacity(w), ...patch })
    return { file: { ...f, workers: f.workers.map(x => x === w ? { ...w, capacity: next } : x) }, out: next }
  })
}

/** May jobs nobody placed go to this worker? False when no such worker. It goes with the enrollment: a computer that joins again starts at yes. */
export async function setWorkerAutoRoute(authDirPath: string, name: string, on: boolean): Promise<boolean> {
  return change(authDirPath, async f => {
    const w = f.workers.find(x => x.name === name)
    if (!w) return { file: null, out: false }
    const { autoRoute: _was, ...rest } = w
    return { file: { ...f, workers: f.workers.map(x => x === w ? { ...rest, ...(on ? {} : { autoRoute: false as const }) } : x) }, out: true }
  })
}

/** Switch a worker off for jobs, or on again. It goes with the enrollment, as auto-route does. False when no such worker. */
export async function setWorkerTakesJobs(authDirPath: string, name: string, takes: boolean): Promise<boolean> {
  return change(authDirPath, async f => {
    const w = f.workers.find(x => x.name === name)
    if (!w) return { file: null, out: false }
    const { off: _was, ...rest } = w
    return { file: { ...f, workers: f.workers.map(x => x === w ? { ...rest, ...(takes ? {} : { off: true as const }) } : x) }, out: true }
  })
}

/** A fixed number of jobs at once (1 to MAX_WORKER_SLOTS), no Auto. */
export const setWorkerSlots = (authDirPath: string, name: string, slots: number): Promise<WorkerCapacity | null> =>
  setWorkerCapacity(authDirPath, name, { auto: false, cap: clampSlots(slots) })

/** The worker a presented token belongs to, or null. Every digest is compared, in constant time. */
export async function verifyWorkerToken(file: WorkerFile, token: string | null): Promise<Worker | null> {
  if (!token || !token.startsWith(WORKER_TOKEN_PREFIX) || token.length > 200) return null
  const d = await digest(token)
  let found: Worker | null = null
  for (const w of file.workers) if (timingSafeEqual(d, w.tokenHash) && !found) found = w
  return found
}
