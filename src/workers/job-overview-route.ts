// GET /api/jobs/overview?since=<ms>[&agent=&computer=&finished=N]: the Jobs page's one read (job-overview.ts has the shape).
// The records are the job store's, read from disk only when one changed; besides them it reads a report per worker, and the end of
// a running job's log when it has grown. Nothing is read for a finished job. The table of computers and the queue are job-computers.ts's.

import { authDir, isOwnerSession, type RouteCtx } from '../access/index.ts'
import { homeOf } from '../commands/route-kit.ts'
import { isCloudWorker } from '../lib/core/local-worker.ts'
import { nostore } from '../lib/core/refusal.ts'
import type { JobService } from './job-files.ts'
import { cloudWorkerName, loadCloudAccounts } from './cloud/index.ts'
import { isCloneJob } from './job-lines.ts'
import { computersAtAGlance } from './job-computers.ts'
import { jobsOverview, type OverviewComputer, type OverviewJob } from './job-overview.ts'
import { cloudLabelsPart, jobView, withWorkerAway, type JobRouteOpts } from './job-route-kit.ts'
import { isFinal, type Job } from './job-store.ts'
import { LOCAL_WORKER, loadLocalJobs } from './local-jobs.ts'
import { usageWords } from './worker-commands.ts'
import { loadWorkers, workerCapacity } from './worker-tokens.ts'

/** How full each computer with a running job is. What its machine is doing (memory, CPU) is the owner's to see, as in GET /api/workers. */
async function computersOf(live: readonly Job[], owner: boolean, o: JobRouteOpts): Promise<OverviewComputer[]> {
  // As claimNext counts them: a clone or a live copy takes no job's place.
  const busy = Map.groupBy(live.filter(j => j.status !== 'queued' && !isCloneJob(j)), j => j.worker)
  const enrolled = [...busy.keys()].some(n => n !== LOCAL_WORKER) ? (await loadWorkers(authDir(homeOf(o)))).workers : []
  const cloud = ([...busy.keys()].some(isCloudWorker) ? await loadCloudAccounts(authDir(homeOf(o))) : null) ?? []
  return Promise.all([...busy].map(async ([name, jobs]): Promise<OverviewComputer> => {
    const at = { name, busy: jobs.length }
    if (name === LOCAL_WORKER) return { ...at, slots: (await loadLocalJobs(homeOf(o))).maxAtOnce, auto: true }
    const account = cloud.find(a => cloudWorkerName(a.name) === name)
    if (account) return { ...at, slots: account.maxAtOnce }
    const w = enrolled.find(x => x.name === name)
    if (!w) return at
    const c = workerCapacity(w)
    const usage = owner ? usageWords((await o.workerCommands?.cachedInfo(name, w.tokenHash))?.info) : null
    return { ...at, slots: c.cap, auto: c.auto, ...(usage ? { usage } : {}) }
  }))
}

/** The last line of each running job's log, by job service: read again only when the log has grown. */
const lastSteps = new WeakMap<JobService, Map<string, { n: number; text?: string }>>()

async function withSteps(running: OverviewJob[], live: readonly Job[], jobs: JobService): Promise<void> {
  const known = lastSteps.get(jobs) ?? new Map<string, { n: number; text?: string }>()
  lastSteps.set(jobs, known)
  for (const id of known.keys()) if (!live.some(j => j.id === id)) known.delete(id)
  await Promise.all(running.map(async j => {
    const count = live.find(l => l.id === j.id)?.events ?? 0
    let had = known.get(j.id)
    if (count > 0 && had?.n !== count) {
      const r = await jobs.events(j.id, had && had.n < count ? had.n : 0).catch(() => null)
      const last = r?.events.findLast(e => 'text' in e && e.type !== 'error' && e.text.trim())
      const text = last && 'text' in last ? last.text.replace(/\s+/g, ' ').trim().slice(0, 200) : had?.text
      if (r) known.set(j.id, had = { n: count, ...(text ? { text } : {}) })
    }
    if (had?.text) j.step = had.text
  }))
}

/** `visible`: every job this caller may see. */
export async function overviewRoute(url: URL, ctx: RouteCtx, o: JobRouteOpts, visible: readonly Job[]): Promise<Response> {
  const q = url.searchParams
  const num = (key: string): number | undefined => { const v = q.get(key); return v && /^\d{1,15}$/.test(v) ? Number(v) : undefined }
  const now = (o.now ?? Date.now)()
  const agent = q.get('agent')
  const computer = q.get('computer')
  const finished = num('finished')
  const live = visible.filter(j => !isFinal(j.status))
  // The reasons are asked with the jobs already read: the store is not listed again for each worker.
  const reasons = await withWorkerAway(live.map(jobView), { ...o, jobs: { ...o.jobs, list: async f => live.filter(j => !f?.worker || j.worker === f.worker) } })
  const page = jobsOverview([...reasons, ...visible.filter(j => isFinal(j.status)).map(jobView)], await computersOf(live, isOwnerSession(ctx), o), {
    since: num('since') ?? new Date(now).setHours(0, 0, 0, 0), ...(agent ? { agent } : {}), ...(computer ? { computer } : {}), ...(finished ? { finished } : {}),
  })
  await withSteps(page.running.flatMap(g => g.jobs), live, o.jobs)
  // A job listed above, under its open question, is not listed again in the queue.
  const listed = page.waiting.map(j => j.id)
  const glance = await computersAtAGlance(o, live, listed, { owner: isOwnerSession(ctx), ...(agent ? { agent } : {}), ...(computer ? { computer } : {}) })
  return Response.json({ ...page, ...glance, ...(await cloudLabelsPart(o)) }, nostore)
}
