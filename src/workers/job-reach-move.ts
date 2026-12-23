// A job sent to a computer that gets no connection to its repo's host: no name lookups, no way out, though its link to this one still
// works. Its worker says so in its end report (repo.ts HostUnreachable). No agent started and nothing outside the job's folder was
// touched, so the job goes to another computer, ONCE (`job.unreached`), where it starts from the beginning. The new computer is chosen
// and asked as for a job that waits (job-queue-move.ts), and there it may move again like any waiting job, never back to this one.
// For 10 minutes no other repo job of that host is placed on that computer (repo-access.ts). Nothing is watched or probed.

import { homeOf } from '../commands/route-kit.ts'
import { computerLabel } from '../lib/core/local-worker.ts'
import { placeReviewer } from './job-helper-start.ts'
import { placementLook } from './job-placement.ts'
import { allowedOn, enrollmentOf, plansRefusing, requestOf } from './job-queue-move.ts'
import { configOf, type JobRouteOpts } from './job-route-kit.ts'
import { reachMovable, type Job } from './job-store.ts'
import { placedNote } from './placement.ts'
import { cannotReach } from './repo-access.ts'
import { placedWords } from './run-record.ts'
import { repoHost } from './trusted-repos.ts'

/** Does this end report say that its computer got no connection to the repo's host? Its own field alone: an older worker sends none, and its job ends as it always did. */
export const saidUnreachable = (b: { status?: unknown; exitCode?: unknown; unreachable?: unknown }): boolean =>
  b.status === 'failed' && b.unreachable === true && (b.exitCode === null || b.exitCode === undefined)

/** Another computer that may take the job, and why that one. Null when there is none. */
async function elsewhere(o: JobRouteOpts, job: Job): Promise<{ computer: string; why: string } | null> {
  const not = [job.worker, ...(job.moved ? [job.moved.from] : [])]
  if (job.helper) {
    const parent = job.parent ? await o.jobs.get(job.parent) : null
    const at = parent && await placeReviewer(o, parent, not)
    return at && await allowedOn(o, job, at.computer) ? at : null
  }
  const look = placementLook(o, configOf(o))
  const all = await look.candidates()
  const refuses = await plansRefusing(o, job, (o.now ?? Date.now)())
  const fit: string[] = []
  // A job on this computer reads no messages: one that was sent some does not go here.
  for (const c of all) if (!not.includes(c.computer) && !(c.local && job.said) && !await refuses(c.computer) && await allowedOn(o, job, c.computer)) fit.push(c.computer)
  if (!fit.length) return null
  const request = { ...requestOf(job), exclude: all.map(c => c.computer).filter(c => !fit.includes(c)) }
  let p = await look.place(request, job)
  // This computer with no room now is still one that may take it: the job waits here, and goes to the first that has room.
  const here = all.find(c => c.local && fit.includes(c.computer))
  if (!p.ok && here && (await o.localJobs?.status())?.enabled) p = await look.place(request, job, here.computer)
  // The package, the permissions and the record were made for this tool and model.
  if (!p.ok || p.harness !== (job.harness ?? 'claude') || (p.model ?? undefined) !== job.model || p.runner) return null
  return { computer: p.computer, why: placedNote(p) }
}

/** `moved`: it is queued on another computer, and nothing is ended. Else the worker's end report ends it, with `reason` in place of its own when given. */
export async function moveOnUnreachable(o: JobRouteOpts, id: string, worker: string, jobKey: string | null, b: Parameters<typeof saidUnreachable>[0]): Promise<{ moved: true; job: Job } | { moved: false; reason?: string }> {
  if (!saidUnreachable(b)) return { moved: false }
  const job = await o.jobs.get(id)
  const host = job?.repo ? repoHost(job.repo) : null
  // Remembered first, so that nothing else is placed there meanwhile. The job's key is checked before anything is kept.
  if (!job || !host || !await o.jobs.hostUnreachable(id, worker, jobKey)) return { moved: false }
  const from = computerLabel(worker)
  if (job.unreached) return { moved: false, reason: `neither ${computerLabel(job.unreached.worker)} nor ${from} could reach ${host}: that host is down, or the whole network` }
  const stays = (why: string) => ({ moved: false as const, reason: `${from} could not reach ${host}, and the job was not moved: ${why}` })
  const no = reachMovable(job, worker)
  if (no) return stays(no)
  const to = await elsewhere(o, job)
  if (!to) {
    const cut = [...await cannotReach(homeOf(o), job.repo!, (o.now ?? Date.now)())].filter(c => c !== worker)
    return stays(cut.length ? `no other computer may take it, and ${cut.map(c => computerLabel(c)).join(' and ')} could not reach it a moment ago either` : 'no other computer may take it')
  }
  const enrollment = await enrollmentOf(o, to.computer)
  const note = `Moved from ${from}, which could not reach ${host}, to ${computerLabel(to.computer)}. No agent had started: it starts there from the beginning.`
  const r = await o.jobs.moveUnreached(id, worker, jobKey, host, { computer: to.computer, placed: placedWords(`Moved from ${from}, which could not reach ${host}. ${to.why}`) }, note, async fresh => {
    const e = await enrollmentOf(o, to.computer)
    if (e === null || e !== enrollment) return `${to.computer} is not the computer it was when it was chosen`
    return await allowedOn(o, fresh, to.computer) ? null : `it may not run on ${computerLabel(to.computer)} any more`
  })
  return r.ok ? { moved: true, job: r.job } : stays(r.error)
}
