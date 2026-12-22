// Can a worker run a job at all? Placement never sends work to one that cannot: a worker paused by a failed self-check
// (it takes no jobs until `worker start`), or one behind this computer AND older than OLDEST_WORKER_VERSION. Any other
// worker behind stays fit until its turn to be updated comes (worker-updating.ts). Pure; the answer is the short words
// placement shows ("is paused (self-check failed)"), or null when the worker is fine. Not connected is placement's own check.

import { compareVersions } from '../lib/core/release-version.ts'

/**
 * The oldest release a worker may run and still take jobs from a newer primary. A worker behind the primary and older than
 * this is unfit, and all such workers are updated at once, not in turns. RAISE IT in a release when an older worker would
 * not understand what this computer sends (a new `x-worker-features` word whose job claimNext ends on a worker without it,
 * a new package format), or should not be picked for jobs before it has updated (a security fix on the worker's side). It is
 * no hard gate: with auto-update off, or an update that was given up, a job that names such a worker still runs there.
 * 2026.12.161 has the last fixes to how a job's secrets are masked, and the browser look a job may ask for.
 */
export const OLDEST_WORKER_VERSION = '2026.12.161'

export interface WorkerFitInfo {
  version: string
  selfCheck?: { status: 'running' | 'passed' | 'failed'; version: string }
}

/** True when a worker runs an older release than this computer (not known = not behind). */
export function workerBehind(info: WorkerFitInfo | null | undefined, localVersion?: string | null): boolean {
  if (!info || !localVersion || !/^\d/.test(localVersion) || !/^\d/.test(info.version)) return false
  try { return compareVersions(info.version, localVersion) < 0 } catch { return false /* not comparable: not known to be behind */ }
}

/** True when a worker is behind this computer and too old to be given its jobs. */
export function workerTooOld(info: WorkerFitInfo | null | undefined, localVersion?: string | null): boolean {
  return workerBehind(info, localVersion) && workerBehind(info, OLDEST_WORKER_VERSION)
}

/** Why a worker cannot take jobs, in words that follow its name; null when it can. */
export function workerUnfit(info: WorkerFitInfo | null | undefined, localVersion?: string | null): string | null {
  if (!info) return null
  // A failed check of the release it runs pauses it. A failure recorded for another release is out of date.
  if (info.selfCheck?.status === 'failed' && info.selfCheck.version === info.version) return 'is paused (self-check failed)'
  if (workerTooOld(info, localVersion)) return `is behind this computer's version (v${info.version}, v${localVersion}), so it is being updated`
  return null
}
