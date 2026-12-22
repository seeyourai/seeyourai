// After a release the workers are updated one at a time (worker-auto-update.ts decides whose turn it is), so the others keep
// taking jobs. Is this worker's update the one coming? Then a new job waits for it (placement.ts) and the worker is given none
// until it has updated (job-files.ts claimNext): else its next job would keep it on the older release. A worker too old to be
// given jobs (worker-fit.ts) is waited for the same way, without a turn. A worker that will not be updated (auto-update off,
// held, given up for this release) is not waited for.

import { authDir } from '../access/index.ts'
import { homeOf } from '../commands/route-kit.ts'
import { assets } from '../lib/core/assets.ts'
import { loadGlobalConfig } from '../lib/core/global-config.ts'
import { PLACEHOLDER_VERSION, repoVersion } from '../lib/core/release-version.ts'
import type { JobRouteOpts } from './job-route-kit.ts'
import { queueWaitMs, spanWords, waitingMovable, type Job } from './job-store.ts'
import type { WorkerUpdate } from './placement.ts'
import { readAutoUpdateState, workerAutoUpdateOn, type AutoUpdateRecord } from './worker-auto-update.ts'
import { RELEASE_VERSION_RE } from './worker-commands.ts'
import { workerBehind, workerTooOld, workerUnfit, type WorkerFitInfo } from './worker-fit.ts'
import { BRIEFLY_AWAY_MS } from './worker-list.ts'
import { loadWorkers } from './worker-tokens.ts'

type Opts = Pick<JobRouteOpts, 'seeyouraiHome' | 'workerCommands' | 'localVersion' | 'now'>

/** From source the version is asked of git, too slow for every worker of every job. A running program keeps its version, so once per folder is enough. */
const sourceVersions = new Map<string, string>()
function sourceVersion(root: string): string | null {
  const known = sourceVersions.get(root)
  if (known) return known
  const version = repoVersion(root).version
  // What it says when git could not be read is not kept: the next one asks again.
  if (version && version !== PLACEHOLDER_VERSION) sourceVersions.set(root, version)
  return version
}

/** This computer's own release; null = not known. */
export function localVersionOf(o: Pick<JobRouteOpts, 'localVersion'>): string | null {
  try { return o.localVersion ? o.localVersion() : assets().build()?.version ?? sourceVersion(assets().root()) } catch { return null }
}

const autoUpdateOn = (o: Opts): boolean => { try { return workerAutoUpdateOn(loadGlobalConfig(homeOf(o))) } catch { return true } }

/** Does the auto-update still mean to bring the worker to `to`? No record for that release yet = it has not looked since this computer updated (it does each minute). */
function stillComing(r: AutoUpdateRecord | undefined, to: string, now: number): boolean {
  if (!r || r.target !== to) return true
  if (r.status === 'failed') return r.nextAt !== undefined
  // Updated: it says its new version once it is back, within moments.
  if (r.status === 'done') return now - r.at < BRIEFLY_AWAY_MS
  return r.status !== 'held'
}

/** The update this worker is about to get, or null: it is up to date, it is not its turn, it has another fault, was not heard from lately, or will not be updated. */
export async function workerUpdateOf(o: Opts, w: { name: string; tokenHash: string }, seen: { info: WorkerFitInfo | null; connected: boolean; lastSeen: number | null }): Promise<WorkerUpdate | null> {
  const to = localVersionOf(o)
  const now = (o.now ?? Date.now)()
  if (!to || !RELEASE_VERSION_RE.test(to) || !seen.info || !workerBehind(seen.info, to) || workerUnfit(seen.info)) return null
  if (!seen.connected && (seen.lastSeen === null || now - seen.lastSeen >= BRIEFLY_AWAY_MS)) return null
  if (!autoUpdateOn(o)) return null
  const record = (await readAutoUpdateState(homeOf(o)))[w.name]
  const r = record?.enrollment === w.tokenHash ? record : undefined
  // A worker alone has the turn before the updater has looked at this release: nothing else could have it.
  const turn = workerTooOld(seen.info, to) || r?.turn === true || (r?.target !== to && (await loadWorkers(authDir(o.seeyouraiHome))).workers.length === 1)
  return turn && stillComing(r, to, now) ? { from: seen.info.version, to } : null
}

/** The same, by name (job-files.ts bindUpdates). It never calls the job service, which asks this from inside its one-at-a-time chain. */
export async function workerUpdate(o: Opts, worker: string): Promise<WorkerUpdate | null> {
  const w = o.workerCommands && (await loadWorkers(authDir(o.seeyouraiHome))).workers.find(x => x.name === worker)
  return w ? workerUpdateOf(o, w, await o.workerCommands!.cachedInfo(w.name, w.tokenHash)) : null
}

/** What a queued job waits for and what ends the wait: one line, the same in `job run`, `job list` and the dashboard. */
export const updateWaitWords = (job: Job, u: WorkerUpdate): string =>
  `waiting for ${job.worker}, which is being updated (v${u.from} to v${u.to}): the job starts ${waitingMovable(job, job.worker) === null ? 'on the first computer that is ready' : 'there after the update'}, and gives up after ${spanWords(queueWaitMs(job))}`
