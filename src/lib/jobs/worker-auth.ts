// WHICH WORKER IS CALLING? For the gate (lib/access/gate.ts), on /api/worker/* only.
//
// All three, every call: the bearer token must be a worker's, the call must be signed by that
// worker's own key (lib/jobs/worker-trust.ts: fresh, never seen before), AND Tailscale must say
// the caller is the machine that worker enrolled from (same owner, untagged, holding the
// address, the same stable node id). A copied token is useless from anywhere else.

import { parseBearer } from '../access/app-tokens.ts'
import type { NodeIdentifier } from '../access/host-credential.ts'
import { loadWorkers, verifyWorkerToken, type Worker } from './worker-tokens.ts'
import { createNonceCache, verifyWorkerSignature } from './worker-trust.ts'

/** The worker routes: everything under it is for a worker token only, and a worker token opens nothing else. */
export const WORKER_API = '/api/worker/'
export const isWorkerPath = (pathname: string): boolean => pathname.startsWith(WORKER_API)
/** The one worker route without a token: it is how a worker gets one (the join token is the credential). */
export const isEnrollCall = (method: string, pathname: string): boolean => method === 'POST' && pathname === `${WORKER_API}enroll`

export type WorkerVerifier = (req: Request, peer: string | null | undefined) => Promise<Worker | null>

export function createWorkerVerifier(authDirPath: string, identify: NodeIdentifier, o: { now?: () => number; log?: (line: string) => void } = {}): WorkerVerifier {
  const now = o.now ?? Date.now
  const seen = createNonceCache(undefined, now())
  return async (req, peer) => {
    const token = parseBearer(req.headers.get('authorization'))
    if (!token) return null
    const worker = await verifyWorkerToken(await loadWorkers(authDirPath), token)
    if (!worker) return null
    const who = await identify(peer)
    if (!who || who.node.nodeId !== worker.nodeId || who.node.nodeId === who.me.nodeId) return null
    const url = new URL(req.url)
    const body = new Uint8Array(await req.clone().arrayBuffer())
    const sig = verifyWorkerSignature(worker.publicKey, { method: req.method, target: url.pathname + url.search, headers: req.headers, body }, now(), seen)
    if (sig !== 'ok') {
      o.log?.(`daemon: WORKER REFUSED '${worker.name}' -> ${req.method} ${url.pathname}: signature ${sig}`)
      return null
    }
    return worker
  }
}
