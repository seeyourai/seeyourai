// The limits that hold a Claude cloud job back, and which of them a waiting job waits for: the places the owner gave the account,
// the repo's switch, and Claude's own starts an hour. The runner asks the same functions before it starts one.

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { computerLabel, switchedOffWords } from '../../lib/core/local-worker.ts'
import { normalizeRepoUrl } from '../trusted-repos.ts'
import { cloudWorkerName, type CloudAccount } from './accounts.ts'

export const STARTS_PER_ROUTINE_HOUR = 28
export const STARTS_PER_ACCOUNT_HOUR = 95
const HOUR = 60 * 60_000

export interface Start { at: number; account: string; repo: string }

export const startsFile = (home: string): string => join(home, 'cloud', 'starts.json')
/** The sessions started in the last hour. */
export async function recentStarts(home: string, now: number): Promise<Start[]> {
  try { return (JSON.parse(await readFile(startsFile(home), 'utf8')) as Start[]).filter(s => now - s.at < HOUR) } catch { return [] }
}
/** Which start limit is used up, counting `waiting` jobs taken but not started yet; null: one more may start. */
export function startLimit(starts: readonly Start[], account: string, repo: string, waiting: number): 'account' | 'repo' | null {
  const mine = starts.filter(s => s.account === account)
  if (mine.length + waiting >= STARTS_PER_ACCOUNT_HOUR) return 'account'
  return mine.filter(s => s.repo === repo).length + waiting >= STARTS_PER_ROUTINE_HOUR ? 'repo' : null
}

export type CloudHold = { is: 'full'; running: number; most: number } | { is: 'off' } | { /** The owner switched the whole account off. */ is: 'switched-off' } | { is: 'starts'; of: 'account' | 'repo' }

/** Why a queued job of this account does not start now; null when nothing holds it. `running`: the account's jobs that hold a place. */
export function cloudHold(account: CloudAccount, repo: string | undefined, running: number, starts: readonly Start[]): CloudHold | null {
  const routine = account.routines.find(r => r.repo === normalizeRepoUrl(repo))
  // The account's own holds come first: another reason to hold it goes right after this one.
  if (account.off) return { is: 'switched-off' }
  if (routine?.off) return { is: 'off' }
  if (running >= account.maxAtOnce) return { is: 'full', running, most: account.maxAtOnce }
  const of = routine ? startLimit(starts, account.name, routine.repo, 0) : null
  return of ? { is: 'starts', of } : null
}

/** The same in words, for the job: which limit it waits for. */
export function cloudHoldWords(account: CloudAccount, h: CloudHold): string {
  const on = computerLabel(cloudWorkerName(account.name))
  if (h.is === 'switched-off') return switchedOffWords(cloudWorkerName(account.name))
  if (h.is === 'off') return `waits: its repo is switched off on ${on}. It starts when the owner switches it on again`
  if (h.is === 'full') return `waits for a free place on ${on}: ${h.running} of ${h.most} ${h.most === 1 ? 'job runs' : 'jobs run'}, the most set for it`
  return h.of === 'repo' ? `waits for Claude's hourly limit: at most ${STARTS_PER_ROUTINE_HOUR} jobs an hour start for one repo on ${on}`
    : `waits for Claude's hourly limit: at most ${STARTS_PER_ACCOUNT_HOUR} jobs an hour start on ${on}`
}
