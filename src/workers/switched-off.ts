// Which computers the owner switched off for jobs: a worker, this computer or a Claude cloud account. The setting is kept apart
// from the number of jobs, so switching on again brings the old number back: `off` in workers.json, local-jobs.json and
// cloud-accounts.json. Nothing but the owner sets or lifts it (not a restart, an update, a reconnect or credit that comes back).
// The primary alone enforces it (job-files.ts hands a switched-off computer nothing), so a worker on an older release obeys too.

import { cloudWorkerName, loadCloudAccounts } from './cloud/accounts.ts'
import { loadLocalJobs, LOCAL_WORKER } from './local-jobs.ts'
import { loadWorkers } from './worker-tokens.ts'

export async function switchedOffNow(home: string, authDirPath: string): Promise<Set<string>> {
  const off = new Set((await loadWorkers(authDirPath)).workers.filter(w => w.off).map(w => w.name))
  for (const a of (await loadCloudAccounts(authDirPath)) ?? []) if (a.off) off.add(cloudWorkerName(a.name))
  if ((await loadLocalJobs(home)).off) off.add(LOCAL_WORKER)
  return off
}

/** The jobs and clones that run there now (not the ones still waiting). */
export const runningOn = (jobs: readonly { worker: string; status: string }[], computer: string): number =>
  jobs.filter(j => j.worker === computer && (j.status === 'claimed' || j.status === 'running')).length
