// WORKERS ON ANOTHER PERSON'S ACCOUNT (docs/WORKERS.md#a-computer-on-another-persons-tailscale-account).
//
// A worker is normally one of the owner's own computers: Tailscale says so (same user, untagged), and that is the whole
// check. A computer signed in to ANOTHER person's Tailscale account on the same tailnet (a family member's laptop) can
// join too, but only with the owner's own approval of that one machine, on this computer:
//   1. it presents a valid join code or link as usual; the invite is NOT spent, a request is kept here instead;
//   2. the owner approves the request (Computers page, or `seeyourai worker approve <name>`), which records the machine;
//      the approval names the machine the owner was shown, and a second machine asking under that name is refused;
//   3. its join, asked again, now spends the invite; every later call it makes is accepted from that machine alone.
// Trust is per MACHINE (one worker identity), never per person: another computer of the same account is refused.
// `seeyourai worker revoke <name>` removes the approval with the worker; a new invite for the name (or withdrawing the open
// one) removes it too, so an approval never outlives the one enrolment it was given for.
//
// The identity is a record with a kind, so a later kind (a worker that joins by address with a pinned key, no Tailscale
// identity) can be added beside 'tailscale-node' without changing what is kept for the ones approved now.

import { readFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { writeFileAtomic } from '../core/atomic-write.ts'
import { withMachineLock } from '../system/machine-lock.ts'
import { INVITE_TTL_MS, WORKER_NAME_RE } from './worker-tokens.ts'

/** Which machine an approval names. Only 'tailscale-node' exists now: a Tailscale stable node id. */
export type WorkerIdentity = { kind: 'tailscale-node'; nodeId: string }

/** A join asked for by a computer on another person's account, waiting for the owner. */
export interface WorkerRequest {
  /** The worker name of the invite it presented. */
  name: string
  identity: WorkerIdentity
  /** The machine's name on the tailnet, and the Tailscale login it is signed in to: shown to the owner, decide nothing. */
  machine: string
  login: string
  requestedAt: number
}

/** The owner's yes for one machine on another person's account. */
export interface WorkerApproval {
  name: string
  identity: WorkerIdentity
  machine: string
  login: string
  approvedAt: number
}

export interface ApprovalFile {
  pending: WorkerRequest[]
  approved: WorkerApproval[]
}

/** A request is kept as long as an invite lives: past that, its code is no good anyway. */
export const REQUEST_TTL_MS = INVITE_TTL_MS

export const approvalsPath = (authDirPath: string): string => join(authDirPath, 'worker-approvals.json')

export const sameIdentity = (a: WorkerIdentity, b: WorkerIdentity): boolean => a.kind === b.kind && a.nodeId === b.nodeId

const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/[^\x20-\x7e]/g, '').trim().slice(0, max) : '')

function identityOf(raw: unknown): WorkerIdentity | null {
  const x = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  // An unknown kind is dropped, never read as another: it must not authorize anything.
  if (x.kind !== 'tailscale-node' || typeof x.nodeId !== 'string' || !x.nodeId || x.nodeId.length > 200) return null
  return { kind: 'tailscale-node', nodeId: x.nodeId }
}

/** Anything malformed is dropped: a bad entry must never authorize, and must not lock out the rest. */
export function sanitizeApprovals(raw: unknown): ApprovalFile {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const entry = (v: unknown) => {
    const x = v && typeof v === 'object' ? (v as Record<string, unknown>) : {}
    const identity = identityOf(x.identity)
    if (!identity || typeof x.name !== 'string' || !WORKER_NAME_RE.test(x.name)) return null
    return { x, base: { name: x.name, identity, machine: text(x.machine, 63), login: text(x.login, 120) } }
  }
  const pending: WorkerRequest[] = []
  for (const v of Array.isArray(r.pending) ? r.pending : []) {
    const e = entry(v)
    if (e && typeof e.x.requestedAt === 'number') pending.push({ ...e.base, requestedAt: e.x.requestedAt })
  }
  const approved: WorkerApproval[] = []
  for (const v of Array.isArray(r.approved) ? r.approved : []) {
    const e = entry(v)
    if (e && typeof e.x.approvedAt === 'number' && !approved.some(a => a.name === e.base.name || sameIdentity(a.identity, e.base.identity))) approved.push({ ...e.base, approvedAt: e.x.approvedAt })
  }
  return { pending, approved }
}

export async function loadApprovals(authDirPath: string): Promise<ApprovalFile> {
  const t = await readFile(approvalsPath(authDirPath), 'utf8').catch(() => null)
  if (t === null) return { pending: [], approved: [] }
  try { return sanitizeApprovals(JSON.parse(t)) } catch { return { pending: [], approved: [] } }
}

function change<T>(authDirPath: string, fn: (f: ApprovalFile) => { file: ApprovalFile | null; out: T }): Promise<T> {
  return withMachineLock(join(authDirPath, 'worker-approvals.lock'), async () => {
    const { file, out } = fn(await loadApprovals(authDirPath))
    if (file) {
      await mkdir(authDirPath, { recursive: true, mode: 0o700 })
      await writeFileAtomic(approvalsPath(authDirPath), `${JSON.stringify(file, null, 2)}\n`, { mode: 0o600 })
    }
    return out
  })
}

/** Requests still open at `now`. */
export const openRequests = (f: ApprovalFile, now: number): WorkerRequest[] => f.pending.filter(p => now - p.requestedAt < REQUEST_TTL_MS)

/** The approval for exactly this machine under exactly this worker name, if the owner gave one. */
export const approvalFor = (f: ApprovalFile, identity: WorkerIdentity, name?: string): WorkerApproval | undefined =>
  f.approved.find(a => sameIdentity(a.identity, identity) && (name === undefined || a.name === name))

export type RequestResult = { ok: true; isNew: boolean } | { ok: false; error: string }

/**
 * Keep (or refresh) the request of a machine that presented a valid invite. `isNew` is false when the same machine asked
 * for the same name already (so the owner is told once). One machine keeps one request: asking under another name drops
 * its older one. A name keeps ONE machine: while another machine's request for it is open, or another machine is approved
 * for it, a second machine is REFUSED, never put in its place, so the owner cannot approve a machine other than the one
 * they saw (the second one most likely has a leaked code).
 */
export function requestApproval(authDirPath: string, req: Omit<WorkerRequest, 'requestedAt'>, now: number): Promise<RequestResult> {
  return change<RequestResult>(authDirPath, f => {
    const live = openRequests(f, now)
    const other = live.find(p => p.name === req.name && !sameIdentity(p.identity, req.identity))
      ?? f.approved.find(a => a.name === req.name && !sameIdentity(a.identity, req.identity))
    if (other) return { file: null, out: { ok: false, error: `another computer already asked to join as '${req.name}': the owner must decline it (or revoke '${req.name}') and make a new invite first` } }
    const had = live.find(p => p.name === req.name && sameIdentity(p.identity, req.identity))
    const pending = [...live.filter(p => !sameIdentity(p.identity, req.identity)), { ...req, machine: text(req.machine, 63), login: text(req.login, 120), requestedAt: had?.requestedAt ?? now }]
    return { file: { ...f, pending }, out: { ok: true, isNew: !had } }
  })
}

type Decided = { ok: true; request: WorkerRequest } | { ok: false; error: string; status: 400 | 404 | 409 }

/** The open request for `name` from exactly the machine `nodeId` (what the owner saw), or why not. */
function seenRequest(live: WorkerRequest[], n: string, nodeId: string): Decided {
  if (!nodeId) return { ok: false, status: 400, error: 'say which computer: the request\'s node id is missing' }
  const req = live.find(p => p.name === n)
  if (!req) return { ok: false, status: 404, error: `no computer is waiting to join as '${n}' (it asks when it runs seeyourai worker join with the code; requests last ${REQUEST_TTL_MS / 60_000} minutes)` }
  if (!sameIdentity(req.identity, { kind: 'tailscale-node', nodeId })) return { ok: false, status: 409, error: `the computer waiting to join as '${n}' is not the one you were shown: nothing was changed. Look at the request again` }
  return { ok: true, request: req }
}

/**
 * The owner approves the open request for `name` from the machine `nodeId`, the one they were shown: its machine is
 * recorded, and its next join completes. Refused unless that machine's request is the open one, exactly.
 */
export function approveWorker(authDirPath: string, name: string, nodeId: string, now: number): Promise<{ ok: true; approval: WorkerApproval } | { ok: false; error: string; status: 400 | 404 | 409 }> {
  const n = name.trim().toLowerCase()
  type Out = { ok: true; approval: WorkerApproval } | { ok: false; error: string; status: 400 | 404 | 409 }
  return change<Out>(authDirPath, f => {
    const live = openRequests(f, now)
    const seen = seenRequest(live, n, nodeId)
    if (!seen.ok) return { file: null, out: seen }
    const req = seen.request
    const approval: WorkerApproval = { name: req.name, identity: req.identity, machine: req.machine, login: req.login, approvedAt: now }
    return {
      file: { pending: live.filter(p => p !== req), approved: [...f.approved.filter(a => a.name !== n && !sameIdentity(a.identity, req.identity)), approval] },
      out: { ok: true, approval },
    }
  })
}

/** The owner declines the open request for `name` from the machine `nodeId`, the one they were shown. */
export function declineRequest(authDirPath: string, name: string, nodeId: string, now: number): Promise<Decided> {
  const n = name.trim().toLowerCase()
  return change<Decided>(authDirPath, f => {
    const live = openRequests(f, now)
    const seen = seenRequest(live, n, nodeId)
    if (!seen.ok) return { file: null, out: seen }
    return { file: { ...f, pending: live.filter(p => p !== seen.request) }, out: seen }
  })
}

/**
 * Take back the approval and any open request for `name`: whether there was one. An approval is for ONE enrolment, so
 * this runs when the worker is revoked AND when a new invite for the name is made or the open one is withdrawn: a join
 * under a new invite always needs a fresh approval.
 */
export function revokeApproval(authDirPath: string, name: string): Promise<boolean> {
  const n = name.trim().toLowerCase()
  return change(authDirPath, f => {
    const pending = f.pending.filter(p => p.name !== n)
    const approved = f.approved.filter(a => a.name !== n)
    const there = pending.length !== f.pending.length || approved.length !== f.approved.length
    return { file: there ? { pending, approved } : null, out: there }
  })
}

/**
 * Is this worker a computer on ANOTHER person's Tailscale account? The durable mark is the owner's approval of it (kept
 * until the worker is revoked): a worker with an approval is "another account"; a worker with none is the owner's own.
 * Placement asks this for every worker; if the file cannot be read it names nobody, so the approvals file must stay readable.
 */
export const isOtherAccountWorker = (f: ApprovalFile, name: string, nodeId?: string): boolean =>
  f.approved.some(a => a.name === name || (nodeId !== undefined && a.identity.nodeId === nodeId))

/** The words the owner sees for a request or an approval. */
export const otherAccountWords = (r: { machine: string; login: string }): string =>
  `${r.machine || 'a computer'} (signed in to ${r.login || 'another Tailscale account'}, another person's Tailscale account)`
