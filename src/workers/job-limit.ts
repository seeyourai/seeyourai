// A job whose AI plan hit its limit while it ran, or whose sign-in was refused (its worker says so in its end report, plan-limit.ts): it
// is queued again under the same id and card, with a new key, instead of ending failed. Pure: the decision, the record and the words.
// job-files.ts finish asks it.
//
// Never a loop: at most LIMIT_TIMES for one job, both ends counted together, and never back onto a plan that refused it before that plan
// is back, or a sign-in before its computer says it is signed in (job-store.ts planHolds; when no time is known, roomSeen and signInSeen).
// What may go on at all is job-lost.ts lostRefusal, as for a lost worker: a job that has begun to land never runs twice. Its commits have
// come back by then: they are set aside (`earlier`), and the next run starts afresh.

import { SIGN_IN_COMMAND } from '../ai-setup/view.ts'
import { jobNameOf } from '../harness/which.ts'
import { localTime } from '../lib/core/dates.ts'
import { askedBefore, freshRun, lostRefusal, secondStartBrief } from './job-lost.ts'
import { dialsOf, KEPT_DAYS, MAX_QUEUE_TTL_MS, namedComputer, spanWords, type EarlierCommits, type Job, type JobLimited } from './job-store.ts'
import { computerLabel } from '../lib/core/local-worker.ts'
import { type MayKey, offKey } from './job-payer.ts'
import { goOnRefusal } from './job-restart.ts'
import { cleanReset, type PlanLimit } from './plan-limit.ts'

/** How many times one job is queued again for this. */
export const LIMIT_TIMES = 2
/** With no reset time known, the setup there must have been read at least this long after the refusal: one read around then may still say there was room, or a sign-in. */
const METER_AFTER_MS = 15 * 60_000
/** A meter's reading older than this says nothing (ai-setup/credit.ts). */
const METER_MAX_AGE_MS = 15 * 60_000

/** Does this end report say that the job's plan hit a limit, or that its sign-in was refused? Only a one-shot Claude Code job on a plan has one. The time is checked here too: the worker's word is not enough. */
export function limitReport(job: Job, body: { status?: unknown; planLimit?: unknown; signInRefused?: unknown }, now: number): PlanLimit | null {
  const signIn = body.signInRefused === true
  if (body.status !== 'failed' || (!signIn && (!body.planLimit || typeof body.planLimit !== 'object'))) return null
  if (job.status !== 'claimed' && job.status !== 'running') return null
  if ((job.harness ?? 'claude') !== 'claude' || job.clone || dialsOf(job).lifetime === 'open') return null
  if (signIn) return { signIn: true }
  const resetsAt = cleanReset((body.planLimit as { resetsAt?: unknown }).resetsAt, now)
  return resetsAt === undefined ? {} : { resetsAt }
}

/** Why it is not queued again by itself; null when it is. */
export function limitRefusal(job: Job, now: number, how?: PlanLimit): string | null {
  const was = job.interrupted?.limit
  if (how?.key) { if (job.interrupted?.onKey) return 'its run on an API key was stopped once before' }
  else if (was && was.times >= LIMIT_TIMES) {
    return !was.signIns ? `its plan hit its limit ${LIMIT_TIMES} times before`
      : was.signIns >= was.times ? `the sign-in it ran on had expired ${LIMIT_TIMES} times before`
      : `it was queued again ${LIMIT_TIMES} times before, for a plan at its limit and for an expired sign-in`
  }
  // Its commits came just before this report, as they always do: they are set aside, and no reason.
  const { bundle: _b, ...rest } = offKey(job)
  // Its package is made good again when it is taken (job-files.ts claimNext). A reviewer whose key stopped goes on too: the job that waits for it still does.
  if (!how?.key) return lostRefusal(rest, now, true)
  // Files it left come before the report too, also of a run that failed: they go with that run (job-files.ts queueLimitedJob).
  const { files: _f, ...without } = rest
  return goOnRefusal(without, now, true)
}

/**
 * Whose keys may pay for this waiting job? Null: none, only the accounts. A key's run may stop where one on the plan does not (its cap, an
 * error of the API), so a key goes only to a job that would then start again: not one that had its run on a key, that was given hosts, or
 * that was started again once before. Nor one that was sent a message while it waited: only a run on an account reads those.
 */
export const mayHaveKey = (job: Job): MayKey['by'] | null =>
  job.mayKey && !job.said && !limitRefusal({ ...job, status: 'running' }, 0, { key: 'cap' }) ? job.mayKey.by : null

/** Its commits, as they are kept: the run they are from, how it ended, and what `job fetch --run` needs. Null when it sent none. */
export function setAside(job: Job, limit: PlanLimit): EarlierCommits | null {
  const b = job.bundle
  return b ? { run: (job.earlier?.at(-1)?.run ?? 0) + 1, worker: job.worker, at: b.at, commits: b.commits, bytes: b.bytes, sha256: b.sha256, ...(limit.signIn ? { signIn: true as const } : limit.key ? { key: true as const } : {}) } : null
}

/** The job, waiting again. `account`, `accountId`: the Claude account that refused, when that computer has more than one. The rest as for queueLost (job-lost.ts). */
export function queueLimited(job: Job, now: number, limit: PlanLimit, o: { unread: number; account?: string; accountId?: string; commitsLost?: boolean; trusted?: string }): Job {
  const { job: fresh, gone } = freshRun(job, now, o.unread)
  const { bundle: _b, files: _f, ...rest } = fresh
  const was = job.interrupted?.limit
  const aside = setAside(job, limit)
  const signIns = (was?.signIns ?? 0) + (limit.signIn ? 1 : 0)
  return {
    ...rest, ...(aside ? { earlier: [...(job.earlier ?? []), aside] } : {}),
    interrupted: {
      ...rest.interrupted!, limit: {
        worker: job.worker, at: now, times: (was?.times ?? 0) + (limit.key ? 0 : 1), ...(limit.key ? { key: limit.key } : {}), ...(limit.key || was?.keys ? { keys: (was?.keys ?? 0) + (limit.key ? 1 : 0) } : {}), ...(limit.signIn ? { signIn: true as const } : {}), ...(signIns ? { signIns } : {}), most: now + MAX_QUEUE_TTL_MS,
        holds: limit.key ? was?.holds ?? [] : [...(was?.holds ?? []).filter(h => h.worker !== job.worker), { worker: job.worker, at: now, ...(limit.signIn ? { signIn: true as const } : limit.resetsAt === undefined ? {} : { until: limit.resetsAt }), ...(o.account ? { account: o.account } : {}), ...(o.accountId ? { accountId: o.accountId } : {}) }],
        ...(gone ? { gone } : {}), ...(aside ? { commits: aside.commits } : {}), ...(o.commitsLost ? { commitsLost: true as const } : {}),
        ...(o.trusted ? { trusted: true as const, enrollment: o.trusted } : {}),
      },
    },
  }
}

/** The plan of `worker` has room again, or it is signed in again (its setup says so, or another account is used there now): the job may start there. The same object when it was not held there. */
export function roomAgain(job: Job, worker: string, now: number): Job {
  const limit = job.interrupted?.limit
  if (job.status !== 'queued' || !limit?.holds.some(h => h.worker === worker)) return job
  return { ...job, interrupted: { ...job.interrupted!, limit: { ...limit, holds: limit.holds.filter(h => h.worker !== worker) }, at: now } }
}

type Meter = { readAt: string; tools: readonly { id: string; signedIn?: unknown; usage: readonly { remainingPct: number; resetsAt: string | null }[] | null }[] } | null | undefined

/** Does the meter there show room in every window, in a reading that is fresh and was made well after the refusal? Not known is no. */
export function roomSeen(setup: Meter, refusedAt: number, now: number): boolean {
  const read = Date.parse(setup?.readAt ?? '')
  if (!(read >= refusedAt + METER_AFTER_MS && now - read <= METER_MAX_AGE_MS)) return false
  const usage = setup!.tools.find(t => jobNameOf(t.id) === 'claude')?.usage
  // Which window refused is not known, one for a single model perhaps: so all of them.
  return !!usage?.length && usage.every(w => w.remainingPct > 0 || Date.parse(w.resetsAt ?? '') <= now)
}

/**
 * Does that computer say that Claude Code is signed in, in a fresh reading? `after`: made well after this refusal. An unknown state is no.
 * It may say so of a sign-in that is refused: Claude Code only knows that it has one. `proven`: its meter was read too, which takes one that works.
 */
export function signInSeen(setup: Meter, now: number, o: { after?: number; proven?: boolean } = {}): boolean {
  const read = Date.parse(setup?.readAt ?? '')
  if (!(read >= (o.after === undefined ? 0 : o.after + METER_AFTER_MS) && now - read <= METER_MAX_AGE_MS)) return false
  const tool = setup!.tools.find(t => jobNameOf(t.id) === 'claude')
  return !!tool?.signedIn && typeof tool.signedIn === 'object' && (!o.proven || !!tool.usage?.length)
}

/** Has it one start by itself left? That one is not spent on a sign-in that is only said to be there. */
export const lastStart = (job: Pick<Job, 'interrupted'>): boolean => (job.interrupted?.limit?.times ?? 0) >= LIMIT_TIMES

/** Which time this is, for one stopped by its plan or sign-in. */
const countWords = (l: JobLimited): string => l.key ? '' : ` (${l.times} of at most ${LIMIT_TIMES} times)`
const count = (n: number, what: string): string => `${n} ${what}${n === 1 ? '' : 's'}`

/** Where and when it goes on, in full. */
function goesOn(job: Job): string {
  const { holds, most, worker, at, key } = job.interrupted!.limit!
  if (key) return `It goes on with a Claude account that has room, on no API key any more, and ends failed if it has not started by ${localTime(most)} (${spanWords(most - at)}).`
  const hold = holds.find(h => h.worker === worker)
  const until = hold?.until
  const back = until === undefined ? 'its tool did not say when the plan is back, so it waits until the meter there shows room'
    : until >= most ? `its plan is back only at ${localTime(until)}`
    : `its plan is back at ${localTime(until)}`
  const end = `It waits until ${localTime(most)} at most (${spanWords(most - at)}), and ends failed if it has not started by then.`
  if (hold?.signIn) {
    const there = computerLabel(worker)
    return `${namedComputer(job) ? `It was started for ${there} by name, so it goes on when Claude Code is signed in there again` : `It starts on the first computer that fits, has room and is signed in, or on ${there} when Claude Code is signed in there again`}. ${end}\n`
      + `The owner has to sign in there${hold.account ? ` (the Claude account called ${hold.account})` : ''}: seeyourai cannot do it. At that computer: ${hold.account ? `seeyourai worker claude login ${hold.account}, or ` : ''}${SIGN_IN_COMMAND}${hold.account ? " for the computer's own account" : ''}.`
  }
  return namedComputer(job) ? `It was started for ${computerLabel(worker)} by name, so it waits for that computer: ${back}. ${end}`
    : `It starts on the first computer that fits and has room on another plan, or on ${computerLabel(worker)}: ${back}. ${end}`
}

/** What stopped it, as a sentence begins. */
const stoppedBy = (l: JobLimited): string => l.key === 'cap' ? `It ran on an API key and reached what one job may use there, at ${localTime(l.at)}` : l.key ? `${l.key === 'credit' ? 'The API key it ran on had no credit left' : l.key === 'wrong' ? 'The API key it ran on was refused by Anthropic as a wrong key' : 'Its run on an API key ended on an error from Anthropic'} at ${localTime(l.at)}` : l.signIn ? `The sign-in on ${computerLabel(l.worker)} had expired at ${localTime(l.at)}` : `The AI plan of ${computerLabel(l.worker)} hit its limit at ${localTime(l.at)}`

/** The line on its card and in its log. */
export function limitNote(job: Job): string {
  const l = job.interrupted!.limit!
  return `${stoppedBy(l)}. The job has not failed: it is queued again${countWords(l)} and starts from the beginning. ${goesOn(job).replace('\n', ' ')}`
}

/** What the agent is mailed when its job waits. Its real end is mailed as always. `commitsLost`: what its worker said of commits that could not be sent. `files`: how many it had sent. */
export function limitMail(job: Job, commitsLost?: string, files = 0): string[] {
  const l = job.interrupted!.limit!
  const kept = l.commits ? job.earlier?.at(-1) : undefined
  return [
    `${stoppedBy(l)}, while it ran this job. The job has not failed: it is queued again by itself${countWords(l)}, and starts from the beginning.`,
    '',
    goesOn(job),
    ...(kept ? [`The ${count(kept.commits, 'commit')} it had made ${kept.commits === 1 ? 'is' : 'are'} kept here: ${earlierCommand(job.id, kept.run)}. The next run does not have them. What it had not committed is gone.`]
      : commitsLost ? [`Its commits did not come back. Its worker said: ${JSON.stringify(commitsLost)}`]
      : job.repo ? ['It had sent no commits back; what it had not committed is gone.'] : []),
    ...(files ? [`The ${count(files, 'file')} it had sent back ${files === 1 ? 'is' : 'are'} gone with that run: the next one sends its own.`] : []),
    ...(l.gone ? [`${count(l.gone, 'message')} you sent it while it ran went to that run only: say again what still counts (seeyourai job say ${job.id} "...").`] : []),
    '',
    `You get the usual mail when it ends. Where it is now: seeyourai job status ${job.id}`,
  ]
}

/** How the run of commits that were set aside ended. */
export const endWords = (e: { signIn?: true; lost?: true; key?: true }): string => e.lost ? 'its worker was lost' : e.key ? 'its run on an API key was stopped' : e.signIn ? 'its sign-in had expired' : 'its plan hit its limit'
export const earlierCommand = (id: string, run: number): string => `seeyourai job fetch ${id} --run ${run}`
/** One line for each run whose commits were set aside. */
export const earlierLines = (job: Pick<Job, 'id' | 'earlier'>): string[] =>
  (job.earlier ?? []).map(e => `${count(e.commits, 'commit')} from run ${e.run}, before ${endWords(e)}: ${earlierCommand(job.id, e.run)}`)

/** What stands before the task of the next run. Only our own words and the names the owner gave: nothing its tool or its worker said, the time neither. */
function limitBrief(job: Pick<Job, 'questions' | 'interrupted' | 'repo'>): string {
  const l = job.interrupted!.limit!
  return [
    `THIS IS A NEW START OF THE SAME TASK: ${l.key === 'cap' ? 'its run on an API key reached the cap of one job' : l.key ? 'its run on an API key ended on an error of the API' : l.signIn ? `the AI tool on the computer that worked on it (${l.worker}) was no longer signed in` : `the AI plan of the computer that worked on it (${l.worker}) reached its limit`} before it was done.`,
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
