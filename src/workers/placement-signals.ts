// What an AI setup says about each tool, as placement reads it: credit left, under 10% left, not signed in.

import { CREDIT_READING_MAX_AGE_MS, lowCreditReason } from '../ai-setup/view.ts'
import { type AccountChoice, type AiSetup, chooseAccount, outOfCreditReason } from '../ai-setup/view.ts'
import type { WorkerInfo } from './worker-commands.ts'
import { JOB_HARNESSES, type JobHarness } from './job-store.ts'
import { aboutOf, jobNameOf } from '../harness/which.ts'

/** Which of its Claude accounts a worker uses for new work now, by its last report and the one rule (ai-setup/account-choice.ts). Null: an older release, or no list. */
export const workerAccountNow = (info: Pick<WorkerInfo, 'claudeAccounts' | 'claudeNext'> | null | undefined, now: number): AccountChoice | null =>
  info?.claudeAccounts && info.claudeNext !== undefined ? chooseAccount(info.claudeAccounts, { next: info.claudeNext, now }) : null

/**
 * What the choice of the account says of the whole computer. `credit` is what the meters say (creditOf): with "use the next one" on, the
 * choice has the last word on Claude, because one account being out is no reason while another has room.
 */
export function accountSignals(choice: AccountChoice | null, credit: Partial<Record<JobHarness, string>>): { credit: Partial<Record<JobHarness, string>>; claudeOff?: true; claudeOut?: string } {
  if (choice && !choice.account) return { credit, claudeOff: true }
  if (!choice?.next) return { credit }
  const { claude: _c, ...rest } = credit
  return choice.out ? { credit: { ...rest, claude: choice.out }, claudeOut: choice.out } : { credit: rest }
}

/** The computers a job could run on now: this one (when jobs here are on and a slot is free) and each enrolled worker (when connected). */
/** The tools of a computer's AI setup whose meter shows no credit, by job harness. Unknown or old readings name nothing. */
export function creditOf(setup: AiSetup | null | undefined, now: number): Partial<Record<JobHarness, string>> {
  const out: Partial<Record<JobHarness, string>> = {}
  for (const t of setup?.tools ?? []) {
    const key = jobNameOf(t.id)
    if (!(JOB_HARNESSES as readonly string[]).includes(key)) continue
    const why = t.installed ? outOfCreditReason(t.usage, now, setup!.readAt) : null
    if (why) out[key as JobHarness] = why
  }
  return out
}

/** The tools of a computer's AI setup with under 10% of their plan left, by job harness ("7% left"). */
export function lowCreditOf(setup: AiSetup | null | undefined, now: number): Partial<Record<JobHarness, string>> {
  const out: Partial<Record<JobHarness, string>> = {}
  for (const t of setup?.tools ?? []) {
    const key = jobNameOf(t.id)
    if (!(JOB_HARNESSES as readonly string[]).includes(key) || !t.installed) continue
    const why = lowCreditReason(t.usage, now, setup!.readAt)
    if (why) out[key as JobHarness] = why
  }
  return out
}

/** The installed tools of a computer's AI setup that say they are not signed in (an unknown state names nothing). */
export function signedOutOf(setup: AiSetup | null | undefined): Partial<Record<JobHarness, true>> {
  const out: Partial<Record<JobHarness, true>> = {}
  for (const t of setup?.tools ?? []) {
    const key = jobNameOf(t.id)
    if ((JOB_HARNESSES as readonly string[]).includes(key) && t.installed && t.signedIn === null) out[key as JobHarness] = true
  }
  return out
}
/** Percent used of the week of the Claude account that computer's jobs use (its report is of that account), or null: not reported, an old reading, or a week that began again since. */
export function weekUsedOf(setup: AiSetup | null | undefined, now: number): number | null {
  if (!setup || !(now - Date.parse(setup.readAt) <= CREDIT_READING_MAX_AGE_MS)) return null
  const week = setup.tools.find(t => aboutOf(t.id)?.account === 'claude-plan')?.usage?.find(w => w.windowLabel === '7-day' && !w.group)
  return week && !(Date.parse(week.resetsAt ?? '') <= now) ? week.pct : null
}
