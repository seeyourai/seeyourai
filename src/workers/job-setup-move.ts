// A repo's own `.seeyourai/job.json` is read on the worker, after the router has placed the job: a computer whose sandbox
// cannot run a setup step (setup-platform.ts) may have been picked. When it says so, the job is placed again, ONCE, where a
// setup step can run, and queued there. Nobody named the computer (`--on`) or it stays as it is. Never a loop: `job.moved`.

import { OLD_SETUP_REFUSAL, SETUP_REFUSAL, SETUP_SKIP_WORDS } from './setup-platform.ts'
import { movable, type Job } from './job-store.ts'
import { placedNote } from './placement.ts'
import { computerLabel } from '../lib/core/local-worker.ts'
import { placedWords } from './run-record.ts'
import { placeJob } from './job-placement.ts'
import { configOf, type JobRouteOpts } from './job-route-kit.ts'

/** Did the worker end the job because its sandbox cannot run the setup step? */
export const refusedSetup = (b: { status?: unknown; reason?: unknown; result?: unknown }): boolean =>
  b.status === 'failed' && [b.reason, b.result].some(t => typeof t === 'string' && (t.includes(SETUP_REFUSAL) || t.includes(OLD_SETUP_REFUSAL)))

/**
 * `moved`: the job is queued on another computer (the worker's end report is answered, nothing is ended).
 * `stay`: leave it; the worker's end report ends the job, with `reason` in place of its own when given (no computer is left).
 */
export async function moveOnSetupRefusal(o: JobRouteOpts, id: string, worker: string, jobKey: string | null, b: { status?: unknown; reason?: unknown; result?: unknown }): Promise<{ moved: true; job: Job } | { moved: false; reason?: string }> {
  if (!refusedSetup(b)) return { moved: false }
  const job = await o.jobs.get(id)
  if (!job || movable(job, worker)) return { moved: false }
  const from = worker === 'local' ? 'this computer' : worker
  const p = await placeJob(o, { setup: true, exclude: [worker], ...(job.harness ? { harness: job.harness } : {}), ...(job.needs?.length ? { needs: job.needs } : {}) }, configOf(o), job.askedBy)
  if (!p.ok || (job.harness && p.harness !== job.harness)) {
    return { moved: false, reason: `${from}: ${SETUP_SKIP_WORDS}, and no other computer can run it (${p.ok ? `${p.computer} has no ${job.harness}` : p.error})` }
  }
  const note = `Moved from ${from}: ${SETUP_SKIP_WORDS}. Placed again on ${computerLabel(p.computer)}.`
  const r = await o.jobs.move(id, worker, jobKey, { computer: p.computer, placed: placedWords(placedNote(p)) }, note)
  return r.ok ? { moved: true, job: r.job } : { moved: false }
}
