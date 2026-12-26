// (A job whose worker went away on another computer: job-lost.ts; one whose AI plan hit its limit or whose sign-in was refused: job-limit.ts. The same rule and record.)
//
// A job on this computer whose dashboard stopped while it ran (`seeyourai daemon restart`, an update, a crash). The next start
// (local-jobs-service.ts) moves its folder to `.kept` and asks here what becomes of the job: it goes on once, by itself, or it
// ends with the true reason. Pure: the words and the decision.
//
// What a second start repeats, tool by tool: `mail` is refused to a job; `ask`, `note`, `link` and `propose` are read by the agent,
// which can see one twice; a `helper` only reads, and is counted on the job's record. `land` puts a change on the main branch: a job
// that called it never starts again. Nor does one that was given hosts to act on, or that somebody started on an API key, which has a cap.
//
// A job on a trusted computer may reach any public host over HTTPS without being given one, and it does go on. That is on purpose:
// its brief warns it not to do twice what it did outside its folder (interruptedBrief).

import { isFinal, queueWaitMs, type Job } from './job-store.ts'
import { offKey, startedOnKey, wasOnKey } from './job-payer.ts'
import { PACKAGE_TTL_MS } from '../link/package-names.ts'

export const RESTARTED = 'the dashboard on this computer restarted while it ran'

/** Where a job that goes on finds what it had: a folder in its new one that git ignores, with the old folder in `checkout`. */
export const BEFORE_DIR_NAME = '.seeyourai-before'

/** Why an interrupted job is not started again by itself; null when it is. Open network on a trusted computer is no reason (see the top). */
export function goOnRefusal(job: Job, now: number, /** Its package is made good again when it is taken. */ renewed = false): string | null {
  if (isFinal(job.status) || job.status === 'queued') return `it is ${job.status}`
  // Queued again for its plan's limit or its sign-in is counted apart (job-limit.ts).
  if (job.interrupted && (job.interrupted.lost || !job.interrupted.limit)) return 'it was interrupted once before'
  if (job.cancelRequested) return 'it was asked to stop'
  if (job.doneCall) return 'it had called done'
  if (job.instance || job.clone) return 'a copy of an agent is not a one-shot job'
  if (job.land) return 'it had started to land its change'
  if (job.bundle || job.files?.length) return 'it was already sending its work back'
  if (job.allowHosts?.length) return 'it was given network hosts, and what it did there must not happen twice'
  // One the system moved to a key starts again on the accounts alone (job-limit.ts mayHaveKey).
  if (startedOnKey(job)) return 'it is billed to an API key, and a second start would spend its cap again'
  if (job.takeOver || job.pausedMs) return 'its owner had taken it over, and what they told it is gone'
  if (job.package && !renewed && now - (job.packageAt ?? job.createdAt) > Math.max(PACKAGE_TTL_MS, queueWaitMs(job))) return 'its agent package is too old'
  return null
}

/** The interrupted job, waiting again on this computer: nothing of its first attempt's claim is kept. A question nobody answered is closed, so that a later answer goes to the one it asks now. */
export function queueAgain(job: Job, now: number): Job {
  const { mainNote: _mn, jobKeyHash: _k, claimedBy: _c, claimedAt: _a, startedAt: _s, beatAt: _b, steerable: _st, lateOk: _l, heldAt: _h, terminal: _te, stopCommand: _sc, takeable: _ta, turnDone: _td, away: _aw, ...rest } = offKey(job)
  return {
    ...rest, status: 'queued', seq: 0, interrupted: { at: now, ...(wasOnKey(job) ? { onKey: true as const } : {}) },
    ...(job.questions ? { questions: job.questions.map(q => (q.answer === undefined ? { ...q, answer: '(not answered before the job was interrupted)', answeredAt: now, answeredBy: 'the dashboard' } : q)) } : {}),
  }
}

/** What a job is told of its earlier folder, when it was handed over (workspace.ts takeBefore). */
export function beforeLine(job: Pick<Job, 'repo'>): string {
  const at = `${BEFORE_DIR_NAME}/checkout`
  return job.repo ? `- Your earlier checkout, with your commits and the files you had not committed, is in ${at} (git ignores it, and it does not come back with your result). This checkout is a new one. Bring over what is good: \`git fetch ./${at} HEAD\`, then \`git merge --ff-only FETCH_HEAD\` or \`git cherry-pick\`, and copy the changed files.`
    : `- Your earlier folder, with the files you had made, is in ${at}. Copy over what is good.`
}

/** What stands before the task of a job that goes on. `kept`: its earlier folder is there. */
export function interruptedBrief(job: Pick<Job, 'questions' | 'repo'>, kept: boolean): string {
  return [
    `YOU WERE INTERRUPTED: ${RESTARTED.replace('it ran', 'you worked on this task')}. This is a second and last start of the same task. Look at what is there before you do anything.`,
    kept ? beforeLine(job) : '- Nothing of your earlier folder is left: begin from the start.',
    '- What you did outside your folder may be done already (a card note, a link, a proposal, a reviewer, a request to a server): do not do it twice.',
    ...(job.questions ?? []).map(q => `- You asked: ${JSON.stringify(q.text)} The answer: ${JSON.stringify(q.answer ?? '')}`),
  ].join('\n')
}
