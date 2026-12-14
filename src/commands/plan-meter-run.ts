// The plan meter history and what it implies, for the Usage page (GET /api/plan-meter) and
// `seeyourai limits --history`. Costs are this computer's own Claude Code usage: another computer's
// samples (if any) are reported, with their estimate withheld.

import { botRefs } from '../lib/bot/bot-roster.ts'
import { reportAccounts, readRemoteBuckets, readSamples, type AccountReport } from '../lib/claude/plan-meter.ts'
import { gatherUsage } from './usage.ts'
import { shortHostName } from '../lib/system/system-info.ts'

export interface PlanMeterReport {
  computer: string
  generatedAt: string
  accounts: (AccountReport & { agents: string[] })[]
}

export async function gatherPlanMeter(o: { home: string; bots?: Parameters<typeof botRefs>[0]; computer?: string; now?: number; account?: string }): Promise<PlanMeterReport> {
  const now = o.now ?? Date.now()
  const computer = o.computer ?? (await shortHostName())
  const refs = o.bots ? await botRefs(o.bots) : []
  const usage = await gatherUsage({ bots: refs.map(b => ({ name: b.name, dir: b.dir })) })
  const samples = readSamples(o.home).filter(s => !o.account || s.account === o.account)
  const accounts = reportAccounts(samples, { ...readRemoteBuckets(o.home, now), [computer]: usage.buckets }, now)
  return {
    computer,
    generatedAt: new Date(now).toISOString(),
    accounts: accounts.map(a => ({ ...a, agents: a.computers.includes(computer) ? refs.map(b => b.name) : [] })),
  }
}
