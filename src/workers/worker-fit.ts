// Can a worker run a job at all? Placement never sends work to one that cannot: a worker paused by a failed self-check
// (it takes no jobs until `worker start`), or one on an older release than this computer (it is being updated, and a job
// there would run on code this computer no longer expects). Pure; the answer is the short words placement shows
// ("is paused (self-check failed)"), or null when the worker is fine. Not connected is placement's own check.

import { compareVersions } from '../lib/core/release-version.ts'

export interface WorkerFitInfo {
  version: string
  selfCheck?: { status: 'running' | 'passed' | 'failed'; version: string }
}

/** True when a worker runs an older release than this computer (not known = not behind). */
export function workerBehind(info: WorkerFitInfo | null | undefined, localVersion?: string | null): boolean {
  if (!info || !localVersion || !/^\d/.test(localVersion) || !/^\d/.test(info.version)) return false
  try { return compareVersions(info.version, localVersion) < 0 } catch { return false /* not comparable: not known to be behind */ }
}

/** Why a worker cannot take jobs, in words that follow its name; null when it can. */
export function workerUnfit(info: WorkerFitInfo | null | undefined, localVersion?: string | null): string | null {
  if (!info) return null
  // A failed check of the release it runs pauses it. A failure recorded for another release is out of date.
  if (info.selfCheck?.status === 'failed' && info.selfCheck.version === info.version) return 'is paused (self-check failed)'
  if (workerBehind(info, localVersion)) return `is behind this computer's version (v${info.version}, v${localVersion}), so it is being updated`
  return null
}
