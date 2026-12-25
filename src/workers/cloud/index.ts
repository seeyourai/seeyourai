// Claude cloud accounts as computers that run jobs: what the rest of the job pieces use. The runner is started by the daemon
// (workers/app.ts), the owner's changes are routes.ts, and what a page may use without Node is view.ts.
//
//   const accounts = await loadCloudAccounts(authFolder)        // from here on computerLabel says their labels
//   const rows = await cloudRows({ home, authFolder }, jobs, owner)   // each as a computer: jobs that run, its limit, sessions to clear
//   const may = cloudStartCheck(account, ask)                   // may a job like this run there, when it is made
//   const why = await sessionRefusal(place, job, words)         // may these words go into its session
//   jobs = await withCloudWaits(place, jobs, running, now)      // which limit a queued one waits for

export { addCloudRoutine, changeCloudAccount, CLOUD_REFUSAL, type CloudAccount, type CloudFetch, cloudLabelsOf, cloudStartCheck, cloudWorkerName, loadCloudAccounts, readCloudFile, removeCloudAccount } from './accounts.ts'
export { spentCloudWorkers } from './limits.ts'
export { cloudRows, cloudWaitState, sessionRefusal, withCloudWaits } from './rows.ts'
export type { CloudVoice } from './send.ts'
export { CLOUD_LIMIT_MAX, CLOUD_UNREADABLE, CLOUD_UNREADABLE_HELP, type CloudAccountRow, clearWarnings, cloudCreditWords, cloudJobsWords, repoName, toClearWords, unusableWords } from './view.ts'
