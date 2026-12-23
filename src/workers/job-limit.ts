// A job whose AI plan hit its limit while it ran (its worker says so in its end report, plan-limit.ts): it is queued again under the
// same id and card, with a new key, instead of ending failed. Pure: the decision, the record and the words. job-files.ts finish asks it.
//
// Never a loop: at most LIMIT_TIMES for one job, and never back onto a plan that refused it before that plan is back (job-store.ts
// planHolds; when no time is known, roomSeen). What may go on at all is job-lost.ts lostRefusal, as for a lost worker: a job that has
// begun to land never runs twice. Its commits have come back by then: they are set aside (`earlier`), and the next run starts afresh.

import { jobNameOf } from '../harness/which.ts'
import { localTime } from '../lib/core/dates.ts'
import { askedBefore, freshRun, lostRefusal, secondStartBrief } from './job-lost.ts'
import { dialsOf, KEPT_DAYS, MAX_QUEUE_TTL_MS, namedComputer, spanWords, type EarlierCommits, type Job } from './job-store.ts'
import { computerLabel } from '../lib/core/local-worker.ts'
import { cleanReset, type PlanLimit } from './plan-limit.ts'

/** How many times one job is queued again for this. */
export const LIMIT_TIMES = 2
/** With no reset time known, the meter must have been read at least this long after the refusal: one read around then may still say there was room. */
const METER_AFTER_MS = 15 * 60_000
/** A meter's reading older than this says nothing (ai-setup/credit.ts). */
const METER_MAX_AGE_MS = 15 * 60_000

/** Does this end report say that the job's plan hit a limit? Only a one-shot Claude Code job on a plan has one. The time is checked here too: the worker's word is not enough. */
export function limitReport(job: Job, body: { status?: unknown; planLimit?: unknown }, now: number): PlanLimit | null {
  if (body.status !== 'failed' || !body.planLimit || typeof body.planLimit !== 'object') return null
  if (job.status !== 'claimed' && job.status !== 'running') return null
  if ((job.harness ?? 'claude') !== 'claude' || job.clone || dialsOf(job).lifetime === 'open') return null
  const resetsAt = cleanReset((body.planLimit as { resetsAt?: unknown }).resetsAt, now)
  return resetsAt === undefined ? {} : { resetsAt }
}

/** Why it is not queued again by itself; null when it is. */
export function limitRefusal(job: Job, now: number): string | null {
  if ((job.interrupted?.limit?.times ?? 0) >= LIMIT_TIMES) return `its plan hit its limit ${LIMIT_TIMES} times before`
  // Its commits came just before this report, as they always do: they are set aside, and no reason.
  const { bundle: _b, ...rest } = job
  return lostRefusal(rest, now, true) // its package is made good again when it is taken (job-files.ts claimNext)
}

/** Its commits, as they are kept: the run they are from, and what `job fetch --run` needs. Null when it sent none. */
export function setAside(job: Job): EarlierCommits | null {
  const b = job.bundle
  return b ? { run: (job.earlier?.at(-1)?.run ?? 0) + 1, worker: job.worker, at: b.at, commits: b.commits, bytes: b.bytes, sha256: b.sha256 } : null
}

/** The job, waiting again. `account`: the Claude account that refused, when that computer has more than one. The rest as for queueLost (job-lost.ts). */
export function queueLimited(job: Job, now: number, limit: PlanLimit, o: { unread: number; account?: string; commitsLost?: boolean; trusted?: string }): Job {
  const { job: fresh, gone } = freshRun(job, now, o.unread)
  const { bundle: _b, ...rest } = fresh
  const was = job.interrupted?.limit
  const aside = setAside(job)
  return {
    ...rest, ...(aside ? { earlier: [...(job.earlier ?? []), aside] } : {}),
    interrupted: {
      at: now, limit: {
        worker: job.worker, at: now, times: (was?.times ?? 0) + 1, most: now + MAX_QUEUE_TTL_MS,
        holds: [...(was?.holds ?? []).filter(h => h.worker !== job.worker), { worker: job.worker, at: now, ...(limit.resetsAt === undefined ? {} : { until: limit.resetsAt }), ...(o.account ? { account: o.account } : {}) }],
        ...(gone ? { gone } : {}), ...(aside ? { commits: aside.commits } : {}), ...(o.commitsLost ? { commitsLost: true as const } : {}),
        ...(o.trusted ? { trusted: true as const, enrollment: o.trusted } : {}),
      },
    },
  }
}

/** The plan of `worker` has room again (its meter says so, or another account is used there now): the job may start there. The same object when it was not held there. */
export function roomAgain(job: Job, worker: string, now: number): Job {
  const limit = job.interrupted?.limit
  if (job.status !== 'queued' || !limit?.holds.some(h => h.worker === worker)) return job
  return { ...job, interrupted: { ...job.interrupted!, limit: { ...limit, holds: limit.holds.filter(h => h.worker !== worker) }, at: now } }
}

type Meter = { readAt: string; tools: readonly { id: string; usage: readonly { remainingPct: number; resetsAt: string | null }[] | null }[] } | null | undefined

/** Does the meter there show room in every window, in a reading that is fresh and was made well after the refusal? Not known is no. */
export function roomSeen(setup: Meter, refusedAt: number, now: number): boolean {
  const read = Date.parse(setup?.readAt ?? '')
  if (!(read >= refusedAt + METER_AFTER_MS && now - read <= METER_MAX_AGE_MS)) return false
  const usage = setup!.tools.find(t => jobNameOf(t.id) === 'claude')?.usage
  // Which window refused is not known, one for a single model perhaps: so all of them.
  return !!usage?.length && usage.every(w => w.remainingPct > 0 || Date.parse(w.resetsAt ?? '') <= now)
}

const count = (n: number, what: string): string => `${n} ${what}${n === 1 ? '' : 's'}`

/** Where and when it goes on, in full. */
function goesOn(job: Job): string {
  const { holds, most, worker, at } = job.interrupted!.limit!
  const until = holds.find(h => h.worker === worker)?.until
  const back = until === undefined ? 'its tool did not say when the plan is back, so it waits until the meter there shows room'
    : until >= most ? `its plan is back only at ${localTime(until)}`
    : `its plan is back at ${localTime(until)}`
  const end = `It waits until ${localTime(most)} at most (${spanWords(most - at)}), and ends failed if it has not started by then.`
  return namedComputer(job) ? `It was started for ${computerLabel(worker)} by name, so it waits for that computer: ${back}. ${end}`
    : `It starts on the first computer that fits and has room on another plan, or on ${computerLabel(worker)}: ${back}. ${end}`
}

/** The line on its card and in its log. */
export function limitNote(job: Job): string {
  const l = job.interrupted!.limit!
  return `The AI plan of ${computerLabel(l.worker)} hit its limit at ${localTime(l.at)}. The job has not failed: it is queued again (${l.times} of at most ${LIMIT_TIMES} times) and starts from the beginning. ${goesOn(job)}`
}

/** What the agent is mailed when its job waits. Its real end is mailed as always. `commitsLost`: what its worker said of commits that could not be sent. */
export function limitMail(job: Job, commitsLost?: string): string[] {
  const l = job.interrupted!.limit!
  const kept = l.commits ? job.earlier?.at(-1) : undefined
  return [
    `The AI plan of ${computerLabel(l.worker)} hit its limit at ${localTime(l.at)}, while it ran this job. The job has not failed: it is queued again by itself (${l.times} of at most ${LIMIT_TIMES} times), and starts from the beginning.`,
    '',
    goesOn(job),
    ...(kept ? [`The ${count(kept.commits, 'commit')} it had made ${kept.commits === 1 ? 'is' : 'are'} kept here: ${earlierCommand(job.id, kept.run)}. The next run does not have them. What it had not committed is gone.`]
      : commitsLost ? [`Its commits did not come back. Its worker said: ${JSON.stringify(commitsLost)}`]
      : job.repo ? ['It had sent no commits back; what it had not committed is gone.'] : []),
    ...(l.gone ? [`${count(l.gone, 'message')} you sent it while it ran went to that run only: say again what still counts (seeyourai job say ${job.id} "...").`] : []),
    '',
    `You get the usual mail when it ends. Where it is now: seeyourai job status ${job.id}`,
  ]
}

export const earlierCommand = (id: string, run: number): string => `seeyourai job fetch ${id} --run ${run}`
/** One line for each run whose commits were set aside. */
export const earlierLines = (job: Pick<Job, 'id' | 'earlier'>): string[] =>
  (job.earlier ?? []).map(e => `${count(e.commits, 'commit')} from run ${e.run}, before its plan hit its limit: ${earlierCommand(job.id, e.run)}`)

/** What stands before the task of the next run. Only our own words and the names the owner gave: nothing its tool or its worker said, the time neither. */
function limitBrief(job: Pick<Job, 'questions' | 'interrupted' | 'repo'>): string {
  const l = job.interrupted!.limit!
  return [
    `THIS IS A NEW START OF THE SAME TASK: the AI plan of the computer that worked on it (${l.worker}) reached its limit before it was done.`,
    '- Nothing of that earlier work is here, no file and no commit: begin from the start.',
    ...(l.commits ? [`- That run had made ${count(l.commits, 'commit')}. The agent that asked can get at ${l.commits === 1 ? 'it' : 'them'}, you cannot: do the work again, and do not say that ${l.commits === 1 ? 'it is' : 'they are'} in your result.`]
      : l.commitsLost ? [`- That run's commits could not be sent back. They may still be on ${l.worker} for ${KEPT_DAYS} days, where you cannot get at them: do the work again.`]
      : job.repo ? ['- That run sent no commits back.'] : []),
    '- What it did outside its folder may be done already (a card note, a link, a proposal, a request to a server): look first, and do not do it twice.',
    ...(l.gone ? [`- ${count(l.gone, 'message')} sent to that run did not come along. If the task leaves something open, ask what they said.`] : []),
    ...askedBefore(job, !!l.trusted),
  ].join('\n')
}

/** What stands before the task of a job that starts from the beginning again, whatever for; null for any other. */
export const startsOverBrief = (job: Pick<Job, 'questions' | 'interrupted' | 'repo'>): string | null =>
  job.interrupted?.lost ? secondStartBrief(job) : job.interrupted?.limit ? limitBrief(job) : null
