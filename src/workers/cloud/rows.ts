// The Claude cloud accounts as computers: a row each for the Computers page and `worker cloud list`, and what a waiting job waits for.

import { normalizeRepoUrl } from '../trusted-repos.ts'
import { takesSlot, type Job } from '../job-store.ts'
import type { WaitState } from '../job-wait-words.ts'
import { CLOUD_REFUSAL, type CloudAccount, cloudWorkerName, loadCloudAccounts, readCloudFile } from './accounts.ts'
import { cloudHold, cloudHoldWords, loadCredit, planSpent, readingOf, recentStarts, STARTS_PER_ACCOUNT_HOUR, STARTS_PER_ROUTINE_HOUR, type CreditRecord } from './limits.ts'
import { ourNames } from './names.ts'
import { type CloudVoice, createCloudVoice } from './send.ts'
import { messageRefusal } from './text.ts'
import { loadToClear, toClearView } from './to-clear.ts'
import { CLOUD_UNREADABLE, type CloudAccountRow, type CloudCreditRow } from './view.ts'
import { isCloudWorker } from '../../lib/core/local-worker.ts'

export interface CloudPlace { home: string; authFolder: string }

/** Why a job waits while the accounts cannot be read, after "waits: " or "had no room for it". */
const UNREADABLE_WHY = `${CLOUD_UNREADABLE[0]!.toLowerCase()}${CLOUD_UNREADABLE.slice(1)}`

/** What a page is told of the accounts: no `cloud` while their file cannot be read; `cloudUnusable` (owner only) for entries that are no account. */
export interface CloudList { cloud?: CloudAccountRow[]; cloudUnreadable?: true; cloudUnusable?: string[] }

/** Every account as a computer. `owner`: with its repos and its sessions to clear; anyone else gets how many. Never an address or a token. */
export async function cloudRows(at: CloudPlace, jobs: readonly Job[], owner: boolean, now = Date.now()): Promise<CloudList> {
  const file = await readCloudFile(at.authFolder)
  if (!file) return { cloudUnreadable: true }
  const unusable = owner && file.unusable.length ? { cloudUnusable: file.unusable } : {}
  if (!file.accounts.length) return { cloud: [], ...unusable }
  const list = await loadToClear(at.home)
  const plans = await loadCredit(at.home)
  const cloud = file.accounts.map(a => {
    const name = cloudWorkerName(a.name)
    const mine = jobs.filter(j => j.worker === name), clear = list.filter(s => s.account === a.name)
    return {
      name, label: a.label ?? a.name, maxAtOnce: a.maxAtOnce, ...(a.off ? { off: true as const } : {}),
      running: mine.filter(takesSlot).length, waiting: mine.filter(j => j.status === 'queued').length,
      repoCount: a.routines.length, toClearCount: clear.length,
      ...(owner ? {
        credit: creditRow(a, plans[a.name], now),
        repos: a.routines.map(r => ({ repo: r.repo, ...(r.model ? { model: r.model } : {}), on: !r.off, ...(r.mainNotProtected ? { mainNotProtected: true as const } : {}) })),
        toClear: clear.map(toClearView),
        ...(a.unusableRepos ? { unusableRepos: a.unusableRepos } : {}),
      } : {}),
    }
  })
  return { cloud, ...unusable }
}

function creditRow(a: CloudAccount, r: CreditRecord | undefined, now: number): CloudCreditRow {
  const read = readingOf(a, r), spent = planSpent(a, r, now)
  // Model windows stop one model, not the account: left out.
  return { ...(read ? { at: read.at, used: read.windows.filter(w => !w.group).map(w => ({ window: w.windowLabel, pct: w.pct, resetsAt: w.resetsAt })) } : {}), ...(spent ? { spent } : {}) }
}

/** Why these words cannot go into this job's session now, for whoever sends them; null when they can be tried. The runner looks at all of it again before it sends. */
export async function sessionRefusal(at: CloudPlace, job: Pick<Job, 'worker' | 'repo'>, words: string, o: { voice?: CloudVoice; names?: () => Promise<string[]> } = {}): Promise<string | null> {
  const accounts = await loadCloudAccounts(at.authFolder)
  if (!accounts) return CLOUD_REFUSAL
  const account = accounts.find(a => cloudWorkerName(a.name) === job.worker)
  if (!account) return 'its Claude cloud account is not set up here any more'
  const token = account.routines.find(r => r.repo === normalizeRepoUrl(job.repo))?.token ?? ''
  const refused = messageRefusal(words, { names: await (o.names ?? (() => ourNames(at.authFolder)))(), token })
  if (refused) return refused
  const as = await (o.voice ?? createCloudVoice({ home: at.home })).signIn(account)
  return as.ok ? null : as.error
}

/** Each queued cloud job with the limit it waits for, in words (`waitsFor`). `running`: how many jobs hold a place on that account. */
export async function withCloudWaits<T extends { worker: string; status: string; repo?: string }>(at: CloudPlace, jobs: T[], running: (worker: string) => Promise<number>, now: number): Promise<(T & { waitsFor?: string })[]> {
  const read = await loadCloudAccounts(at.authFolder)
  if (!read) return jobs.map(j => (j.status === 'queued' && isCloudWorker(j.worker) ? { ...j, waitsFor: `waits: ${UNREADABLE_WHY}` } : j))
  const accounts = new Map(read.map(a => [cloudWorkerName(a.name), a]))
  const starts = await recentStarts(at.home, now)
  const plans = await loadCredit(at.home)
  const busy = new Map<string, number>()
  for (const w of new Set(jobs.filter(j => j.status === 'queued').map(j => j.worker))) if (accounts.has(w)) busy.set(w, await running(w))
  return jobs.map(j => {
    const account = j.status === 'queued' ? accounts.get(j.worker) : undefined
    const hold = account && cloudHold(account, j.repo, busy.get(j.worker) ?? 0, starts, plans[account.name], now)
    return hold ? { ...j, waitsFor: cloudHoldWords(account, hold) } : j
  })
}

/** The same for the words of a job nobody took (job-wait-words.ts); null when nothing is known to hold it. */
export async function cloudWaitState(at: CloudPlace, worker: string, repo: string | undefined, running: number, now: number): Promise<WaitState | null> {
  const accounts = await loadCloudAccounts(at.authFolder)
  if (!accounts) return { is: 'busy', usage: UNREADABLE_WHY }
  const account = accounts.find(a => cloudWorkerName(a.name) === worker)
  const hold = account && cloudHold(account, normalizeRepoUrl(repo) ?? undefined, running, await recentStarts(at.home, now), (await loadCredit(at.home))[account.name], now)
  if (!hold) return null
  if (hold.is === 'switched-off') return { is: 'off' }
  if (hold.is === 'full') return { is: 'full', running: hold.running }
  if (hold.is === 'credit') return { is: 'busy', usage: `its plan is used up: ${hold.reason}` }
  return { is: 'busy', usage: hold.is === 'off' ? 'its repo is switched off there' : `Claude starts at most ${hold.of === 'repo' ? `${STARTS_PER_ROUTINE_HOUR} an hour for one repo` : `${STARTS_PER_ACCOUNT_HOUR} an hour`}` }
}
