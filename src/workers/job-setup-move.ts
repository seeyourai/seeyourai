// A repo's own `.seeyourai/job.json` is read on the worker, after the router has placed the job: a computer whose sandbox
// cannot run a setup step (setup-platform.ts) may have been picked. When it says so, the job is placed again, ONCE, where a
// setup step can run, and queued there. A worker that may not read the job's repo is handled the same way.
// Nobody named the computer (`--on`) or it stays as it is. Never a loop: `job.moved`.

import { OLD_SETUP_REFUSAL, SETUP_REFUSAL, SETUP_SKIP_WORDS } from './setup-platform.ts'
import { mayHaveKey } from './job-limit.ts'
import { startedOnKey } from './job-payer.ts'
import { movable, type Job } from './job-store.ts'
import { placedNote } from './placement.ts'
import { computerLabel, LOCAL_WORKER } from '../lib/core/local-worker.ts'
import { repoRefused } from './repo-access.ts'
import { placedWords } from './run-record.ts'
import { placeJob } from './job-placement.ts'
import { configOf, type JobRouteOpts } from './job-route-kit.ts'
import { stillRunsHere } from './job-start.ts'
import { homeOf } from '../commands/route-kit.ts'
import { trustedForSetup } from './setup-phase.ts'
import { jobTrustedThere } from './trusted-computers.ts'
import { loadTrustedRepos } from './trusted-repos.ts'

/** Did the worker end the job because its sandbox cannot run the setup step? */
export const refusedSetup = (b: { status?: unknown; reason?: unknown; result?: unknown }): boolean =>
  b.status === 'failed' && [b.reason, b.result].some(t => typeof t === 'string' && (t.includes(SETUP_REFUSAL) || t.includes(OLD_SETUP_REFUSAL)))

/** What the job's first placement asked of a computer, to ask again. */
export const asBefore = (job: Job) => ({
  ...(job.harness ? { harness: job.harness } : {}), ...(job.needs?.length ? { needs: job.needs } : {}), ...(job.repo ? { repo: job.repo } : {}),
  ...(job.notOn?.length ? { not: job.notOn } : {}), ...(startedOnKey(job) ? { onKey: true as const } : {}), ...(mayHaveKey(job) ? { mayKey: mayHaveKey(job)! } : {}),
})

/** The computer that could not reach its repo's host (job-reach-move.ts): never chosen for this job again. */
const triedOn = (job: Job): string[] => job.unreached ? [job.unreached.worker] : []

/** May this job's own setup command (`--setup`) run there too? As at its start (job-start.ts): without it the agent would start with no setup and no word of it. */
export const setupGoesToo = async (o: JobRouteOpts, job: Job, computer: string): Promise<boolean> =>
  !job.setupRun || await jobTrustedThere(homeOf(o), { ...job, worker: computer }) || trustedForSetup(await loadTrustedRepos(homeOf(o)), job.repo ?? '')

/**
 * The worker may not read the job's repo (workers/repo-access.ts), so no agent started. A job nobody named a computer for is
 * tried ONCE more on another worker that fits. Never on this computer: a job there needs a say in who asked, which is not
 * known here. false = leave it; the end report ends the job.
 */
export async function moveOnRepoRefusal(o: JobRouteOpts, id: string, worker: string, jobKey: string | null, b: Parameters<typeof repoRefused>[0]): Promise<{ moved: true; job: Job } | { moved: false }> {
  if (!repoRefused(b)) return { moved: false }
  const job = await o.jobs.get(id)
  if (!job?.repo || movable(job, worker) || job.toolUse || job.questions?.length || job.turnDone || job.doneCall) return { moved: false }
  // Remembered first, so the placement passes this computer over. The job's key is checked before anything is kept.
  if (!(await o.jobs.repoUnreadable(id, worker, jobKey))) return { moved: false }
  const model = job.model ? { model: job.model, harness: job.harness ?? 'claude' } : {}
  const p = await placeJob(o, { exclude: [worker, ...triedOn(job)], localRefused: 'cannot take a moved job', ...asBefore(job), ...model, ...(job.setupRun ? { setup: true as const } : {}) }, configOf(o), job.askedBy)
  if (!p.ok || (job.harness && p.harness !== job.harness) || !await setupGoesToo(o, job, p.computer)) return { moved: false }
  const from = worker === LOCAL_WORKER ? 'this computer' : worker
  const note = `Moved from ${from}: it could not download the repo (no access), before the agent started. Tried once more on ${computerLabel(p.computer)}.`
  const r = await o.jobs.move(id, worker, jobKey, { computer: p.computer, placed: placedWords(`${note} ${placedNote(p)}`) }, note)
  return r.ok ? { moved: true, job: r.job } : { moved: false }
}

/**
 * `moved`: the job is queued on another computer (the worker's end report is answered, nothing is ended).
 * `stay`: leave it; the worker's end report ends the job, with `reason` in place of its own when given (no computer is left).
 */
export async function moveOnSetupRefusal(o: JobRouteOpts, id: string, worker: string, jobKey: string | null, b: { status?: unknown; reason?: unknown; result?: unknown }): Promise<{ moved: true; job: Job } | { moved: false; reason?: string }> {
  if (!refusedSetup(b)) return { moved: false }
  const job = await o.jobs.get(id)
  if (!job || movable(job, worker)) return { moved: false }
  const from = worker === 'local' ? 'this computer' : worker
  // To this computer only if whoever started the job could have run it here.
  const here = await stillRunsHere(o, job.localOk) ? {} : { localRefused: 'cannot take a moved job' }
  const p = await placeJob(o, { setup: true, exclude: [worker, ...triedOn(job)], ...here, ...asBefore(job) }, configOf(o), job.askedBy)
  if (!p.ok || (job.harness && p.harness !== job.harness)) {
    return { moved: false, reason: `${from}: ${SETUP_SKIP_WORDS}, and no other computer can run it (${p.ok ? `${p.computer} has no ${job.harness}` : p.error})` }
  }
  if (!await setupGoesToo(o, job, p.computer)) return { moved: false, reason: `${from}: ${SETUP_SKIP_WORDS}, and ${computerLabel(p.computer)} is not trusted to run the setup command` }
  const note = `Moved from ${from}: ${SETUP_SKIP_WORDS}. Placed again on ${computerLabel(p.computer)}.`
  const r = await o.jobs.move(id, worker, jobKey, { computer: p.computer, placed: placedWords(placedNote(p)) }, note)
  return r.ok ? { moved: true, job: r.job } : { moved: false }
}
