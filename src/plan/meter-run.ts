// The plan meter history and what it implies, for the Usage page (GET /api/plan-meter) and
// `seeyourai limits --history`. Costs are this computer's own Claude Code usage: another computer's
// samples (if any) are reported, with their estimate withheld. Jobs add their recorded cost to the computer that ran them.

import { botRefs } from '../agents/index.ts'
import { claudeAccountsNamed, maskAccount, refreshNamedAccounts } from '../ai-setup/index.ts'
import { findHarnessBin } from '../harness/index.ts'
import { dropForeignSamples, newestSamples, pruneSamples, reportAccounts, readRemoteBuckets, readSamples, type AccountReport, type UnmeteredPlan } from './meter.ts'
import { type ComputerAccounts, planComputers } from './plan-computers.ts'
import { COST_BUCKET_DAYS, gatherUsage } from './usage.ts'
import { jobsAt, workersAt } from '../workers/index.ts'
import { jobCostBuckets, mergeJobBuckets } from './job-costs.ts'
import { shortHostName } from '../lib/system/system-info.ts'

export interface PlanMeterReport {
  computer: string
  generatedAt: string
  accounts: (AccountReport & { agents: string[] })[]
  /** Plans new work uses that have no meter history here; absent when there are none. */
  unmetered?: UnmeteredPlan[]
}

/** This computer's own accounts, from what is known of them: nothing is asked. */
function accountsHere(home: string, now: number): Omit<ComputerAccounts, 'computer'> {
  const { next, unsure, accounts } = claudeAccountsNamed(home, now)
  return { next, ...(unsure ? { unsure } : {}), accounts: accounts.map(a => ({ ...a, first: a.dir === null })) }
}

/** Ask Claude Code who the accounts here are, for the next look at the page (never in a sandboxed test run). The dashboard's own: it does not wait for it. */
export const refreshAccountsHere = (home: string): Promise<void> => process.env.SEEYOURAI_TEST_SANDBOX === '1' ? Promise.resolve()
  : refreshNamedAccounts({ home, env: process.env, now: Date.now, claude: () => findHarnessBin('claude', process.env.PATH) })

export async function gatherPlanMeter(o: { home: string; bots?: Parameters<typeof botRefs>[0]; computer?: string; now?: number; account?: string; jobs?: () => Promise<Parameters<typeof jobCostBuckets>[0]>; here?: () => Promise<Omit<ComputerAccounts, 'computer'>> }): Promise<PlanMeterReport> {
  const now = o.now ?? Date.now()
  const computer = o.computer ?? (await shortHostName())
  const refs = o.bots ? await botRefs(o.bots) : []
  const usage = await gatherUsage({ bots: refs.map(b => ({ name: b.name, dir: b.dir })) })
  const all = readSamples(o.home)
  const samples = all.filter(s => !o.account || s.account === o.account)
  // One-shot jobs leave no transcript: their recorded cost is spread over their run time and added (plan/job-costs.ts).
  const from = now - COST_BUCKET_DAYS * 86_400_000
  const jobs = await (o.jobs ?? jobsAt(o.home).numbers)().catch(() => [])
  const costs = mergeJobBuckets({ ...readRemoteBuckets(o.home, now), [computer]: usage.buckets }, jobCostBuckets(jobs, { computer, from }))
  const accounts = reportAccounts(samples, costs, now)
  // Who uses each plan is told from every sample, also when one account is asked for.
  const workers = workersAt(o.home)
  const here = await (o.here ?? (async () => accountsHere(o.home, now)))().catch(() => null)
  const plans = planComputers({
    first: newestSamples(all, dropForeignSamples(pruneSamples(all, now)).dropped),
    reported: [...here ? [{ computer, ...here }] : [], ...await workers.claudeAccounts().catch(() => [])],
    fixed: (await workers.cloudPlans().catch(() => [])).map(c => ({ computer: c.computer, account: c.email && maskAccount(c.email) })),
    now,
  })
  const none = { computers: [], also: [], unsure: [] }
  const unmetered = [...plans].filter(([account, p]) => p.computers.length && !accounts.some(a => a.account === account) && (!o.account || account === o.account))
    .map(([account, p]) => ({ account, ...p }))
  return {
    computer,
    generatedAt: new Date(now).toISOString(),
    // The agents stay on the first sign-in, whatever new work uses.
    accounts: accounts.map(a => ({ ...a, ...(plans.get(a.account) ?? none), agents: a.computers.includes(computer) ? refs.map(b => b.name) : [] })),
    ...(unmetered.length ? { unmetered } : {}),
  }
}
