// The limits that hold a Claude cloud job back, and which of them a waiting job waits for: the places the owner gave the account,
// the repo's switch, what is left of its plan, and Claude's own starts an hour. The runner asks the same functions before it starts one.

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { outOfCreditReason, outOfCreditWindows } from '../../ai-setup/view.ts'
import type { ProviderLimitWindow } from '../../plan/view.ts'
import { computerLabel, switchedOffWords } from '../../lib/core/local-worker.ts'
import { normalizeRepoUrl } from '../trusted-repos.ts'
import { cloudWorkerName, planEmail, type CloudAccount } from './accounts.ts'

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

/** What is known of one account's plan (credit.ts reads and keeps it). */
export interface CreditRecord {
  /** Whose plan the reading is of. */
  email?: string
  /** The last reading, and when it was taken. */
  at?: number
  windows?: ProviderLimitWindow[]
  /** Claude refused a start for the plan: used up until then. */
  refusedUntil?: number
  /** When it was last asked, answered or not. */
  triedAt?: number
}

/** The reading of the plan this account is on now: none after the owner gave it another email. */
export const readingOf = (account: Pick<CloudAccount, 'label'>, r: CreditRecord | undefined): { at: number; windows: ProviderLimitWindow[] } | null =>
  r?.at !== undefined && r.windows && r.email === planEmail(account) ? { at: r.at, windows: r.windows } : null

/** Why the account's plan is used up now, as a computer's is said to be; null: it is not, or that is not known. */
export function planSpent(account: Pick<CloudAccount, 'label'>, r: CreditRecord | undefined, now: number): string | null {
  const read = readingOf(account, r)
  const refused: ProviderLimitWindow[] = r?.refusedUntil && r.refusedUntil > now ? [{ group: '', window: '', windowLabel: '', pct: 100, remainingPct: 0, resetsAt: new Date(r.refusedUntil).toISOString() }] : []
  return outOfCreditReason([...refused, ...(read ? outOfCreditWindows(read.windows, now, read.at) : [])], now)
}

/** What credit.ts keeps of each account's plan. Read here, so that what only asks does not load what reads the plan. */
export const creditFile = (home: string): string => join(home, 'cloud', 'credit.json')

/** By account name. A file that cannot be read says nothing. */
export async function loadCredit(home: string): Promise<Record<string, CreditRecord>> {
  try {
    const v = JSON.parse(await readFile(creditFile(home), 'utf8')) as unknown
    return v && typeof v === 'object' ? v as Record<string, CreditRecord> : {}
  } catch { return {} }
}

/** The cloud computers whose plan is used up now. */
export async function spentCloudWorkers(home: string, accounts: readonly CloudAccount[], now: number): Promise<Set<string>> {
  if (!accounts.length) return new Set()
  const kept = await loadCredit(home)
  return new Set(accounts.filter(a => planSpent(a, kept[a.name], now)).map(a => cloudWorkerName(a.name)))
}

export type CloudHold = { /** Its plan is used up. */ is: 'credit'; reason: string } | { is: 'full'; running: number; most: number } | { is: 'off' } | { /** The owner switched the whole account off. */ is: 'switched-off' } | { is: 'starts'; of: 'account' | 'repo' }

/** Why a queued job of this account does not start now; null when nothing holds it. `running`: the account's jobs that hold a place. */
export function cloudHold(account: CloudAccount, repo: string | undefined, running: number, starts: readonly Start[], credit: CreditRecord | undefined, now: number): CloudHold | null {
  const routine = account.routines.find(r => r.repo === normalizeRepoUrl(repo))
  // The owner's own switches come first: a switched-off account never comes on because of credit.
  if (account.off) return { is: 'switched-off' }
  if (routine?.off) return { is: 'off' }
  const spent = planSpent(account, credit, now)
  if (spent) return { is: 'credit', reason: spent }
  if (running >= account.maxAtOnce) return { is: 'full', running, most: account.maxAtOnce }
  const of = routine ? startLimit(starts, account.name, routine.repo, 0) : null
  return of ? { is: 'starts', of } : null
}

/** The same in words, for the job: which limit it waits for. */
export function cloudHoldWords(account: CloudAccount, h: CloudHold): string {
  const on = computerLabel(cloudWorkerName(account.name))
  if (h.is === 'switched-off') return switchedOffWords(cloudWorkerName(account.name))
  if (h.is === 'off') return `waits: its repo is switched off on ${on}. It starts when the owner switches it on again`
  if (h.is === 'credit') return `waits: the plan of ${on} is used up (${h.reason}). It starts by itself when there is room again`
  if (h.is === 'full') return `waits for a free place on ${on}: ${h.running} of ${h.most} ${h.most === 1 ? 'job runs' : 'jobs run'}, the most set for it`
  return h.of === 'repo' ? `waits for Claude's hourly limit: at most ${STARTS_PER_ROUTINE_HOUR} jobs an hour start for one repo on ${on}`
    : `waits for Claude's hourly limit: at most ${STARTS_PER_ACCOUNT_HOUR} jobs an hour start on ${on}`
}
