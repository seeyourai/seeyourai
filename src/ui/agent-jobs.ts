// Jobs running for an agent right now: the line under each agent in the sidebar ("3 jobs running") and the list it opens.
// Pure, with no React in it. A job counts while it is claimed or running and has no outcome, on a worker or this computer.
// Only work jobs ("go do this work"): clones and the agent's own session are not counted here.

import { computerLabel, type RunRecordJob } from '../lib/jobs/run-record.ts'
import { durationWords } from './run-rows.ts'
import { botTabHref } from './bot-tabs.ts'

/** Lines the list shows before "and N more". */
export const JOB_LIST_MAX = 20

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
  /** When it started (ms). */
  since: number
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

/** The first real line of a job's prompt, cut to 80 characters (a "Build HELP-740 in the … repo." opener is skipped). */
export function titleOf(prompt: string | undefined): string | null {
  const lines = (prompt ?? '').split('\n').map(l => l.trim()).filter(Boolean)
  const line = lines.find(l => !/^build [A-Z]+-\d+\b/i.test(l) && !/^commit on the job branch/i.test(l)) ?? lines[0]
  if (!line) return null
  return line.length > 80 ? `${line.slice(0, 79)}…` : line
}

/** "1 job running", "3 jobs running". */
export const jobsRunningText = (n: number): string => `${n} ${n === 1 ? 'job' : 'jobs'} running`

/** One list line's second part: "on demo-host · 12m". */
export function jobWhereLine(j: AgentJob, now: number): string {
  return `${j.where === 'this computer' ? 'on this computer' : `on ${j.where}`} · ${durationWords(now - j.since)}`
}

/** The lines shown, how many are left out, and where the rest is. */
export function jobListOf(agent: string, jobs: readonly AgentJob[]): { shown: AgentJob[]; more: number; boardHref: string } {
  return { shown: jobs.slice(0, JOB_LIST_MAX), more: Math.max(0, jobs.length - JOB_LIST_MAX), boardHref: botTabHref(agent, 'board') }
}
