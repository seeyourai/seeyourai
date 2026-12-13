// One computer's page (/machines/<name>): its address, and which listed computer, worker, jobs and clones
// a name on that address means. Pure, so the tests compile it. Every "on <computer>" in the dashboard links here.

import { LOCAL_WORKER } from '../lib/jobs/run-record.ts'
import type { InstanceBrief, Peer, WorkerInstance } from './api.ts'

/** The page of the computer a job or clone names (a worker's name, or `this-computer` for this one). */
export const computerHref = (name: string): string => `/machines/${encodeURIComponent(name)}`

/** The computer a clone runs on: its worker, or this one. */
export const cloneComputer = (c: Pick<InstanceBrief, 'on'>): string => c.on || LOCAL_WORKER

export interface ComputerRef {
  peer?: Peer
  worker?: WorkerInstance
  /** This computer (the one answering), whichever name it was asked by. */
  self: boolean
  /** Every name a job or clone may carry for it (worker name, computer name, `this-computer`), lower-cased. */
  names: string[]
}

const same = (a: string | undefined, b: string): boolean => (a ?? '').toLowerCase() === b.toLowerCase()

/** Which computer a name on the address is: by its own name, its worker's name, or `this-computer`. Null when none is known. */
export function resolveComputer(name: string, peers: readonly Peer[], workers: readonly WorkerInstance[]): ComputerRef | null {
  const local = same(LOCAL_WORKER, name)
  let peer = local ? peers.find(p => p.self) : peers.find(p => same(p.name, name))
  let worker = workers.find(w => same(w.name, name))
  if (!peer && worker?.nodeId) peer = peers.find(p => p.nodeId === worker!.nodeId)
  if (peer && !worker && peer.nodeId) worker = workers.find(w => w.nodeId === peer!.nodeId)
  if (!peer && !worker) return null
  const self = !!peer?.self
  const names = [name, peer?.name, worker?.name, self ? LOCAL_WORKER : undefined].filter((n): n is string => !!n).map(n => n.toLowerCase())
  return { ...(peer ? { peer } : {}), ...(worker ? { worker } : {}), self, names: [...new Set(names)] }
}

/** The clones running on this computer, oldest first as listed. */
export const clonesOn = (ref: Pick<ComputerRef, 'names'>, clones: readonly InstanceBrief[]): InstanceBrief[] =>
  clones.filter(c => c.state === 'running' && ref.names.includes(cloneComputer(c).toLowerCase()))
