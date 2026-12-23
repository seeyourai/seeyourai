// One computer's page (/machines/<name>): its address, and which listed computer, worker, jobs and clones
// a name on that address means. Pure, so the tests compile it. Every "on <computer>" in the dashboard links here.

import { LOCAL_WORKER } from '../lib/core/local-worker.ts'
import type { InstanceBrief, Peer, WorkerInstance } from './api.ts'
import { dashboardUrl, type PeerAddr } from './work-links.ts'
import { relative } from './format.ts'
import { durationWords } from './run-rows.ts'

/** The page of the computer a job or clone names (a worker's name, or `this-computer` for this one). */
export const computerHref = (name: string): string => `/machines/${encodeURIComponent(name)}`

/** A terminal on that computer: this one's is the Terminal page, a worker's has a page of its own. */
export const computerTerminalHref = (name: string): string => name === LOCAL_WORKER ? '/terminal' : `${computerHref(name)}/terminal`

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

/** What the page says about a computer's dashboard: a link to it (a peer that is not this one and has an address), nothing for this one, or "none" for a pure worker. */
export type DashboardOffer = { kind: 'link'; href: string } | { kind: 'none' } | { kind: 'self' } | { kind: 'unknown' }

export function dashboardOffer(ref: Pick<ComputerRef, 'peer' | 'worker' | 'self'>, peers: readonly PeerAddr[]): DashboardOffer {
  if (ref.self) return { kind: 'self' }
  if (!ref.peer) return ref.worker ? { kind: 'none' } : { kind: 'unknown' }
  const href = dashboardUrl(ref.peer.name, '/', peers)
  return href ? { kind: 'link', href } : { kind: 'unknown' }
}

/** What the status line says and how loudly: red only when nothing reaches the computer. */
export interface ComputerStatus {
  text: string
  tone: 'ok' | 'quiet' | 'alarm'
  /** Version and round trip, for their own quiet line; null when neither is known. */
  detail: string | null
}

/**
 * A computer's one status line, worked out once. A connected worker means jobs reach it, so it is never "Offline" then:
 * "Worker connected · dashboard last seen 3h ago". Red ('alarm') only when neither its dashboard nor a worker link answers.
 */
export function computerStatus(peer: { reachable: boolean; lastSeen?: string; version?: string | null; rttMs?: number | null }, worker?: { connected: boolean; info?: { version?: string | null } | null }, now = Date.now(), ownVersion?: string | null): ComputerStatus {
  const seen = peer.lastSeen && Number.isFinite(Date.parse(peer.lastSeen)) ? relative(peer.lastSeen, now) : null
  const ago = seen === null ? null : seen === 'now' ? 'just now' : seen
  const workerWord = worker ? (worker.connected ? 'worker connected' : 'worker not connected') : null
  let text: string
  let tone: ComputerStatus['tone']
  if (peer.reachable) {
    text = ['Online', workerWord].filter(Boolean).join(' · ')
    tone = 'quiet'
  } else if (worker?.connected) {
    text = `Worker connected · dashboard ${ago ? `last seen ${ago}` : 'not answering'}`
    tone = 'quiet'
  } else {
    text = ['Offline', ago ? `last seen ${ago}` : null, workerWord].filter(Boolean).join(' · ')
    tone = 'alarm'
  }
  // A version that differs from this computer's is said plainly, in the line itself (normal during an update, so no alarm).
  // Nothing extra when they match or when either is unknown.
  const theirs = (peer.version || worker?.info?.version || '').split('+')[0]
  const mine = (ownVersion || '').split('+')[0]
  const differs = !!theirs && !!mine && theirs !== mine
  if (differs) text += ` · runs v${theirs}, this computer v${mine}`
  const bits = [peer.version && !differs ? `v${peer.version.split('+')[0]}` : null, peer.reachable && typeof peer.rttMs === 'number' ? `${peer.rttMs} ms` : null].filter(Boolean)
  return { text, tone, detail: bits.length ? bits.join(' · ') : null }
}

/** A job that is running: what it is in words, and how long it has run ("GB-12 for gardenbot · for 4m"). */
export function runningJobWords(j: { id: string; card?: { id: string }; agent?: string; startedAt?: number; claimedAt?: number; createdAt: number }, now = Date.now()): string {
  const name = j.card && j.agent ? `${j.card.id} for ${j.agent}` : j.card ? j.card.id : j.agent ? `a job for ${j.agent}` : `a job (${j.id.replace(/^j-/, '').slice(0, 6)})`
  const from = j.startedAt ?? j.claimedAt
  return from === undefined ? name : `${name} · for ${durationWords(now - from)}`
}
