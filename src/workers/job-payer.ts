// What an API key of the owner's list (src/api-keys) does to a job. A job may run on one when nobody chose how it is paid, and when the
// Agent SDK runner can do all of it. It is a job of the accounts until the moment it is handed out: only then a key is chosen
// (ai-setup/account-choice.ts), for that one run, and a job that waits again is one of the accounts again. Pure.

import { type AccountStanding, type AiSetup, chooseAccount } from '../ai-setup/view.ts'
import { jobNameOf } from '../harness/which.ts'
import type { Job } from './job-store.ts'

/** Set when the job was made, when nobody chose how it is paid: who started it, and the caps it has if a key pays. Never changed after. Whether it may have one now: job-limit.ts mayHaveKey. */
export interface MayKey { by: 'owner' | 'agents'; maxBudgetUsd: number; maxTurns: number }
/** The key that pays for this run: its name, never the key. `spare`: the job was one for the accounts. */
export interface JobKey { id: string; name: string; run: string; spare?: true }

/** Did somebody start it on the Agent SDK, so that a key is what it is for? Not one that the system moved to a key for a run. */
export const startedOnKey = (job: Pick<Job, 'runner' | 'apiKey'>): boolean => job.runner === 'agent-sdk' && !job.apiKey?.spare

/** Has it had a run on a key that the system chose? One is all it gets: whatever stopped that run, the next is for the accounts alone, so a key can never keep a job from its end. */
export const wasOnKey = (job: Pick<Job, 'apiKey' | 'interrupted'>): boolean => !!job.apiKey?.spare || !!job.interrupted?.onKey

/** The job for this run, on that key. */
export const onKey = (job: Job, key: JobKey, caps: { maxBudgetUsd: number; maxTurns: number }): Job =>
  ({ ...job, runner: 'agent-sdk', billing: 'api-key', maxBudgetUsd: caps.maxBudgetUsd, maxTurns: caps.maxTurns, apiKey: key })

/** The job when that run is over and it waits again: nothing of the key is left, and one for the accounts is that again. */
export function offKey(job: Job): Job {
  const { apiKey, ...rest } = job
  if (!apiKey?.spare) return apiKey ? rest : job
  const { billing: _b, maxBudgetUsd: _u, maxTurns: _t, ...plain } = rest
  return { ...plain, runner: 'claude-code' }
}

/** The accounts of a computer as the choice reads them. One that reports no list, or no meter for the account in use, is known by its AI setup. */
export function accountsKnown(o: { list?: readonly AccountStanding[]; next?: boolean; setup?: AiSetup | null }, now: number): { list: AccountStanding[]; next: boolean } {
  const tool = o.setup?.tools.find(t => jobNameOf(t.id) === 'claude')
  const said = { signedIn: !tool || tool.signedIn === 'unknown' ? null : tool.signedIn !== null, usage: tool?.usage ?? null, readAt: o.setup?.readAt ?? null }
  if (!o.list?.length) return { next: false, list: [{ id: 'first', name: 'of this computer', ...said }] }
  const used = chooseAccount(o.list, { next: o.next === true, now }).account
  return { next: o.next === true, list: o.list.map(a => a === used && !a.usage?.length ? { ...a, signedIn: a.signedIn ?? said.signedIn, usage: said.usage, readAt: said.readAt } : a) }
}
