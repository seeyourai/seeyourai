// The Computers page as an overview: one summary per computer (this one, then workers and peers), the totals above
// them, and a "last 7 days" line from the totals the jobs route sends (or, from an older computer, the records listed).
// Pure, so the tests compile it. Nothing here is measured anew: a number that is not known is left out, never made up.

import { type RunRecordJob, WEEK_MS, type WeekByWorker, weekByWorker, type WeekTrend } from '../workers/view.ts'
import { LOCAL_WORKER } from '../lib/core/local-worker.ts'
import { mergeWorkers } from './computer-merge.ts'
import { clonesOn } from './computer-page.ts'
import type { InstanceBrief, Peer, WorkerInstance } from './api.ts'

export { WEEK_MS, type WeekTrend }

export interface ComputerSummary {
  /** The name the page opens: `this-computer` for this one, else the computer's (or the worker's) name. */
  to: string
  name: string
  self: boolean
  online: boolean
  version?: string
  peer?: Peer
  worker?: WorkerInstance
  /** Every name a job or clone carries for it, lower-cased. */
  names: string[]
  jobsRunning: number
  clonesRunning: number
  /** Agents running on it, when it reports them. */
  agentsRunning: number
  trend: WeekTrend | null
  memory: { totalBytes: number; freeBytes: number } | null
  disk: { totalBytes: number; freeBytes: number } | null
  cpuCores: number | null
}

/** A computer's week, over every name its jobs may carry; null when there is nothing (nothing is shown then). */
function trendOf(week: WeekByWorker, names: readonly string[]): WeekTrend | null {
  const mine = names.flatMap(n => (Object.hasOwn(week, n) ? [week[n]!] : []))
  if (mine.length === 0) return null
  return mine.reduce((a, b) => ({ jobs: a.jobs + b.jobs, runMs: a.runMs + b.runMs }))
}

/** Jobs that ended within the week before `now`, on one of `names` (lower-cased); null when there are none. */
export const weekTrend = (jobs: readonly Pick<RunRecordJob, 'worker' | 'startedAt' | 'endedAt'>[], names: readonly string[], now: number): WeekTrend | null =>
  trendOf(weekByWorker(jobs, now), names)

type JobFacts = Pick<RunRecordJob, 'worker' | 'startedAt' | 'endedAt' | 'outcome'>

/** Every computer once: this one first, then the online ones, then the rest by name; a worker that is no listed computer follows as its own. */
export function summarize(peers: readonly Peer[], workers: readonly WorkerInstance[], jobs: readonly JobFacts[], clones: readonly InstanceBrief[], now: number, week: WeekByWorker = weekByWorker(jobs, now)): ComputerSummary[] {
  const merged = mergeWorkers(peers, workers)
  const make = (peer: Peer | undefined, worker: WorkerInstance | undefined): ComputerSummary => {
    const self = !!peer?.self
    const name = peer?.name ?? worker!.name
    const names = [...new Set([peer?.name, worker?.name, self ? LOCAL_WORKER : undefined].filter((n): n is string => !!n).map(n => n.toLowerCase()))]
    const info = worker?.info ?? null
    const version = peer?.version || info?.version || undefined
    return {
      to: self ? LOCAL_WORKER : name, name, self,
      online: peer ? peer.reachable : !!worker?.connected,
      ...(version ? { version } : {}),
      ...(peer ? { peer } : {}), ...(worker ? { worker } : {}), names,
      jobsRunning: jobs.filter(j => !j.outcome && names.includes(j.worker.toLowerCase())).length,
      clonesRunning: clonesOn({ names }, clones).length,
      agentsRunning: (peer?.bots ?? []).filter(b => b.status === 'RUNNING').length,
      trend: trendOf(week, names),
      memory: info?.memory ?? null, disk: info?.disk ?? null, cpuCores: info?.cpuCores ?? null,
    }
  }
  const all = [...merged.computers.map(c => make(c.peer, c.worker)), ...merged.loose.map(w => make(undefined, w))]
  return all.sort((a, b) => Number(b.self) - Number(a.self) || Number(b.online) - Number(a.online) || a.name.localeCompare(b.name))
}

/** The name shown for this computer when nothing gives it one. */
export const THIS_COMPUTER = 'This computer'

/** The computer list with this computer in it: when no listed computer is this one (a lone install, nothing on a tailnet), a row for it is added, with the version it reports. Never a second row when it is already listed. */
export function withThisComputer(peers: readonly Peer[], version?: string | null): Peer[] {
  if (peers.some(p => p.self)) return [...peers]
  return [{ name: THIS_COMPUTER, ip: '127.0.0.1', os: '', online: true, reachable: true, self: true, version: version ?? '', hostname: LOCAL_WORKER, port: 0, bots: [] }, ...peers]
}

export interface OverviewTotals { online: number; of: number; jobs: number; clones: number }
export const totals = (rows: readonly ComputerSummary[]): OverviewTotals => ({
  online: rows.filter(r => r.online).length, of: rows.length,
  jobs: rows.reduce((n, r) => n + r.jobsRunning, 0), clones: rows.reduce((n, r) => n + r.clonesRunning, 0),
})

/** The one line for a computer that is online but does not share its agents with this one, with the next step; null when there is nothing to say. `selfName` is this computer's name on the tailnet. */
export function sharingLine(peer: Pick<Peer, 'name' | 'reachable' | 'self' | 'notSharing'>, selfName: string | undefined): string | null {
  if (peer.self || !peer.reachable) return null
  const me = selfName && selfName !== THIS_COMPUTER ? selfName : "<this computer's name>"
  switch (peer.notSharing) {
    case 'not-listed': return `Online, but it does not share its agents with this computer. On ${peer.name}, run: seeyourai auth hosts add ${me}`
    case 'other-account': return "Online, but it does not share its agents with this computer: it is on another person's Tailscale account. Sharing agents between two people's accounts is not possible yet; working as a worker is."
    case 'tagged': return 'Online, but it does not share its agents with this computer: one of the two is tagged in Tailscale, and only untagged computers can share agents.'
    default: return null
  }
}

/** "What runs there now", in words: "2 jobs, 1 clone, 3 agents", or null when nothing does. */
export function runningWords(r: Pick<ComputerSummary, 'jobsRunning' | 'clonesRunning' | 'agentsRunning'>): string | null {
  const part = (n: number, one: string, many: string) => (n > 0 ? [`${n} ${n === 1 ? one : many}`] : [])
  const parts = [...part(r.jobsRunning, 'job', 'jobs'), ...part(r.clonesRunning, 'clone', 'clones'), ...part(r.agentsRunning, 'agent', 'agents')]
  return parts.length ? parts.join(', ') : null
}

/** "Last 7 days: 12 jobs, 3h 20m of run time". */
export function trendWords(t: WeekTrend, duration: (ms: number) => string): string {
  return `Last 7 days: ${t.jobs} ${t.jobs === 1 ? 'job' : 'jobs'}${t.runMs > 0 ? `, ${duration(t.runMs)} of run time` : ''}`
}
