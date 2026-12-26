// Jobs at a glance, for the Jobs page: a line for every computer jobs can run on (running, how many more it would start now and why
// none, waiting), and the waiting jobs grouped by what they wait for. One front door, computersAtAGlance. Whether a computer starts
// a job is asked of the code that starts them (worker-list.ts workerRoom, local-jobs.ts, cloud's cloudHold, job-queue-move.ts);
// nothing is decided here, moved or changed.

import { authDir } from '../access/index.ts'
import { homeOf } from '../commands/route-kit.ts'
import { isCloudWorker, LOCAL_WORKER } from '../lib/core/local-worker.ts'
import { cloudWorkerName, loadCloudAccounts, type CloudAccount } from './cloud/index.ts'
import { cloudHold, loadCredit, recentStarts, startLimit, type CloudHold } from './cloud/limits.ts'
import { heldInUse, noNewJobWords } from './in-use.ts'
import { byLine } from './job-lines.ts'
import { openWork, type QueueGroup, type QueuedJob, type TableRow } from './job-overview.ts'
import { moveOffers } from './job-queue-move.ts'
import type { JobRouteOpts } from './job-route-kit.ts'
import { namedComputer, planHolds, startsOver, takesSlot, type Job } from './job-store.ts'
import { loadLocalJobs, type MachineOver } from './local-jobs.ts'
import type { JobNeed } from './needs.ts'
import { jobTrustedThere } from './trusted-computers.ts'
import { ago, workerLoad, workerRoom, type RoomHeld } from './worker-list.ts'
import { workerUpdateOf } from './worker-updating.ts'
import { loadWorkers, workerCapacity, type Worker } from './worker-tokens.ts'

/** A computer now: what its line says, and what jobs that wait for it are told. */
interface State {
  free: number
  /** Places left, none it would start: a word or two. */
  why?: string
  /** For the heading of the jobs that wait for it. */
  says: string
  slots?: number
}

const TAKES_SOON = 'has room, takes the next job shortly'
const full = (slots: number): string => (slots === 1 ? 'its one place is taken' : `all ${slots} places taken`)
const off: Omit<State, 'slots'> = { free: 0, why: 'off for jobs', says: 'switched off for jobs' }
const fits = (over: MachineOver, shares: { memoryPct: number; cpuPct: number }, owner: boolean): Omit<State, 'slots'> => {
  // What a computer's machine is doing is the owner's to see, as in GET /api/workers.
  if (!owner) return { free: 0, why: 'busy', says: 'busy, takes the next job when there is room' }
  const parts = [
    ...(over.memory === undefined ? [] : [{ now: `memory ${Math.round(over.memory)}%`, most: shares.memoryPct }]),
    ...(over.cpu === undefined ? [] : [{ now: `CPU ${Math.round(over.cpu)}%`, most: shares.cpuPct }]),
  ]
  if (!parts.length) return { free: 0, why: 'busy', says: 'busy, takes the next job when there is room' }
  return { free: 0, why: parts[0]!.now, says: parts.map(p => `${p.now}, takes the next job when one more fits under ${p.most}%`).join('; ') }
}

/** `slots`: its most at once; `held`: from workerRoom. */
function heldState(held: RoomHeld, slots: number, shares: { memoryPct: number; cpuPct: number }, owner: boolean): Omit<State, 'slots'> {
  if (held.by === 'full') return { free: 0, says: full(slots) }
  if (held.by === 'in-use') return { free: 0, why: 'in use', says: `someone is using it, so ${noNewJobWords(held.most)}` }
  if (held.by === 'disk') return { free: 0, why: 'disk low', says: `disk low, takes the next job with ${held.minGb} GB free` }
  if (held.by === 'report') return { free: 0, why: 'no report', says: 'no report of its machine yet, so one job at a time' }
  return fits(held.over, shares, owner)
}

async function workerState(o: JobRouteOpts, w: Worker, jobs: readonly Job[], owner: boolean, now: number): Promise<State> {
  const capacity = workerCapacity(w)
  const slots = capacity.cap
  if (w.off) return { ...off, slots }
  const seen = o.workerCommands ? await o.workerCommands.cachedInfo(w.name, w.tokenHash) : null
  if (!seen?.connected) {
    const away = seen?.lastSeen == null ? 'away' : `away ${ago(now - seen.lastSeen).replace(/ ago$/, '')}`
    return { free: 0, why: away, says: `${away}, starts when it is back`, slots }
  }
  const check = seen.info?.selfCheck
  if (check?.status === 'failed' && check.version === seen.info?.version) return { free: 0, why: 'paused', says: 'paused after a failed self-check', slots }
  if (await workerUpdateOf(o, w, seen)) return { free: 0, why: 'updating', says: 'being updated', slots }
  const load = workerLoad(jobs, w.name, seen.info, now)
  const r = workerRoom({ ...load, capacity, info: seen.info })
  // With nothing running it takes a job however little disk is left (worker-agent.ts roomForAnotherJob).
  if (r.held?.by === 'disk' && load.busy === 0) return { free: 1, says: TAKES_SOON, slots }
  // Its figures alone would let one more in: it is the ones that just started that hold the room.
  if (r.held?.by === 'machine' && load.starting && workerRoom({ ...load, starting: 0, capacity, info: seen.info }).room > 0) {
    return { free: 0, why: `${load.starting} just started`, says: `${load.starting === 1 ? 'a job' : `${load.starting} jobs`} just started there, takes the next job when there is room for one more`, slots }
  }
  // In use, its most is lower: the line still says what it runs otherwise.
  if (r.held) return { ...heldState(r.held, heldInUse(capacity, seen.info) ?? slots, capacity, owner), slots }
  return { free: r.room, says: TAKES_SOON, slots }
}

/** This computer's own runner; null when it may not run jobs and has none. */
async function localState(o: JobRouteOpts, open: readonly Job[], owner: boolean): Promise<State | null> {
  const status = await o.localJobs?.status({ recent: true }).catch(() => null)
  if (!status || (!status.enabled && !open.some(j => j.worker === LOCAL_WORKER))) return null
  const cfg = await loadLocalJobs(homeOf(o))
  const slots = cfg.maxAtOnce
  if (!status.enabled) return { ...off, slots }
  const running = status.running.length
  const free = Math.min(Math.max(0, slots - running), status.room ?? (running ? 0 : 1))
  if (free > 0) return { free, says: TAKES_SOON, slots }
  if (running >= slots) return { free: 0, says: full(slots), slots }
  if (status.over) return { ...fits(status.over, cfg, owner), slots }
  return { free: 0, why: 'no reading', says: 'its memory and load cannot be read, so one job at a time', slots }
}

/** A Claude cloud account: its own places, its plan and Claude's starts an hour. */
async function cloudStates(o: JobRouteOpts, accounts: readonly CloudAccount[], busy: (name: string) => number, now: number): Promise<Map<string, State>> {
  if (!accounts.length) return new Map()
  const starts = await recentStarts(homeOf(o), now)
  const plans = await loadCredit(homeOf(o))
  return new Map(accounts.map(a => {
    const name = cloudWorkerName(a.name)
    const slots = a.maxAtOnce
    const hold: CloudHold | null = cloudHold(a, undefined, busy(name), starts, plans[a.name], now)
      ?? (startLimit(starts, a.name, '', 0) === 'account' ? { is: 'starts', of: 'account' } : null)
    const noRepo = !a.routines.length ? { why: 'no repo', says: 'no repo is set up on it' } : a.routines.every(r => r.off) ? { why: 'repos off', says: 'its repos are switched off' } : null
    const state: Omit<State, 'slots'> = !hold ? (noRepo ? { free: 0, ...noRepo } : { free: slots - busy(name), says: TAKES_SOON })
      : hold.is === 'switched-off' ? off
      : hold.is === 'credit' ? { free: 0, why: 'plan used up', says: 'its plan is used up' }
      : hold.is === 'full' ? { free: 0, says: full(slots) }
      : { free: 0, why: 'hourly limit', says: 'Claude’s hourly limit of job starts is reached' }
    return [name, { ...state, slots }]
  }))
}

/** What a queued job waits for when that is not room on a computer: its plan or sign-in, a switch of a cloud repo, or trust. */
async function otherWait(o: JobRouteOpts, job: Job, accounts: readonly CloudAccount[], busy: number, now: number, trusted: () => Promise<boolean>): Promise<Pick<QueueGroup, 'computer' | 'for'> | null> {
  if (planHolds(job, job.worker, now)) {
    const signIn = job.interrupted!.limit!.holds.some(h => h.worker === job.worker && h.signIn)
    return { computer: job.worker, for: signIn ? '{c} to be signed in' : 'the plan of {c} to have room' }
  }
  // A reviewer is never handed out where the owner took the trust away.
  if (job.helper && !await trusted()) return { for: 'a computer you trust' }
  if (!isCloudWorker(job.worker)) return null
  const account = accounts.find(a => cloudWorkerName(a.name) === job.worker)
  if (!account) return null
  const hold = cloudHold(account, job.repo, busy, await recentStarts(homeOf(o), now), (await loadCredit(homeOf(o)))[account.name], now)
  if (hold?.is === 'credit') return { computer: job.worker, for: 'the plan of {c} to have room' }
  if (hold?.is === 'off') return { computer: job.worker, for: 'their repo to be switched on for {c}' }
  if (hold?.is === 'starts') return { computer: job.worker, for: 'Claude’s hourly limit on {c}' }
  return null
}

const NEEDS: Record<JobNeed, string> = { browser: 'needs a browser', mac: 'needs a Mac', linux: 'needs Linux', gpu: 'needs a graphics chip', 'local-model': 'needs a local model' }

/** Why it waits for that computer and no other, from the job's own record. */
async function onlyWords(job: Job, trusted: () => Promise<boolean>): Promise<{ only: string[]; not?: string[] }> {
  if (job.helper) return { only: ['reviews another job', 'only a computer you trust'] }
  if (job.interrupted && !startsOver(job)) return { only: ['its earlier work is there'] }
  if (namedComputer(job)) return { only: [job.worker === LOCAL_WORKER ? 'only on this computer' : 'sent there by name'] }
  if (job.runner === 'agent-sdk') return { only: ['billed to an API key there'] }
  const only = (job.needs ?? []).map(n => NEEDS[n])
  if (job.harness === 'ollama' && !job.needs?.includes('local-model')) only.push(NEEDS['local-model'])
  if (await trusted()) only.push('only computers you trust')
  return { only: only.length || job.notOn?.length ? only : ['any computer'], ...(job.notOn?.length ? { not: job.notOn } : {}) }
}

export interface Glance { table: TableRow[]; queue: QueueGroup[] }

/**
 * `jobs`: every job this caller may see that has not ended. `listed`: the waiting jobs the page lists, next up first.
 * `agent` narrows the queue only: a place is taken whoever took it. `computer` narrows both.
 */
export async function computersAtAGlance(o: JobRouteOpts, jobs: readonly Job[], listed: readonly string[], ask: { owner: boolean; agent?: string; computer?: string }): Promise<Glance> {
  const now = (o.now ?? Date.now)()
  const { running, waiting } = openWork(jobs)
  const busy = (name: string): number => jobs.filter(j => j.worker === name && takesSlot(j)).length
  const same = (a: string | undefined, b: string): boolean => (a ?? '').toLowerCase() === b.toLowerCase()
  const hidden = (name: string): boolean => !!o.hidden?.({ name })
  const workers = (await loadWorkers(authDir(homeOf(o)))).workers.filter(w => !hidden(w.name))
  const accounts = (await loadCloudAccounts(authDir(homeOf(o)))) ?? []

  const states = new Map<string, State>(await Promise.all(workers.map(async w => [w.name, await workerState(o, w, jobs, ask.owner, now)] as const)))
  const local = await localState(o, [...running, ...waiting], ask.owner)
  if (local) states.set(LOCAL_WORKER, local)
  for (const [name, s] of await cloudStates(o, accounts, busy, now)) states.set(name, s)

  // A computer that is not one of these any more (revoked, or gone) still has its jobs counted.
  const names = [...new Set([...states.keys(), ...running.map(j => j.worker), ...waiting.map(j => j.worker)])].filter(name => !hidden(name))
  const count = (list: readonly Job[], name: string): number => list.filter(j => j.worker === name).length
  const shownAs = (name: string): string => (name === LOCAL_WORKER ? 'this computer' : name)
  const table: TableRow[] = names.map(name => {
    const s = states.get(name)
    return { name, running: count(running, name), ...(s?.slots === undefined ? {} : { slots: s.slots }), free: s?.free ?? 0, ...(s ? (s.why ? { why: s.why } : {}) : { why: 'not set up' }), waiting: count(waiting, name) }
  }).filter(r => !ask.computer || same(r.name, ask.computer))
    .sort((a, b) => Number(!a.waiting) - Number(!b.waiting) || shownAs(a.name).localeCompare(shownAs(b.name)))

  const mine = waiting.filter(j => (!ask.agent || same(j.agent, ask.agent)) && (!ask.computer || same(j.worker, ask.computer)))
  const places = new Map([...states].map(([name, s]) => [name, s.free]))
  const shown = new Set(listed)
  const offers = await moveOffers(o, listed, places).catch(() => new Map<string, { on: string; moves: boolean }>())
  const trust = new Map<string, Promise<boolean>>()
  const trusted = (j: Job) => () => {
    const key = `${j.worker} ${j.outside ?? ''}`
    return trust.get(key) ?? trust.set(key, jobTrustedThere(homeOf(o), j)).get(key)!
  }
  // What each waits for besides room, and the order a computer hands out the rest: one that it skips is in nobody's way.
  const others = new Map(await Promise.all(waiting.map(async j => [j.id, await otherWait(o, j, accounts, busy(j.worker), now, trusted(j))] as const)))
  const line = waiting.filter(j => !others.get(j.id)).sort(byLine)
  const groups = new Map<string, QueueGroup>()
  const order = new Map(listed.map((id, i) => [id, i]))
  for (const job of [...mine].sort((a, b) => (order.get(a.id) ?? listed.length) - (order.get(b.id) ?? listed.length))) {
    const other = others.get(job.id)
    const what = other ?? { computer: job.worker, for: '{c}' }
    const key = `${what.for} ${what.computer}`
    let group = groups.get(key)
    if (!group) groups.set(key, group = { ...what, ...(other || hidden(job.worker) ? {} : { why: states.get(job.worker)?.says ?? 'it is not set up any more' }), total: 0, jobs: [] })
    group.total++
    if (!shown.has(job.id)) continue
    const offer = offers.get(job.id)
    const place = line.filter(j => j.worker === job.worker).indexOf(job) + 1
    const row: QueuedJob = { id: job.id, ...(place ? { place } : {}), ...(await onlyWords(job, trusted(job))), ...(offer ? { on: offer.on, moves: offer.moves } : {}) }
    if (row.not) row.not = row.not.filter(name => !hidden(name))
    group.jobs.push(row)
  }
  return { table, queue: [...groups.values()].sort((a, b) => b.total - a.total) }
}
