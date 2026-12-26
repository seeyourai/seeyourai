// Giving work to another place: jobs, the computers that run them (workers), and what a worker needs to run a copy
// of an agent (the `instance` pieces; the people-facing side of copies is src/instances). Every other piece uses this
// file only (tests/layers.test.ts). The routes, commands and services that run all this are in app.ts, for the
// program that puts the pieces together; what the dashboard's pages may use without Node is in view.ts.
//
//   const jobs = jobsAt(home)                     // this computer's job records
//   for (const j of await jobs.reader({ since })()) if (isFinal(j)) ...   // every record; a clone's are jobs.clones()()
//   const workers = workersAt(home)
//   await workers.list()                          // the enrolled computers, [] when the file cannot be read
//   await workers.away('demo-host', Date.now())   // why a computer cannot take a job now, or null when it can
//   const verdict = pickPlacement(request, candidates)   // which computer a job runs on, and why
//
// A job is a record in <home>/jobs; a worker is a computer that took the owner's invite. Nothing here starts a job: that
// is POST /api/jobs (job-routes.ts, in app.ts), so every start goes through the same checks.

import { enrolledIn } from './enrolled.ts'
import { authDir } from '../access/index.ts'
import { defaultHarnessHome } from '../lib/core/harness-home.ts'
import { allJobsReader, cloneJobReader, jobNumbers } from './clone-jobs.ts'
import { jobsDir } from './job-files.ts'
import { LOCAL_WORKER } from './local-jobs.ts'
import { readCachedWorkerInfo } from './worker-commands.ts'
import { cloudWorkerName, loadCloudAccounts, planEmail } from './cloud/accounts.ts'
import { workerLines } from './worker-list.ts'

/** This computer's job records. */
export function jobsAt(home: string) {
  return {
    /** The folder the records are in. */
    dir: jobsDir(home),
    /** A reader of every job record, finished ones remembered. `since`: a record not written since then is not read. */
    reader: (o: { since?: number } = {}) => allJobsReader(home, o),
    /** A reader of the clones' job records only. */
    clones: () => cloneJobReader(home),
    /** Every job record without its long parts (prompt, result, done call, package), for adding up costs; only what changed is read again. */
    numbers: () => jobNumbers(home),
  }
}

/** The computers that run this computer's jobs. */
export function workersAt(home: string = defaultHarnessHome(), authFolder: string = authDir(home)) {
  const { file, list } = enrolledIn(authFolder)
  return {
    /** The enrolled computers and the invites still open, or null when the file cannot be read. */
    file,
    /** The enrolled computers, [] when the file cannot be read. */
    list,
    /** Each computer's Claude accounts as it last reported them, and when; one that reported none (an older release, or never) is left out. */
    claudeAccounts: async () => (await Promise.all((await list()).map(async w => {
      const { info, savedAt } = await readCachedWorkerInfo(home, w.name, w.tokenHash) ?? {}
      return info?.claudeAccounts ? [{ computer: w.name, next: info.claudeNext ?? false, accounts: info.claudeAccounts, at: savedAt ?? 0 }] : []
    }))).flat(),
    /** The Claude cloud accounts that take new jobs (on, with a repo switched on), each with the email of its plan when its label is one. The email is for a comparison: never pass it on. */
    cloudPlans: async (): Promise<{ computer: string; email: string | null }[]> => (await loadCloudAccounts(authFolder) ?? [])
      .filter(a => !a.off && a.routines.some(r => !r.off))
      .map(a => ({ computer: cloudWorkerName(a.name), email: planEmail(a) })),
    /** Why a job cannot go to this computer now (not enrolled, not connected), or null when it can. This computer's own runner is always there. */
    away: async (worker: string, now: number): Promise<string | null> => {
      if (worker === LOCAL_WORKER) return null
      const w = (await file())?.workers.find(x => x.name === worker)
      if (!w) return `${worker} is not a computer of this one any more`
      const line = (await workerLines(home, [w], now).catch(() => null))?.get(worker)
      return line?.connected ? null : `${worker} is not connected now`
    },
  }
}

export { inProgressLane } from './card-where.ts'
export { type BrainLookup, lookupAgentOf, lookupLog, runLookup } from './brain-lookup.ts'
export { cloneJobFile, instanceOfJob, newCloneJob, withInstance } from './clone-jobs.ts'
export { onOutsideInput } from './trusted-computers.ts'
export { stopHookSettings } from './clone-reply.ts'
export { AGENT_NAME_OK, FORK_ID_RE, INSTANCE_ID_RE, type Instance, MAX_RUNNING_PER_AGENT, TASK_MAX, TYPED_MAX, cloneMcpConfig, instanceAddress, instanceArgs, instanceEnv, instanceHeader, instanceKickoff, instanceSession, typedMessage } from './instance.ts'
export { checkRename, cloneSandboxLine, cloneStartedLine, cloneTitle, isCloneStartedText } from './instance-title.ts'
export { INSTANCE_TOOL_LABEL, INSTANCE_TOOL_NAMES, type InstanceTool, agentTool, otherToolArgs, otherToolEnv, parseInstanceTool, toolRefusal } from './instance-tool.ts'
export { commitsReadyLine } from './job-bundle.ts'
export { type InstanceCallerDeps, callerInstance, callerIsInstance, callerIsJob } from './job-caller.ts'
export { NOTE_EVERY_MS } from './job-card.ts'
export { type JobCliDeps, Stop, client, flags } from './job-client.ts'
export { toolServerCommand } from './job-command.ts'
export { type JobService, newJobId } from './job-files.ts'
export { readOwnerLimits } from './job-limits.ts'
export { type JobMail, createJobMail } from './job-mail.ts'
export { RUNNER_CHOICES, isRunnerChoice, jobLimits } from './job-runner.ts'
export { guardedCheckArgv } from './job-sandbox.ts'
export { type SandboxState, sandboxStateLine } from './job-sandbox-apparmor.ts'
export { type Job, type JobStatus, isFinal } from './job-store.ts'
export { waitingWords } from './job-wait-words.ts'
export { TOOL_LIMITS, type ToolResult, cloneMail, cloneMailRefusal, parseToolCall, proposalMail, quoted, settledBy } from './job-tools.ts'
export { maskWhole } from './terminal-feed.ts'
export { answerHoldsSecret, asksForSecret, SECRET_NOT_SENT, secretReminder, SecretTextError } from './secret-ask.ts'
export { createTmuxLauncher } from './launcher.ts'
export { LOCAL_WORKER, loadLocalJobs } from './local-jobs.ts'
export { TIER_ROUTES, parseTier, readTierRoutes, unknownTierText } from './model-tiers.ts'
export { fetchOfficialCommit } from './official-release.ts'
export { relatedCardsOf } from './package-cards.ts'
export { type Placement, pickPlacement } from './placement.ts'
export { accountSignals, creditOf, lowCreditOf, signedOutOf } from './placement-signals.ts'
export { planNotices } from './plan-notice.ts'
export { type RecentChat, countFlag, parseContextFrom, recentChatSecret, recentChatText, selectRecentChat } from './recent-chat.ts'
export { gatherRecentMessages, messagesLine, stateFor } from './recent-messages.ts'
export { validateRepoRef, validateRepoUrl } from './repo.ts'
export { type RunRecordJob, runnerOf } from './run-record.ts'
export { bridgeRunner } from './tool-bridge.ts'
export { DAY_FROM, type QueueRun, type QueueStatus, parseQueueOptions, planWords, windowWords } from './work-queue.ts'
export { DEFAULT_STOP_AT_PLAN, type QueueAccess } from './work-queue-defaults.ts'
export { type WorkerVerifier } from './worker-auth.ts'
export { isEnrollCall, isWorkerPath } from './enrolled.ts'
export { workerLines } from './worker-list.ts'
export { WORKER_NAME_RE, loadWorkers } from './worker-tokens.ts'
