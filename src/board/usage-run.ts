// The one read behind `seeyourai board usage`, GET /api/board/usage and the board_usage MCP tool:
// the install's boards, scoped to who asks, handed to board/usage-report.ts.

import { botRefs } from '../agents/index.ts'
import { agentsOfDir } from './access.ts'
import { boardDir } from './spaces.ts'
import { gatherReport, USAGE_BYS, type GatherOpts, type UsageBy } from './usage-report.ts'
import { jobsAt } from '../workers/index.ts'
import { usageJson } from './usage-text.ts'

export interface UsageQuery {
  id?: string
  by?: string
  since?: string
  outliers?: boolean
  /** Read one bot's board only. */
  bot?: string
  /** Not this one's (host/gate.ts rosterFor). */
  leaveOut?: string
}
export interface UsageAsk extends UsageQuery {
  home: string
  now?: Date
  /** The agent asking (an agent's session); absent is the owner. */
  asAgent?: string
  /** True when `asAgent` may read every board. Decided by the owner, never by the agent. */
  steward?: boolean
  turns?: GatherOpts['turns']
}

/** The report (or one card's usage, as `usageJson` shapes it) for a query. Throws Error with a plain message on a bad option. */
export async function runUsage(a: UsageAsk): Promise<unknown> {
  if (a.by !== undefined && !(USAGE_BYS as readonly string[]).includes(a.by)) throw new Error(`by is one of ${USAGE_BYS.join(', ')} (got '${a.by}')`)
  let refs = await botRefs({ seeyouraiHome: a.home, includeDeclared: true, ...(a.leaveOut ? { leaveOut: a.leaveOut } : {}) })
  if (a.bot) refs = refs.filter(r => r.name.toLowerCase() === a.bot!.toLowerCase())
  const r = await gatherReport({ refs, asAgent: a.asAgent, steward: a.steward, by: a.by as UsageBy | undefined, since: a.since, now: a.now, id: a.id, turns: { home: a.home, ...a.turns }, jobs: jobsAt(a.home).reader() }, ref => agentsOfDir(boardDir(ref.dir)))
  return 'usage' in r ? usageJson(r.id, r.usage) : r
}
