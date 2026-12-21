// Jobs running or waiting for an agent right now: the line under each agent in the sidebar ("2 running · 9 queued") and the list it opens.
// Pure, with no React in it. A job runs while it is claimed or running and has no outcome, on a worker or this computer; it waits while it is queued.
// Only work jobs ("go do this work"): clones and the agent's own session are not counted here.

import type { RunRecordJob } from '../workers/view.ts'
import { computerLabel } from '../lib/core/local-worker.ts'
import { durationWords } from './run-rows.ts'
import { botTabHref } from '../lib/core/bot-tabs.ts'

/** Lines the list shows before "and N more". */
export const JOB_LIST_MAX = 20
/** Queued lines the list shows (a long queue stays one tidy block on a phone; the rest is counted and on the Board). */
export const QUEUED_LIST_MAX = 3

export interface AgentJob {
  id: string
  /** The card it works on, or null for a job with none. */
  cardId: string | null
  /** What a line says it is: the card id, else "Job". */
  label: string
  /** The start of what it was asked to do, one line (null: not sent). */
  title: string | null
  /** "this computer" or the worker's name. */
  where: string
  /** The worker's name as the computer page knows it (this computer: LOCAL_WORKER). */
  worker: string
  /** When it started (ms); for a queued job, when it was asked for. */
  since: number
  /** Waiting for a free slot (it has not started). Absent = running. */
  queued?: true
  /** Queued only: how many jobs on the same computer are ahead of it (running, or queued earlier), for every agent. */
  behind?: number
}

/** A clone runs as a job underneath (an instance id, a clone record, or an interactive job); it has its own sidebar row, so it is not a work job. */
export function isCloneJob(j: object): boolean {
  const c = j as { instance?: string; clone?: unknown; interactive?: boolean }
  return !!c.instance || !!c.clone || c.interactive === true
}

/** The running jobs, by agent. Finished, queued-but-unclaimed and agentless jobs are left out; the longest-running first. */
export function runningJobsByAgent(jobs: readonly RunRecordJob[] | null | undefined): Map<string, AgentJob[]> {
  const out = new Map<string, AgentJob[]>()
  for (const j of jobs ?? []) {
    if (j.outcome || (j.status !== 'claimed' && j.status !== 'running')) continue
    if (isCloneJob(j)) continue
    const agent = j.agent ?? j.card?.bot
    if (!agent) continue
    const list = out.get(agent) ?? []
    list.push({ id: j.id, cardId: j.card?.id ?? null, label: j.card?.id ?? 'Job', title: titleOf((j as { prompt?: string }).prompt), where: computerLabel(j.worker), worker: j.worker, since: j.startedAt ?? j.claimedAt ?? j.createdAt })
    out.set(agent, list)
  }
  for (const l of out.values()) l.sort((a, b) => a.since - b.since)
  return out
}

/** Running and queued jobs, by agent: running first (longest first), then queued in the order asked. A queued job says how many jobs
 *  on its computer are ahead of it, whoever they belong to, which is why a busy computer shows an agent's wait. */
export function jobsByAgent(jobs: readonly RunRecordJob[] | null | undefined): Map<string, AgentJob[]> {
  const out = runningJobsByAgent(jobs)
  const live = (jobs ?? []).filter(j => !j.outcome && !isFinalStatus(j.status))
  const queuedJobs = live.filter(j => j.status === 'queued' && !isCloneJob(j)).sort((a, b) => a.createdAt - b.createdAt)
  for (const j of queuedJobs) {
    const agent = j.agent ?? j.card?.bot
    if (!agent) continue
    const behind = live.filter(o => o.id !== j.id && o.worker === j.worker && (o.status !== 'queued' || o.createdAt < j.createdAt || (o.createdAt === j.createdAt && o.id < j.id))).length
    const list = out.get(agent) ?? []
    list.push({ id: j.id, cardId: j.card?.id ?? null, label: j.card?.id ?? 'Job', title: titleOf((j as { prompt?: string }).prompt), where: computerLabel(j.worker), worker: j.worker, since: j.createdAt, queued: true, behind })
    out.set(agent, list)
  }
  return out
}

const isFinalStatus = (s: string): boolean => !['queued', 'claimed', 'running'].includes(s)

/** The first real line of a job's prompt, cut to 80 characters (a "Build HELP-740 in the … repo." opener is skipped). */
export function titleOf(prompt: string | undefined): string | null {
  const lines = (prompt ?? '').split('\n').map(l => l.trim()).filter(Boolean)
  const line = lines.find(l => !/^build [A-Z]+-\d+\b/i.test(l) && !/^commit on the job branch/i.test(l)) ?? lines[0]
  if (!line) return null
  return line.length > 80 ? `${line.slice(0, 79)}…` : line
}

/** "1 job running", "3 jobs running". */
export const jobsRunningText = (n: number): string => `${n} ${n === 1 ? 'job' : 'jobs'} running`

/** The line under an agent: "3 jobs running", "9 queued" or "2 running · 9 queued". */
export function jobsSummaryText(jobs: readonly AgentJob[]): string {
  const queued = jobs.filter(j => j.queued).length
  const running = jobs.length - queued
  if (queued === 0) return jobsRunningText(running)
  return running === 0 ? `${queued} queued` : `${running} running · ${queued} queued`
}

/** One list line's second part: "on demo-host · 12m", or for a queued job "queued on demo-mac, behind 6 jobs". */
export function jobWhereLine(j: AgentJob, now: number): string {
  if (j.queued) {
    const place = j.where === 'this computer' ? 'this computer' : j.where
    const n = j.behind ?? 0
    return `queued on ${place}, ${n === 0 ? 'next up' : `behind ${n} ${n === 1 ? 'job' : 'jobs'}`}`
  }
  return `${j.where === 'this computer' ? 'on this computer' : `on ${j.where}`} · ${durationWords(now - j.since)}`
}

/** The lines shown (all the running ones up to the cap, then the first few queued), how many are left out, and where the rest is. */
export function jobListOf(agent: string, jobs: readonly AgentJob[]): { shown: AgentJob[]; more: number; boardHref: string } {
  const shown = [...jobs.filter(j => !j.queued).slice(0, JOB_LIST_MAX), ...jobs.filter(j => j.queued).slice(0, QUEUED_LIST_MAX)]
  return { shown, more: Math.max(0, jobs.length - shown.length), boardHref: botTabHref(agent, 'board') }
}
