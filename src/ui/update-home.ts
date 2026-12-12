// Home's update line: what to say, and which button, about this computer's seeyourai and the
// other computers'. Pure, so the tests compile it. The facts come from GET /api/harness/update
// (commands/update-routes.ts: it asks for the latest release at most every 10 minutes; a lookup
// that fails is "no news", never an error here) and from the computers' versions (GET /api/peers).
// One computer never orders another to update: another's line links to ITS dashboard.

import { semverOrder } from '../lib/core/semver-order.ts'
import { dashboardUrl, type PeerAddr } from './work-links.ts'

/** The part of GET /api/harness/update this reads. */
export interface UpdateFacts {
  version: string | null
  binary?: boolean
  updating?: boolean
  available?: boolean
  downgrade?: boolean
  /** A release install: the latest release's version, and its tag. */
  latest?: string
  target?: string
  /** A checkout: the commits it is behind. */
  ahead?: number
  newSha?: string
  blocked?: string | null
  run?: UpdateRunFacts | null
}

export interface UpdateRunFacts { state: 'running' | 'done'; outcome?: string; reason?: string; newVersion?: string; interrupted?: boolean }

/** Where the page is in an update it started (or found going). */
export type UpdatePhase =
  | { kind: 'idle' }
  | { kind: 'confirming' }
  | { kind: 'starting' }
  | { kind: 'waiting'; down: boolean }
  | { kind: 'finished'; run: UpdateRunFacts }
  | { kind: 'error'; text: string }

export interface UpdateLine {
  text: string
  tone: 'info' | 'ok' | 'err' | 'warn'
  /** The button: `update` asks, `confirm` is the second tap. null = none. */
  button: { kind: 'update' | 'confirm'; label: string } | null
}

/** A release version computers can be compared by: not a dev build, not a beta, and one that is a version at all. */
export const comparable = (v: string | null | undefined): v is string =>
  !!v && /^\d+\.\d+\.\d+(\+[0-9A-Za-z.-]+)?$/.test(v)

/** The line for THIS computer; null = say nothing. */
export function selfUpdateLine(info: UpdateFacts | null, phase: UpdatePhase): UpdateLine | null {
  if (phase.kind === 'waiting') return { text: phase.down ? 'Updating… the dashboard is restarting; waiting for it to come back.' : 'Updating… this takes a minute.', tone: 'info', button: null }
  if (phase.kind === 'starting') return { text: 'Updating…', tone: 'info', button: null }
  if (phase.kind === 'finished') {
    const r = phase.run
    if (r.outcome === 'updated') return { text: `Updated to ${r.newVersion ?? 'the new version'}. Reloading…`, tone: 'ok', button: null }
    if (r.outcome === 'up-to-date') return { text: 'Already up to date', tone: 'ok', button: null }
    return { text: `Not updated${r.reason ? `: ${r.reason}` : ''}`, tone: 'err', button: null }
  }
  if (phase.kind === 'error') return { text: phase.text, tone: 'err', button: null }
  if (!info) return null
  if (info.updating) return { text: 'Updating…', tone: 'info', button: null }
  // Not news: up to date, a downgrade (the Computers page says so), or no answer (blocked).
  if (!info.available || info.downgrade) return null
  const what = info.binary
    ? `Update available: ${info.version ?? 'this version'} → ${info.latest ?? info.target ?? 'the latest'}`
    : `Update available: ${info.ahead ?? 'new'} commit${info.ahead === 1 ? '' : 's'}`
  if (info.blocked) return { text: `${what}. Cannot update from here: ${info.blocked}`, tone: 'warn', button: null }
  if (!(info.binary ? info.target : info.newSha)) return { text: what, tone: 'info', button: null }
  return phase.kind === 'confirming'
    ? { text: `${what}. The dashboard restarts; agents keep running.`, tone: 'info', button: { kind: 'confirm', label: 'Update now?' } }
    : { text: what, tone: 'info', button: { kind: 'update', label: 'Update' } }
}

/** The newest release any computer is known to run or to be able to get: this computer's latest release, and every peer's version. */
export function newestKnown(peers: readonly { version?: string }[] | undefined, selfLatest?: string | null): string | null {
  let best: string | null = null
  for (const v of [selfLatest, ...(peers ?? []).map(p => p.version)]) {
    if (comparable(v) && (best === null || semverOrder(v, best) > 0)) best = v
  }
  return best
}

/** Another computer's line: it runs an older release than the newest known. The link opens ITS dashboard; null = nothing to say. */
export function peerUpdateLine(
  peer: { name: string; version?: string; self?: boolean; reachable?: boolean }, newest: string | null, peers: readonly PeerAddr[] | undefined,
): { text: string; href?: string } | null {
  if (peer.self || peer.reachable === false || !newest || !comparable(peer.version)) return null
  if (semverOrder(peer.version, newest) >= 0) return null
  return { text: `Update available: ${peer.version.split('+')[0]} → ${newest}`, href: dashboardUrl(peer.name, '/', peers) }
}

/** "What's new" with the count once known: "What's new (3 versions)". */
export const whatsNewLabel = (n: number | null): string => (n === null ? "What's new" : `What's new (${n} version${n === 1 ? '' : 's'})`)

/** What a worker's update offer needs of a worker (GET /api/workers). */
export interface WorkerFacts { name: string; connected: boolean; info: { version: string } | null }

/**
 * An enrolled worker's line: it runs an older release than the newest known. `canUpdate` is the
 * button: only for the owner, and only while the worker is connected (the command goes out over its
 * own connection, so a worker that is not there cannot be told). Null = nothing to say.
 */
export function workerUpdateLine(worker: WorkerFacts, newest: string | null, isOwner: boolean): { text: string; canUpdate: boolean; from: string; to: string } | null {
  const v = worker.info?.version
  if (!newest || !comparable(v) || semverOrder(v, newest) >= 0) return null
  const from = v.split('+')[0]!
  return { text: `Update available: ${from} → ${newest}`, canUpdate: isOwner && worker.connected, from, to: newest }
}

/** The line shown where a worker's Update button would be when this session cannot use it. */
export const WORKER_UPDATE_NEEDS_OWNER = 'Updating a worker needs an owner sign-in.'

/**
 * Why a worker's Update button is not there; null = it is (or nothing explains it). The owner flag
 * is GET /api/workers' `isOwner` (the server's isOwnerSession): a session below Owner sees this line
 * in place of the button rather than a silent gap. A worker that is not connected cannot be told.
 */
export function workerUpdateHiddenReason(isOwner: boolean, connected = true): string | null {
  if (!isOwner) return WORKER_UPDATE_NEEDS_OWNER
  if (!connected) return 'not connected'
  return null
}

/** What a finished worker update command says. */
export function workerUpdateResult(cmd: { status: string; error?: string; result?: unknown }): { tone: 'ok' | 'err'; text: string } {
  if (cmd.status === 'failed') return { tone: 'err', text: cmd.error ?? 'Update failed' }
  if (cmd.status !== 'done') return { tone: 'err', text: 'Worker did not finish in time' }
  const r = (cmd.result ?? {}) as { oldVersion?: string; newVersion?: string; updated?: boolean; summary?: string }
  if (r.oldVersion && r.newVersion) return { tone: 'ok', text: r.updated === false ? `Already up to date (v${r.newVersion})` : `Updated v${r.oldVersion} → v${r.newVersion}` }
  return { tone: 'ok', text: r.summary ?? 'Updated' }
}

/**
 * The workers "Update all workers" updates: each one whose own Update button would show (the owner,
 * the worker connected and behind the newest known release), by name. Not the owner = none, so
 * the button is not shown at all.
 */
export function workersToUpdateAll(workers: readonly WorkerFacts[], newest: string | null, isOwner: boolean): string[] {
  if (!isOwner) return []
  return workers.filter(w => workerUpdateLine(w, newest, isOwner)?.canUpdate === true).map(w => w.name).sort((a, b) => a.localeCompare(b))
}
