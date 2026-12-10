// The owner's own ceiling for an Agent SDK job's spend and length: a file on this computer, written by the owner
// (`<home>/job-limits.json`: `{"maxBudgetUsd": 20, "maxTurns": 300}`). The jobs' sandbox cannot read it, and no
// card, agent or request can raise it. Without the file the defaults hold (lib/jobs/job-runner.ts).

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { CAP_MAX_BUDGET_USD, CAP_MAX_TURNS } from './job-runner.ts'

export const ownerLimitsFile = (home: string): string => join(home, 'job-limits.json')

export async function readOwnerLimits(home: string): Promise<{ maxBudgetUsd?: number; maxTurns?: number }> {
  let o: unknown
  try { o = JSON.parse(await readFile(ownerLimitsFile(home), 'utf8')) } catch { return {} }
  const r = o as { maxBudgetUsd?: unknown; maxTurns?: unknown }
  const b = r?.maxBudgetUsd
  const t = r?.maxTurns
  return {
    ...(typeof b === 'number' && Number.isFinite(b) && b > 0 ? { maxBudgetUsd: Math.min(CAP_MAX_BUDGET_USD, b) } : {}),
    ...(typeof t === 'number' && Number.isFinite(t) && t >= 1 ? { maxTurns: Math.min(CAP_MAX_TURNS, Math.floor(t)) } : {}),
  }
}
