// One machine, one card. A computer that is also a worker (the owner enrolled it under a name of
// their own) is listed once, with its worker details as a section; the worker name shows as an
// alias when it differs. They are the same machine only by a stable id (the Tailscale node id),
// never by display name: two different computers may share a name.

import type { Peer, WorkerInstance } from './api.ts'
import { type GivenNames, type MachinePeer, type MachineWorker, machines, mergeWorkers as join } from '../computers/view.ts'

export interface MergedComputers {
  /** Each computer with the worker enrolled from it, if any. */
  computers: { peer: Peer; worker?: WorkerInstance }[]
  /** Workers that are no listed computer (offline, or an older computer that gives no id). */
  loose: WorkerInstance[]
}

export const mergeWorkers = (peers: readonly Peer[], workers: readonly WorkerInstance[]): MergedComputers => join(peers, workers)

/**
 * What computerLabel and hostLabel look names up in (lib/core/local-worker.ts): every name a computer goes by, lower-cased, to the
 * one shown. A job names a worker by its worker name and an agent's `@host` is the computer's own, so where two unrelated computers
 * share one, each lookup has its own.
 */
export function shownNames(peers: readonly MachinePeer[], workers: readonly MachineWorker[], given: GivenNames = {}): { byWorker: Record<string, string>; byHost: Record<string, string> } {
  const all = machines(peers, workers, given)
  const hosts: [string, string][] = all.flatMap(m => (m.peer ? [[m.peer.name.toLowerCase(), m.shown] as [string, string]] : []))
  const named: [string, string][] = all.flatMap(m => (m.worker ? [[m.worker.name.toLowerCase(), m.shown] as [string, string]] : []))
  return {
    byWorker: Object.fromEntries([...hosts, ...named]),
    byHost: Object.fromEntries([...named, ...hosts]),
  }
}

/** The worker's name when it is not the computer's own. */
export const workerAlias = (peer: Peer, worker: WorkerInstance): string | null =>
  worker.name.toLowerCase() === peer.name.toLowerCase() ? null : worker.name

/** The name Add worker starts with: the one computer offered, when exactly one is. */
export const defaultWorkerName = (suggestions: readonly string[]): string => (suggestions.length === 1 ? suggestions[0]! : '')
