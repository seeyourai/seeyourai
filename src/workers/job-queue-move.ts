// A job the router placed waits for THAT computer, even when another one frees up. The daemon looks every few seconds
// (moveWaitingJobs): a job still waiting on a computer with no room goes to one that has room now.
//
// Safe only while nobody was given the job: job-store.ts waitingMovable says when, and jobs.moveWaiting asks it again and moves
// the job in one step of the chain that hands jobs out, so a job is moved or claimed, never both. A named computer (--on, a card's
// on: label), a clone, a reviewer, an API-key job and one any worker has had all stay. A job that lost its worker (job-lost.ts) moves like one that never had one.
//
// The new computer is chosen as at the start: the same placement with the job's own tier or model, tool, needs, repo and setup,
// asked afresh. What the start checked per computer is asked again too (allowedOn), before the choice and in the locked step.

import { authDir } from '../access/index.ts'
import { homeOf } from '../commands/route-kit.ts'
import { computerLabel, LOCAL_WORKER } from '../lib/core/local-worker.ts'
import { placementLook } from './job-placement.ts'
import { configOf, type JobRouteOpts } from './job-route-kit.ts'
import { asBefore, setupGoesToo } from './job-setup-move.ts'
import { stillRunsHere } from './job-start.ts'
import { MAX_QUEUE_MOVES, waitingMovable, type Job } from './job-store.ts'
import { loadLocalJobs } from './local-jobs.ts'
import { placedNote, updatingWords, type PlacementCandidate, type PlacementRequest } from './placement.ts'
import { cannotRead } from './repo-access.ts'
import { placedWords } from './run-record.ts'
import { jobTrustedThere } from './trusted-computers.ts'
import { workerHasRoom } from './worker-list.ts'
import { loadWorkers, workerCapacity, workerSlots } from './worker-tokens.ts'

/** A connected computer with room asks for a waiting job within seconds. One that has not for this long has no room, whatever its last report says. */
const NOT_TAKEN_MS = 60_000

/** What the job asked of a computer when it was placed. */
function requestOf(job: Job): PlacementRequest {
  const harness = job.harness ?? 'claude'
  // Local names a tool, not a model: a model given with it is what must be there.
  const what = job.tier && !(job.tier === 'local' && job.model) ? { tier: job.tier } : job.model ? { model: job.model } : {}
  return { ...asBefore(job), ...what, harness, ...(job.setupRun ? { setup: true as const } : {}) }
}

/** The enrollment a computer has now (this computer has none: ''), or null when it takes no jobs nobody placed. */
async function enrollmentOf(o: JobRouteOpts, computer: string): Promise<string | null> {
  if (computer === LOCAL_WORKER) return (await loadLocalJobs(homeOf(o))).autoRoute === false ? null : ''
  if (o.hidden?.({ name: computer })) return null
  const w = (await loadWorkers(authDir(homeOf(o)))).workers.find(x => x.name === computer)
  return w && w.autoRoute !== false ? w.tokenHash : null
}

/** Could this job have been started on that computer? Its starter's right to this one, no less trust than where it waits, its setup command, its repo. */
async function allowedOn(o: JobRouteOpts, job: Job, computer: string): Promise<boolean> {
  if (computer === LOCAL_WORKER && !await stillRunsHere(o, job.localOk)) return false
  if (await jobTrustedThere(homeOf(o), job) && !await jobTrustedThere(homeOf(o), { ...job, worker: computer })) return false
  if (job.repo && (await cannotRead(homeOf(o), job.repo, (o.now ?? Date.now)())).has(computer)) return false
  return setupGoesToo(o, job, computer)
}

/** Has this computer room for one more job now? This one's own runner says; a worker by its setting and its last report. */
async function hasRoomNow(o: JobRouteOpts, c: PlacementCandidate): Promise<{ cap?: number } | null> {
  if (!c.available || c.local) return c.available && o.localJobs ? {} : null
  const w = (await loadWorkers(authDir(homeOf(o)))).workers.find(x => x.name === c.computer)
  if (!w) return null
  const info = (await o.workerCommands?.cachedInfo(w.name, w.tokenHash))?.info ?? null
  return workerHasRoom({ busy: c.busy, capacity: workerCapacity(w), info }) ? { cap: workerSlots(w) } : null
}

/** Each computer with room for one more job now. One job at a time each: a computer with a job already waiting gets no other. */
async function computersWithRoom(o: JobRouteOpts, all: readonly PlacementCandidate[], open: readonly Job[]): Promise<Map<string, { cap?: number }>> {
  const out = new Map<string, { cap?: number }>()
  for (const c of all) {
    if (c.notAuto || open.some(j => j.worker === c.computer && j.status === 'queued' && !j.clone && !j.instance)) continue
    const room = await hasRoomNow(o, c)
    if (room) out.set(c.computer, room)
  }
  return out
}

/** Move the waiting jobs that can start sooner elsewhere, oldest first, at most one to each computer a call. Returns the moved ones. */
export async function moveWaitingJobs(o: JobRouteOpts): Promise<Job[]> {
  const now = (o.now ?? Date.now)()
  const open = await o.jobs.list()
  const waiting = open.filter(j => waitingMovable(j, j.worker) === null)
  if (!waiting.length) return []
  let look = placementLook(o, configOf(o))
  const all = await look.candidates()
  const room = await computersWithRoom(o, all, open)
  const moved: Job[] = []
  for (const job of waiting) {
    const free = [...room.keys()].filter(c => c !== job.worker && c !== job.moved?.from)
    if (!free.length) continue
    // Its computer is gone (revoked: the sweep ends the job; hidden: the owner's business), or takes it any moment.
    const here = all.find(c => c.computer === job.worker)
    if (!here) continue
    const hereHasRoom = !!await hasRoomNow(o, here)
    if (hereHasRoom && now - (job.requeued?.at ?? job.interrupted?.at ?? job.createdAt) < NOT_TAKEN_MS) continue
    const fit: string[] = []
    for (const c of free) if (await allowedOn(o, job, c)) fit.push(c)
    if (!fit.length) continue
    const enrollments = new Map(await Promise.all(fit.map(async c => [c, await enrollmentOf(o, c)] as const)))
    // Placed as if it had not started yet.
    const p = await look.place({ ...requestOf(job), exclude: all.map(c => c.computer).filter(c => !fit.includes(c)) }, job)
    // The package, the permissions and the record were made for this tool and model: another one is another job.
    if (!p.ok || !fit.includes(p.computer) || p.harness !== (job.harness ?? 'claude') || (p.model ?? undefined) !== job.model || p.runner) continue
    const why = here.available ? (hereHasRoom ? 'had not taken it for a minute' : 'had no room for it') : (here.updating ? updatingWords(here.updating) : here.unavailable ?? 'was not available').replace(/^is /, 'was ').replace(/^has /, 'had ')
    const note = `Moved from ${computerLabel(job.worker)}, which ${why}, to ${computerLabel(p.computer)}, which has room now. ${job.interrupted?.lost ? 'It starts there from the beginning' : 'No worker had started it'} (move ${(job.requeued?.times ?? 0) + 1} of at most ${MAX_QUEUE_MOVES}).`
    const r = await o.jobs.moveWaiting(job.id, job.worker, { computer: p.computer, ...room.get(p.computer), placed: placedWords(`Moved from ${computerLabel(job.worker)}, which ${why}. ${placedNote(p)}`) }, note, async fresh => {
      const e = await enrollmentOf(o, p.computer)
      if (e === null || e !== enrollments.get(p.computer)) return `${p.computer} is not the computer it was when it was chosen`
      return await allowedOn(o, fresh, p.computer) ? null : `the job may not run on ${p.computer} any more`
    })
    if (r.ok) { moved.push(r.job); room.delete(p.computer); look = placementLook(o, configOf(o)) }
  }
  return moved
}
