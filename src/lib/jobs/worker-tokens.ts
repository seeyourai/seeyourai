// WORKERS: other computers of the owner's that run one-off jobs for this one (docs/WORKERS.md).
//
// Stored at <harness home>/auth/workers.json (0600), beside apps.json (lib/access/app-tokens.ts),
// in the same shape and by the same rules:
//
//   { "workers": [ { "name": "worker-box", "tokenHash": "<sha256 b64url>", "nodeId": "<tailnet node>",
//                    "createdAt": 1700000000000 } ],
//     "invites": [ { "name": "worker-box", "codeHash": "<sha256 b64url>", "expiresAt": 1700000600000, "tries": 0 } ] }
//
// An invite is the owner's approval (`seeyourai worker invite <name>`): a one-time code, ten
// minutes, one use, bound to a name. Joining spends it and mints the worker's token, printed to
// the worker once; only its digest is kept here. A worker call needs the token AND the machine it
// was enrolled from (its Tailscale node id), so a copied token is useless anywhere else.
// The file is re-read on every request: invite, join and revoke need no daemon restart.

import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { digest, randomToken, timingSafeEqual } from '../access/auth-store.ts'
import { writeFileAtomic } from '../core/atomic-write.ts'

export interface Worker {
  /** The machine's Tailscale name when it was invited; unique. Also the handle `revoke` takes. */
  name: string
  /** SHA-256 (base64url) of the bearer token. Never the token itself. */
  tokenHash: string
  /** The machine's stable Tailscale node id: calls from any other machine are refused. */
  nodeId: string
  createdAt: number
}

export interface WorkerInvite {
  name: string
  codeHash: string
  expiresAt: number
  /** Wrong codes tried against it; past MAX_TRIES it is dropped. */
  tries: number
}

export interface WorkerFile {
  workers: Worker[]
  invites: WorkerInvite[]
}

/** Prefix that makes a leaked token recognisable in a log or a paste. */
export const WORKER_TOKEN_PREFIX = 'syaw_'
export const INVITE_TTL_MS = 10 * 60 * 1000
const MAX_TRIES = 5
/** A worker's name is a Tailscale machine name: one DNS label. */
export const WORKER_NAME_RE = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/
/** Codes a person types: no 0/O, 1/I/L. Eight of these are 40 bits, for ten minutes and five tries. */
const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'
const HASH_RE = /^[A-Za-z0-9_-]{43}$/

export function workersPath(authDirPath: string): string {
  return join(authDirPath, 'workers.json')
}

/** Drop anything malformed rather than failing: a bad entry must never authorize, and must not lock out the rest. */
export function sanitizeWorkers(raw: unknown): WorkerFile {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const workers: Worker[] = []
  const seen = new Set<string>()
  for (const w of Array.isArray(r.workers) ? r.workers : []) {
    const x = w && typeof w === 'object' ? (w as Record<string, unknown>) : {}
    if (typeof x.name !== 'string' || !WORKER_NAME_RE.test(x.name) || seen.has(x.name)) continue
    if (typeof x.tokenHash !== 'string' || !HASH_RE.test(x.tokenHash)) continue
    if (typeof x.nodeId !== 'string' || !x.nodeId) continue
    seen.add(x.name)
    workers.push({ name: x.name, tokenHash: x.tokenHash, nodeId: x.nodeId, createdAt: typeof x.createdAt === 'number' ? x.createdAt : 0 })
  }
  const invites: WorkerInvite[] = []
  for (const i of Array.isArray(r.invites) ? r.invites : []) {
    const x = i && typeof i === 'object' ? (i as Record<string, unknown>) : {}
    if (typeof x.name !== 'string' || !WORKER_NAME_RE.test(x.name)) continue
    if (typeof x.codeHash !== 'string' || !HASH_RE.test(x.codeHash) || typeof x.expiresAt !== 'number') continue
    invites.push({ name: x.name, codeHash: x.codeHash, expiresAt: x.expiresAt, tries: typeof x.tries === 'number' ? x.tries : MAX_TRIES })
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

async function saveWorkers(authDirPath: string, file: WorkerFile): Promise<void> {
  await mkdir(authDirPath, { recursive: true, mode: 0o700 })
  await writeFileAtomic(workersPath(authDirPath), `${JSON.stringify(file, null, 2)}\n`, { mode: 0o600 })
}

// One change at a time per file, in this process: read, change, write.
const chains = new Map<string, Promise<unknown>>()
function change<T>(authDirPath: string, fn: (f: WorkerFile) => Promise<{ file: WorkerFile | null; out: T }>): Promise<T> {
  const key = workersPath(authDirPath)
  const run = (chains.get(key) ?? Promise.resolve()).then(async () => {
    const { file, out } = await fn(await loadWorkers(authDirPath))
    if (file) await saveWorkers(authDirPath, file)
    return out
  })
  chains.set(key, run.catch(() => {}))
  return run
}

/** `K7QM-2R9D`: what `worker invite` prints. */
export function newInviteCode(): string {
  const b = randomBytes(8)
  const c = [...b].map(x => CODE_ALPHABET[x % CODE_ALPHABET.length]).join('')
  return `${c.slice(0, 4)}-${c.slice(4)}`
}

/** A code as typed: case and the dash do not matter. */
export const normalizeCode = (code: string): string => code.trim().toUpperCase().replace(/[^0-9A-Z]/g, '')

/** Make a one-time code for the machine called `name`. A new invite for the same name replaces the old one. */
export async function createInvite(authDirPath: string, name: string, now = Date.now()): Promise<{ ok: true; code: string; expiresAt: number } | { ok: false; error: string }> {
  const n = name.trim().toLowerCase()
  if (!WORKER_NAME_RE.test(n)) return { ok: false, error: `'${name}' is not a machine name (as Tailscale shows it: letters, digits and '-')` }
  const code = newInviteCode()
  const codeHash = await digest(normalizeCode(code))
  type Out = { ok: true; code: string; expiresAt: number } | { ok: false; error: string }
  return change<Out>(authDirPath, async f => {
    if (f.workers.some(w => w.name === n)) return { file: null, out: { ok: false as const, error: `'${n}' is already a worker. To enroll it again, first: seeyourai worker revoke ${n}` } }
    const expiresAt = now + INVITE_TTL_MS
    const invites = f.invites.filter(i => i.name !== n && i.expiresAt > now)
    invites.push({ name: n, codeHash, expiresAt, tries: 0 })
    return { file: { ...f, invites }, out: { ok: true as const, code, expiresAt } }
  })
}

/**
 * Spend an invite: the code must be right, unexpired and unused, and the caller must be the
 * machine it names (`callerName`, from Tailscale, never from the request). Mints the token,
 * returned ONCE. A wrong code counts against every open invite; five and it is gone.
 */
export async function consumeInvite(
  authDirPath: string, code: string, caller: { name: string; nodeId: string }, now = Date.now(),
): Promise<{ ok: true; token: string; worker: Worker } | { ok: false; error: string }> {
  const norm = normalizeCode(code)
  const given = norm.length === 8 ? await digest(norm) : ''
  type Out = { ok: true; token: string; worker: Worker } | { ok: false; error: string }
  return change<Out>(authDirPath, async f => {
    const live = f.invites.filter(i => i.expiresAt > now && i.tries < MAX_TRIES)
    let hit: WorkerInvite | undefined
    for (const i of live) if (given && timingSafeEqual(given, i.codeHash) && !hit) hit = i
    if (!hit) {
      const invites = live.map(i => ({ ...i, tries: i.tries + 1 })).filter(i => i.tries < MAX_TRIES)
      return { file: { ...f, invites }, out: { ok: false as const, error: 'that code is wrong, used or expired: make a new one with seeyourai worker invite <name>' } }
    }
    // Spent whatever happens next: one use.
    const invites = live.filter(i => i !== hit)
    if (hit.name !== caller.name) {
      return { file: { ...f, invites }, out: { ok: false as const, error: `this code is for '${hit.name}', and the computer asking is '${caller.name}' to Tailscale` } }
    }
    if (f.workers.some(w => w.name === hit.name || w.nodeId === caller.nodeId)) {
      return { file: { ...f, invites }, out: { ok: false as const, error: `'${hit.name}' is already a worker here` } }
    }
    const token = `${WORKER_TOKEN_PREFIX}${randomToken(32)}`
    const worker: Worker = { name: hit.name, tokenHash: await digest(token), nodeId: caller.nodeId, createdAt: now }
    return { file: { workers: [...f.workers, worker], invites }, out: { ok: true as const, token, worker } }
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

/** The worker a presented token belongs to, or null. Every digest is compared, in constant time. */
export async function verifyWorkerToken(file: WorkerFile, token: string | null): Promise<Worker | null> {
  if (!token || !token.startsWith(WORKER_TOKEN_PREFIX) || token.length > 200) return null
  const d = await digest(token)
  let found: Worker | null = null
  for (const w of file.workers) if (timingSafeEqual(d, w.tokenHash) && !found) found = w
  return found
}
