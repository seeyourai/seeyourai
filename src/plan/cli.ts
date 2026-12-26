// `seeyourai usage|limits`: tokens used, and how much of the Claude plan is left. Also the
// body of the hook that tells a bot about the plan each turn.

import { parseArgs } from '../lib/core/args.ts'
import { planLimits, formatPlanLimits, type PlanLimitsResult } from './limits.ts'
import { agyLimits, formatAgyLimits } from './agy-limits.ts'
import { grokLimits, formatGrokLimits } from './grok-limits.ts'
import { codexLimits, formatCodexLimits } from './codex-limits.ts'
import { planAdvice } from './advice.ts'
import { sessionPlanLeft } from '../ai-setup/index.ts'
import { findHarnessBin } from '../harness/index.ts'
import { botRefs } from '../agents/index.ts'
import { formatWindowText, windowHours, WINDOW_BYS, type WindowBy } from './usage-window.ts'
import { formatUsageText } from './usage.ts'
import { SEEYOURAI_HOME, SELF_RUN } from '../cli/home.ts'
import type { Command } from '../cli/command.ts'

/** The plan of the Claude account this very process works on: a clone may be on an added one, everything else is on the first. */
const ownPlan = async (o: { fresh?: boolean; cacheOnly?: boolean; ttlMs?: number }): Promise<PlanLimitsResult> =>
  (await sessionPlanLeft({ ...o, home: SEEYOURAI_HOME, env: process.env, claude: () => findHarnessBin('claude') })) ?? planLimits(o)

/** What `usage` does (its words and help: ./commands.ts). */
export const usage: Command['run'] = cmdUsage

async function cmdUsage(args: string[]): Promise<void> {
  const { values, bools } = parseArgs(args, { valueFlags: ['bots-dir', 'since', 'by'], boolFlags: ['json'] })
  const bots = await botRefs({ botsDir: values['bots-dir'], seeyouraiHome: SEEYOURAI_HOME, includeDeclared: true })
  const known = bots.map(b => ({ name: b.name, dir: b.dir }))
  const { usageSources } = await import('./usage-sources.ts')
  const sources = await usageSources(SEEYOURAI_HOME)
  if (values.since || values.by) {
    const by = (values.by ?? 'trigger') as WindowBy
    if (!WINDOW_BYS.includes(by)) throw new Error(`--by is one of ${WINDOW_BYS.join(', ')} (got '${values.by}')`)
    const { gatherWindow } = await import('./usage-window-run.ts')
    const report = await gatherWindow({ hours: windowHours(values.since ?? '24h'), bots: known, ...sources })
    process.stdout.write((bools.json ? JSON.stringify(report, null, 2) : formatWindowText(report, by)) + '\n')
    return
  }
  const { gatherSpend } = await import('./spend.ts')
  const usage = await gatherSpend({ bots: known, ...sources })
  process.stdout.write((bools.json ? JSON.stringify(usage, null, 2) : formatUsageText(usage)) + '\n')
}

/** What `limits` does (its words and help: ./commands.ts). */
export const limits: Command['run'] = cmdLimits

async function cmdLimits(args: string[]): Promise<void> {
  const { bools, values } = parseArgs(args, { boolFlags: ['json', 'fresh', 'advice', 'history'], valueFlags: ['account', 'bots-dir'] })
  if (bools.history) {
    const { gatherPlanMeter } = await import('./meter-run.ts')
    const { formatHistory } = await import('./meter.ts')
    const report = await gatherPlanMeter({ home: SEEYOURAI_HOME, bots: { botsDir: values['bots-dir'], seeyouraiHome: SEEYOURAI_HOME, includeDeclared: true }, account: values.account })
    process.stdout.write((bools.json ? JSON.stringify(report, null, 2) : formatHistory(report.accounts, report.unmetered)) + '\n')
    return
  }
  const [r, agy, grok, codex] = await Promise.all([
    ownPlan({ fresh: bools.fresh }),
    agyLimits({ fresh: bools.fresh }),
    grokLimits({ fresh: bools.fresh }),
    codexLimits({ fresh: bools.fresh }),
  ])
  // --advice appends the same steer the session hook injects, so asking and being told read
  // identically. always + quietBelow 0: someone who asked wants the answer.
  const advice = bools.advice ? planAdvice(r, { always: true, quietBelowPct: 0 }) : null
  if (bools.json) {
    const out: Record<string, unknown> = { ...r, ...(advice ? { advice } : {}) }
    if (agy.installed || agy.ok) out.antigravity = agy
    if (grok.installed || grok.ok) out.grok = grok
    if (codex.installed || codex.ok) out.codex = codex
    process.stdout.write(JSON.stringify(out, null, 2) + '\n')
  } else {
    const parts = [formatPlanLimits(r)]
    const agyText = formatAgyLimits(agy)
    if (agyText) parts.push(agyText)
    const grokText = formatGrokLimits(grok)
    if (grokText) parts.push(grokText)
    const codexText = formatCodexLimits(codex)
    if (codexText) parts.push(codexText)
    if (advice?.text) parts.push(advice.text)
    process.stdout.write(parts.join('\n\n') + '\n')
  }
  if (!r.ok && !agy.ok && !grok.ok && !codex.ok) process.exitCode = 1
}

// Hook body behind `internal limits-context`. It runs every turn, so it never blocks
// (reads cache only; a cold or expired cache starts a detached refresh) and never fails
// the turn (any throw is swallowed, exit 0 silent).
export async function runLimitsContext(args: string[]): Promise<void> {
  const { bools, values } = parseArgs(args, {
    boolFlags: ['always', 'json'],
    valueFlags: ['quiet-below', 'ttl'],
  })
  try {
    // Longer than the CLI's 60s: these windows move over hours.
    const ttlMs = values.ttl ? Number(values.ttl) * 1000 : 180_000
    const r = await ownPlan({ cacheOnly: true, ttlMs })

    if (!r.ok || r.ageSeconds * 1000 > ttlMs) warmPlanLimitsCache()

    const advice = planAdvice(r, {
      always: bools.always,
      quietBelowPct: values['quiet-below'] ? Number(values['quiet-below']) : undefined,
    })
    if (bools.json) {
      process.stdout.write(JSON.stringify(advice) + '\n')
      return
    }
    if (advice.speak) process.stdout.write(advice.text + '\n')
  } catch {
  }
}

// Detached and fully redirected: an attached child would hold a hook's turn open.
function warmPlanLimitsCache(): void {
  try {
    Bun.spawn([...SELF_RUN, 'limits', '--fresh'], {
      stdin: 'ignore',
      stdout: 'ignore',
      stderr: 'ignore',
    }).unref()
  } catch {
    /* best-effort warm-up; the next turn can try again */
  }
}
