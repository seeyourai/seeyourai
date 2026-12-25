// CLONES ON JOB RAILS, slice 4 (docs/design/clones-on-job-rails.md): a clone on this computer is a job in the job
// store (`<home>/jobs/<j-id>.json`) with the dials interactive, lifetime 'open' and trust 'brain', and a `clone`
// part. This file has the pure mapping between that record and the `Instance` the instance code, its routes and the
// dashboard speak, and a small reader that finds the clone jobs in the job store without re-reading every job each tick.
//
// The job service (job-files.ts) never claims, times out or heartbeats a clone job: the instance tick
// (instances/instances.ts) is what ends it. Old `<home>/instances/<id>.json` records are still read beside these.

import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { jobRecordIds } from './job-ids.ts'
import { isFinal, newJob, type Job, type JobClone, type JobStatus } from './job-store.ts'
import type { Instance } from './instance.ts'
import type { InstanceTool } from './instance-tool.ts'
import { LOCAL_WORKER } from '../lib/core/local-worker.ts'

/** The job store's folder (job-files.ts `jobsDir`, said again here so this file stays light for job-caller.ts). */
const jobsFolder = (home: string): string => join(home, 'jobs')
export const cloneJobFile = (home: string, jobId: string): string => join(jobsFolder(home), `${jobId}.json`)

/** Why a clone placed here is here (the job's `placed`). */
export const CLONE_PLACED = 'a clone works in the agent\'s own folder, which is on this computer'

/** A new clone job, running from the start: it is launched before it is saved, so there is no queued step. */
export function newCloneJob(o: { jobId: string; inst: Instance; prompt: string; /** The agent's lasting ID (job-store.ts `agentId`). */ agentId?: string }, now: number): Job {
  const i = o.inst
  const base = newJob({
    id: o.jobId, worker: LOCAL_WORKER, prompt: o.prompt, askedBy: i.agent, placed: CLONE_PLACED,
    ...(o.agentId ? { agentId: o.agentId } : {}),
    ...(i.tier ? { tier: i.tier } : {}), ...(i.model ? { model: i.model } : {}),
    ...(/^[0-9a-f]{7,64}$/.test(i.base) ? { brainBase: i.base } : {}),
    interactive: true, trust: 'brain', lifetime: 'open',
  }, now)
  const clone: JobClone = {
    id: i.id, task: i.task, ...(i.title ? { title: i.title } : {}), session: i.session, address: i.address, thread: i.thread,
    ...(i.tool ? { tool: i.tool } : {}), ...(i.forkSession ? { forkSession: i.forkSession } : {}), ...(i.startedOn ? { startedOn: i.startedOn } : {}), ...(i.sessionId ? { sessionId: i.sessionId } : {}),
    questions: i.questions.map(q => ({ ...q })), ...(i.card ? { card: { ...i.card } } : {}), ...(i.workKind ? { workKind: i.workKind } : {}),
    ...(i.continuedFrom ? { continuedFrom: i.continuedFrom } : {}),
    ...(i.claudeAccount ? { claudeAccount: { ...i.claudeAccount } } : {}),
  }
  // newJob writes the dials only when asked; a clone always says all three.
  return { ...base, interactive: true, trust: 'brain', lifetime: 'open', status: 'running', claimedAt: now, startedAt: now, beatAt: now, ...(i.claudeAccount ? { claudeAccount: i.claudeAccount.name } : {}), clone }
}

/** The clone as the instance code sees it, or null for a job that is not a clone. */
export function instanceOfJob(j: Job): Instance | null {
  const c = j.clone
  if (!c || !j.agent) return null
  return {
    id: c.id, agent: j.agent, task: c.task, ...(c.title ? { title: c.title } : {}), base: j.brainBase ?? 'unknown', created: j.createdAt,
    state: isFinal(j.status) ? 'ended' : 'running', lifetime: 'persistent',
    session: c.session, address: c.address, thread: c.thread,
    ...(c.forkSession ? { forkSession: c.forkSession } : {}),
    ...(c.startedOn ? { startedOn: c.startedOn } : {}),
    ...(c.restartedAs ? { restartedAs: c.restartedAs } : {}),
    ...(c.sessionId ? { sessionId: c.sessionId } : {}),
    ...(c.tool ? { tool: c.tool as InstanceTool } : {}),
    ...(j.tier ? { tier: j.tier } : {}), ...(j.model ? { model: j.model } : {}),
    ...(c.card ? { card: { ...c.card } } : {}),
    ...(c.workKind ? { workKind: c.workKind } : {}),
    ...(c.continuedFrom ? { continuedFrom: c.continuedFrom } : {}),
    ...(c.claudeAccount ? { claudeAccount: { ...c.claudeAccount } } : {}),
    questions: c.questions.map(q => ({ ...q })),
    ...(isFinal(j.status) ? { ended: j.endedAt ?? j.createdAt, endReason: j.reason ?? (j.outcome === 'blocked' ? 'done (blocked)' : j.status) } : {}),
    job: j.id,
  }
}

/** How a clone's end reason reads as a job status: its done call is done; a stall or a lost session failed; anything else was ended (cancelled). */
export function cloneEndStatus(reason: string): { status: JobStatus; blocked: boolean } {
  if (/^done\b/.test(reason)) return { status: 'done', blocked: /blocked/.test(reason) }
  if (/^stalled on\b|session is gone|did not start/.test(reason)) return { status: 'failed', blocked: false }
  return { status: 'cancelled', blocked: false }
}

/**
 * The job record after the instance code changed its clone: the parts the instance code owns (questions, card, the
 * end) are written over the record as it is on disk now, so a cancel the job service wrote meanwhile is kept.
 */
export function withInstance(cur: Job, i: Instance): Job {
  const c = cur.clone!
  let next: Job = { ...cur, clone: { ...c, ...(i.title ? { title: i.title } : {}), ...(i.sessionId ? { sessionId: i.sessionId } : {}), ...(i.restartedAs ? { restartedAs: i.restartedAs } : {}), questions: i.questions.map(q => ({ ...q })), ...(i.card ? { card: { ...i.card } } : {}) } }
  if (i.state === 'ended' && !isFinal(cur.status)) {
    const reason = i.endReason ?? 'ended'
    const { status, blocked } = cloneEndStatus(reason)
    const { jobKeyHash: _k, ...rest } = next
    next = { ...rest, status, endedAt: i.ended ?? cur.createdAt, reason, outcome: status === 'done' ? (blocked ? 'blocked' : 'done') : status === 'failed' ? 'failed' : 'interrupted' }
  }
  return next
}

/**
 * Finds the clone jobs in the job store. A job never becomes a clone after it is written, so each other job file is
 * read once and remembered; a finished clone's file is too; a running clone's file is read every time (it changes).
 */
export function cloneJobReader(home: string): () => Promise<Job[]> {
  const notClone = new Set<string>()
  // A finished clone's file no longer changes: it is kept as read.
  const finished = new Map<string, Job>()
  // The folder's names as last seen, and those of them that may be a clone: while the names are the same, only these are gone through.
  let seen: { ids: readonly string[]; maybe: string[] } | null = null
  return async () => {
    const out: Job[] = []
    const ids = await jobRecordIds(jobsFolder(home))
    if (seen?.ids !== ids) {
      const present = new Set(ids)
      for (const id of notClone) if (!present.has(id)) notClone.delete(id)
      for (const id of finished.keys()) if (!present.has(id)) finished.delete(id)
      seen = { ids, maybe: ids.filter(id => !notClone.has(id)) }
    }
    const mine = seen
    let others = false
    for (const id of mine.maybe) {
      const fin = finished.get(id)
      if (fin) { out.push(fin); continue }
      const j = await readFile(cloneJobFile(home, id), 'utf8').then(t => JSON.parse(t) as Job).catch(() => null)
      if (!j) continue
      if (j.clone && typeof j.clone.id === 'string') { out.push(j); if (isFinal(j.status)) finished.set(id, j) }
      else { notClone.add(id); others = true }
    }
    if (others) mine.maybe = mine.maybe.filter(id => !notClone.has(id))
    return out
  }
}

/** Every job record, finished ones remembered (their files no longer change). For reports that need a job's worker, whether or not it is a clone.
 * `since`: a record not written since then (a finished job's file is last written when it ends) is not read. */
export function allJobsReader(home: string, o: { since?: number } = {}): () => Promise<Job[]> {
  const finished = new Map<string, Job>()
  return async () => {
    const out: Job[] = []
    const ids = await jobRecordIds(jobsFolder(home))
    const present = new Set(ids)
    for (const id of ids) {
      const fin = finished.get(id)
      if (fin) { out.push(fin); continue }
      if (o.since !== undefined && ((await stat(cloneJobFile(home, id)).catch(() => null))?.mtimeMs ?? 0) < o.since) continue
      const j = await readFile(cloneJobFile(home, id), 'utf8').then(t => JSON.parse(t) as Job).catch(() => null)
      if (!j || typeof j.id !== 'string') continue
      out.push(j)
      if (isFinal(j.status)) finished.set(id, j)
    }
    for (const id of finished.keys()) if (!present.has(id)) finished.delete(id)
    return out
  }
}

interface KeptNumbers { jobs: Map<string, { ino: number; size: number; mtimeMs: number; job: Job }>; /** The look under way. */ turn: Promise<unknown> }
const records = new Map<string, KeptNumbers>()
/**
 * Every job record without its long parts (prompt, result, the done call's summary, the package's file list), for adding up what jobs
 * cost or which are open. Kept for the whole process and read again when a file is another one or its size or time changed (an end can still be delivered late), so a page
 * that asks every minute costs a stat per job. In the folder's order. The objects are shared: never change one.
 */
export function jobNumbers(home: string): Promise<Job[]> {
  const folder = jobsFolder(home)
  const k: KeptNumbers = records.get(folder) ?? { jobs: new Map(), turn: Promise.resolve() }
  records.set(folder, k)
  // One look at a time: a page asks for several reports at once, and each would read every record the first time.
  const look = k.turn.then(() => lookAtNumbers(folder, k.jobs))
  k.turn = look.catch(() => {})
  return look
}
async function lookAtNumbers(folder: string, kept: KeptNumbers['jobs']): Promise<Job[]> {
  const ids = await jobRecordIds(folder)
  const present = new Set(ids)
  for (const id of kept.keys()) if (!present.has(id)) kept.delete(id)
  for (const id of ids) {
    const st = await stat(join(folder, `${id}.json`)).catch(() => null)
    const had = kept.get(id)
    if (!st || (had && had.ino === st.ino && had.size === st.size && had.mtimeMs === st.mtimeMs)) continue
    const j = await readFile(join(folder, `${id}.json`), 'utf8').then(t => JSON.parse(t) as Job).catch(() => null)
    if (!j || typeof j.id !== 'string') continue
    const { result: _result, doneCall: _doneCall, package: _package, ...rest } = j
    kept.set(id, { ino: st.ino, size: st.size, mtimeMs: st.mtimeMs, job: { ...rest, prompt: '' } })
  }
  return ids.flatMap(id => kept.get(id)?.job ?? [])
}
