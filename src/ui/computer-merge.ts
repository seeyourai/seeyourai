// One machine, one card. A computer that is also a worker (the owner enrolled it under a name of
// their own) is listed once, with its worker details as a section; the worker name shows as an
// alias when it differs. They are the same machine only by a stable id (the Tailscale node id),
// never by display name: two different computers may share a name.

import type { Peer, WorkerInstance } from './api.ts'

export interface MergedComputers {
  /** Each computer with the worker enrolled from it, if any. */
  computers: { peer: Peer; worker?: WorkerInstance }[]
  /** Workers that are no listed computer (offline, or an older computer that gives no id). */
  loose: WorkerInstance[]
}

export function mergeWorkers(peers: readonly Peer[], workers: readonly WorkerInstance[]): MergedComputers {
  const taken = new Set<WorkerInstance>()
  const computers = peers.map(peer => {
    const worker = peer.nodeId ? workers.find(w => w.nodeId === peer.nodeId && !taken.has(w)) : undefined
    if (worker) taken.add(worker)
    return worker ? { peer, worker } : { peer }
  })
  return { computers, loose: workers.filter(w => !taken.has(w)) }
}

/** The worker's name when it is not the computer's own. */
export const workerAlias = (peer: Peer, worker: WorkerInstance): string | null =>
  worker.name.toLowerCase() === peer.name.toLowerCase() ? null : worker.name

/** The name Add worker starts with: the one computer offered, when exactly one is. */
export const defaultWorkerName = (suggestions: readonly string[]): string => (suggestions.length === 1 ? suggestions[0]! : '')
