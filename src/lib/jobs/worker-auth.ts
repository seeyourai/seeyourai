// WHICH WORKER IS CALLING? For the gate (lib/access/gate.ts), on /api/worker/* only.
//
// All three, every call: the bearer token must be a worker's, the call must be signed by that
// worker's own key (lib/jobs/worker-trust.ts: fresh, never seen before), AND Tailscale must say
// the caller is the machine that worker enrolled from (same owner, untagged, holding the
// address, the same stable node id). A copied token is useless from anywhere else. A machine on
// another person's account in the tailnet passes only with the owner's approval of that one
// machine (lib/jobs/worker-approvals.ts), when the identifier given was made to answer for one.

import { parseBearer } from '../access/app-tokens.ts'
import type { NodeIdentifier } from '../access/host-credential.ts'
import { loadWorkers, verifyWorkerToken, type Worker } from './worker-tokens.ts'
import { approvalFor, loadApprovals } from './worker-approvals.ts'
import { BUNDLE_MAX_BYTES } from './job-bundle.ts'
import { OUTPUT_LIMITS } from './job-outputs.ts'
import { createNonceCache, verifyWorkerSignature } from './worker-trust.ts'

/** The worker routes: everything under it is for a worker token only, and a worker token opens nothing else. */
export const WORKER_API = '/api/worker/'
export const isWorkerPath = (pathname: string): boolean => pathname.startsWith(WORKER_API)
/** The one worker route without a token: it is how a worker gets one (the join token is the credential). */
export const isEnrollCall = (method: string, pathname: string): boolean => method === 'POST' && pathname === `${WORKER_API}enroll`

/**
 * A worker, or why not: null when the token is no worker's (never was, or revoked); `unverified`
 * when the token is a worker's, from the machine it enrolled from, but this call could not be vouched
 * for (Tailscale could not say which machine is calling just then, or the signature is stale or bad).
 * A token from any other machine is null too: nothing there is worth retrying. Both are refused; only
 * null tells the worker it was revoked, so a passing refusal never stops it for good.
 */
/** The most a worker's call may carry, checked from its content-length BEFORE any of it is read: a bundle may be big, everything else is small. */
export const WORKER_BODY_MAX = 8 * 1024 * 1024
export const workerBodyLimit = (pathname: string): number => (/^\/api\/worker\/jobs\/[^/]+\/bundle$/.test(pathname) ? BUNDLE_MAX_BYTES + 1024 * 1024
  : /^\/api\/worker\/jobs\/[^/]+\/file$/.test(pathname) ? OUTPUT_LIMITS.fileBytes + 1024 * 1024 : WORKER_BODY_MAX)
/** A bundle (or file) call's body, read once for the signature and left here for the route (so it is held once, not twice). */
export const verifiedBodies = new WeakMap<Request, Uint8Array>()

export type WorkerVerifier = (req: Request, peer: string | null | undefined) => Promise<Worker | { refused: 'unverified' } | null>

export function createWorkerVerifier(authDirPath: string, identify: NodeIdentifier, o: { now?: () => number; log?: (line: string) => void } = {}): WorkerVerifier {
  const now = o.now ?? Date.now
  const seen = createNonceCache(undefined, now())
  return async (req, peer) => {
    const token = parseBearer(req.headers.get('authorization'))
    if (!token) return null
    const worker = await verifyWorkerToken(await loadWorkers(authDirPath), token)
    if (!worker) return null
    const who = await identify(peer)
    if (!who) return { refused: 'unverified' }
    // Tailscale named a machine, and it is not this worker's (another node, or the primary itself): not a worker's call at all.
    if (who.node.nodeId !== worker.nodeId || who.node.nodeId === who.me.nodeId) return null
    // A machine on another person's Tailscale account: only with the owner's approval of exactly this machine for exactly this worker.
    if (who.otherAccount && !approvalFor(await loadApprovals(authDirPath), { kind: 'tailscale-node', nodeId: who.node.nodeId }, worker.name)) return null
    const url = new URL(req.url)
    const len = req.headers.get('content-length')
    if (len !== null && Number(len) > workerBodyLimit(url.pathname)) {
      o.log?.(`daemon: WORKER REFUSED '${worker.name}' -> ${req.method} ${url.pathname}: body of ${len} bytes is over the limit`)
      return { refused: 'unverified' }
    }
    // A body of no declared length (chunked) cannot be checked before it is read: refused.
    if (len === null && req.body !== null && !['GET', 'HEAD'].includes(req.method)) {
      o.log?.(`daemon: WORKER REFUSED '${worker.name}' -> ${req.method} ${url.pathname}: body with no content-length`)
      return { refused: 'unverified' }
    }
    // The bundle and file routes take the bytes from here; every other route reads its own (small) body from a clone.
    const isBundle = /^\/api\/worker\/jobs\/[^/]+\/(bundle|file)$/.test(url.pathname)
    const body = isBundle ? new Uint8Array(await req.arrayBuffer()) : new Uint8Array(await req.clone().arrayBuffer())
    if (isBundle) verifiedBodies.set(req, body)
    const sig = verifyWorkerSignature(worker.publicKey, { method: req.method, target: url.pathname + url.search, headers: req.headers, body }, now(), seen)
    if (sig !== 'ok') {
      o.log?.(`daemon: WORKER REFUSED '${worker.name}' -> ${req.method} ${url.pathname}: signature ${sig}`)
      return { refused: 'unverified' }
    }
    return worker
  }
}
