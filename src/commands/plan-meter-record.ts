// The tick's once-a-minute plan meter sample (lib/claude/plan-meter.ts). It reads plan-limits' own
// cache, which refreshes at its normal TTL, so this adds no API call of its own. The account label
// is looked up with `claude auth status` at most every ten minutes and kept beside the cache.

import { mkdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { writeFileAtomicSync } from '../lib/core/atomic-write.ts'
import { maskAccount } from '../lib/ai-setup/accounts.ts'
import { planLimits, type PlanLimitsResult } from '../lib/claude/plan-limits.ts'
import { recordSample } from '../lib/claude/plan-meter.ts'

const ACCOUNT_TTL_MS = 10 * 60_000
export const UNKNOWN_ACCOUNT = 'unknown account'

interface RecordDeps {
  home: string
  computer: () => Promise<string>
  /** The signed-in email, or null when it cannot be told. */
  email?: () => Promise<string | null>
  limits?: () => Promise<PlanLimitsResult>
  now?: () => number
}

async function signedInEmail(): Promise<string | null> {
  const { ClaudeLogin } = await import('./claude-login.ts')
  return (await new ClaudeLogin().status(true)).account ?? null
}

/** The masked label of this computer's Claude account, cached. */
export async function accountLabel(home: string, email: () => Promise<string | null>, now: number): Promise<string> {
  const file = join(home, 'cache', 'plan-account.json')
  try {
    const c = JSON.parse(readFileSync(file, 'utf8')) as { label?: unknown; at?: unknown }
    if (typeof c.label === 'string' && typeof c.at === 'number' && now - c.at < ACCOUNT_TTL_MS && now >= c.at) return c.label
  } catch { /* no cache */ }
  const addr = await email().catch(() => null)
  const label = addr ? maskAccount(addr) : UNKNOWN_ACCOUNT
  try {
    mkdirSync(dirname(file), { recursive: true })
    writeFileAtomicSync(file, JSON.stringify({ label, at: now }))
  } catch { /* looked up again next time */ }
  return label
}

/** Never throws: a sample missed is one fewer line, not a failed tick. True when a line was written. */
export async function recordPlanMeter(d: RecordDeps): Promise<boolean> {
  try {
    const now = (d.now ?? Date.now)()
    const r = await (d.limits ?? (() => planLimits({ home: d.home })))()
    if (!r.ok || r.stale) return false
    const account = await accountLabel(d.home, d.email ?? signedInEmail, now)
    return recordSample(d.home, {
      at: r.fetchedAt, account, computer: await d.computer(),
      fiveHourPct: r.fiveHour.pct, sevenDayPct: r.sevenDay.pct, sevenDayResetsAt: r.sevenDay.resetsAt,
    }, now)
  } catch {
    return false
  }
}
