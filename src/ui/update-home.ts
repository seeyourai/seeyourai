// Home's update line: what to say, and which button, about this computer's seeyourai and the
// other computers'. Pure, so the tests compile it. The facts come from GET /api/harness/update
// (commands/update-routes.ts: it asks for the latest release at most every 10 minutes; a lookup
// that fails is "no news", never an error here) and from the computers' versions (GET /api/peers).
// Another computer on an older release gets an Update button too (POST /api/peers/update,
// commands/peer-update-routes.ts): it asks THAT computer to update itself to the latest release,
// which it looks up and installs on its own. Its line keeps the link to its own dashboard as the
// fallback, and the only way when it is too old to be asked.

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
    ? { text: `${what}. The dashboard restarts; bots keep running.`, tone: 'info', button: { kind: 'confirm', label: 'Update now?' } }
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

/** Where the page is in asking another computer to update. */
export type PeerUpdatePhase =
  | { kind: 'idle' }
  | { kind: 'confirming' }
  | { kind: 'asking' }
  /** It said yes: running `from` when it did, at `since` (the page's clock). */
  | { kind: 'waiting'; from: string; since: number }
  /** It said no (or could not be asked): its reason, and whether it is too old to be asked at all. */
  | { kind: 'refused'; text: string; tooOld?: boolean }

/** How long the page waits for another computer's version to change before it says it did not. */
export const PEER_UPDATE_TIMEOUT_MS = 5 * 60_000

export interface PeerLine {
  text: string
  tone: UpdateLine['tone']
  button: UpdateLine['button']
  /** Its own dashboard: the fallback, there whenever an update is not under way. */
  href?: string
}

const shown = (v: string) => v.split('+')[0]

/**
 * Another computer's line: it runs an older release than the newest known, or an update this
 * page asked of it is under way or answered. null = nothing to say. `canUpdate`: this device may
 * ask (it has full access); without it the line is the link alone. `now` is the page's clock,
 * compared with the phase's `since`.
 */
export function peerUpdateLine(
  peer: { name: string; version?: string; self?: boolean; reachable?: boolean },
  newest: string | null,
  peers: readonly PeerAddr[] | undefined,
  s: { phase?: PeerUpdatePhase; now?: number; canUpdate?: boolean } = {},
): PeerLine | null {
  if (peer.self) return null
  const phase = s.phase ?? { kind: 'idle' }
  const href = dashboardUrl(peer.name, '/', peers)
  if (phase.kind === 'asking') return { text: 'Asking it to update…', tone: 'info', button: null }
  if (phase.kind === 'waiting') {
    // Its version changed in the normal peers poll: done.
    if (peer.version && peer.version !== phase.from && peer.reachable !== false) return { text: `Updated to ${shown(peer.version)}`, tone: 'ok', button: null }
    if ((s.now ?? 0) - phase.since > PEER_UPDATE_TIMEOUT_MS) return { text: `Still on ${shown(phase.from)}: open its dashboard`, tone: 'warn', button: null, href }
    return { text: peer.reachable === false ? 'Updating… its dashboard is restarting.' : 'Updating… this takes a minute.', tone: 'info', button: null }
  }
  if (phase.kind === 'refused') {
    return phase.tooOld
      ? { text: 'This computer is too old to be updated from here; open its dashboard.', tone: 'warn', button: null, href }
      : { text: `Not updated: ${phase.text}`, tone: 'err', button: null, href }
  }
  if (peer.reachable === false || !newest || !comparable(peer.version)) return null
  if (semverOrder(peer.version, newest) >= 0) return null
  const what = `Update available: ${shown(peer.version)} → ${newest}`
  if (!s.canUpdate) return { text: what, tone: 'info', button: null, href }
  return phase.kind === 'confirming'
    ? { text: `${what}. It updates itself to the latest release; its dashboard restarts, bots keep running.`, tone: 'info', button: { kind: 'confirm', label: 'Update now?' }, href }
    : { text: what, tone: 'info', button: { kind: 'update', label: 'Update' }, href }
}
