// The plan meter history and what it implies, for the Usage page (GET /api/plan-meter) and
// `seeyourai limits --history`. Costs are this computer's own Claude Code usage: another computer's
// samples (if any) are reported, with their estimate withheld. Jobs add their recorded cost to the computer that ran them.

import { botRefs } from '../lib/bot/bot-roster.ts'
import { reportAccounts, readRemoteBuckets, readSamples, type AccountReport } from '../lib/claude/plan-meter.ts'
import { COST_BUCKET_DAYS, gatherUsage } from './usage.ts'
import { allJobsReader } from '../lib/jobs/clone-jobs.ts'
import { jobCostBuckets, mergeJobBuckets } from '../lib/claude/plan-job-costs.ts'
import { shortHostName } from '../lib/system/system-info.ts'

export interface PlanMeterReport {
  computer: string
  generatedAt: string
  accounts: (AccountReport & { agents: string[] })[]
}

export async function gatherPlanMeter(o: { home: string; bots?: Parameters<typeof botRefs>[0]; computer?: string; now?: number; account?: string; jobs?: () => Promise<Parameters<typeof jobCostBuckets>[0]> }): Promise<PlanMeterReport> {
  const now = o.now ?? Date.now()
  const computer = o.computer ?? (await shortHostName())
  const refs = o.bots ? await botRefs(o.bots) : []
  const usage = await gatherUsage({ bots: refs.map(b => ({ name: b.name, dir: b.dir })) })
  const samples = readSamples(o.home).filter(s => !o.account || s.account === o.account)
  // One-shot jobs leave no transcript: their recorded cost is spread over their run time and added (lib/claude/plan-job-costs.ts).
  const from = now - COST_BUCKET_DAYS * 86_400_000
  const jobs = await (o.jobs ?? allJobsReader(o.home, { since: from }))().catch(() => [])
  const costs = mergeJobBuckets({ ...readRemoteBuckets(o.home, now), [computer]: usage.buckets }, jobCostBuckets(jobs, { computer, from }))
  const accounts = reportAccounts(samples, costs, now)
  return {
    computer,
    generatedAt: new Date(now).toISOString(),
    accounts: accounts.map(a => ({ ...a, agents: a.computers.includes(computer) ? refs.map(b => b.name) : [] })),
  }
}
