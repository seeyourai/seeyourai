// `seeyourai usage|limits`: tokens used, and how much of the Claude plan is left. Also the
// body of the hook that tells a bot about the plan each turn.

import { parseArgs } from '../lib/core/args.ts'
import { planLimits, formatPlanLimits } from '../lib/claude/plan-limits.ts'
import { agyLimits, formatAgyLimits } from '../lib/harness/agy-limits.ts'
import { grokLimits, formatGrokLimits } from '../lib/harness/grok-limits.ts'
import { codexLimits, formatCodexLimits } from '../lib/harness/codex-limits.ts'
import { planAdvice } from '../lib/claude/plan-advice.ts'
import { botRefs } from '../lib/bot/bot-roster.ts'
import { formatWindowText, windowHours, WINDOW_BYS, type WindowBy } from '../lib/bot/usage-window.ts'
import { gatherUsage, formatUsageText } from '../commands/usage.ts'
import { SEEYOURAI_HOME, SELF_RUN } from './context.ts'
import type { Command } from './command.ts'

const usage: Command = {
  name: 'usage',
  help: [
    '  seeyourai usage [--json]             [whole computer] per-agent token usage + equivalent API cost (from Claude Code logs)',
    '  seeyourai usage --since 24h [--by trigger|card|where] [--json]   [whole computer] the last N hours: what started each turn, which cards, where it ran, each with its cost and share',
  ],
  run: cmdUsage,
}

async function cmdUsage(args: string[]): Promise<void> {
  const { values, bools } = parseArgs(args, { valueFlags: ['bots-dir', 'since', 'by'], boolFlags: ['json'] })
  const bots = await botRefs({ botsDir: values['bots-dir'], seeyouraiHome: SEEYOURAI_HOME, includeDeclared: true })
  if (values.since || values.by) {
    const by = (values.by ?? 'trigger') as WindowBy
    if (!WINDOW_BYS.includes(by)) throw new Error(`--by is one of ${WINDOW_BYS.join(', ')} (got '${values.by}')`)
    const { gatherWindow } = await import('../commands/usage-window.ts')
    const { allJobsReader } = await import('../lib/jobs/clone-jobs.ts')
    const report = await gatherWindow({ hours: windowHours(values.since ?? '24h'), bots: bots.map(b => ({ name: b.name, dir: b.dir })), jobs: allJobsReader(SEEYOURAI_HOME) })
    process.stdout.write((bools.json ? JSON.stringify(report, null, 2) : formatWindowText(report, by)) + '\n')
    return
  }
  const usage = await gatherUsage({ bots: bots.map(b => ({ name: b.name, dir: b.dir })) })
  process.stdout.write((bools.json ? JSON.stringify(usage, null, 2) : formatUsageText(usage)) + '\n')
}

const limits: Command = {
  name: 'limits',
  startsDaemon: false,
  help: [
    '  seeyourai limits --history [--account A] [--json]   [whole computer] the 7-day meter per Claude account over time: burn rate, pace, projection, $ per 1% (estimates)',
    '  seeyourai limits [--json] [--fresh] [--advice]   [whole computer] how much of the Claude, Antigravity, Grok and Codex plans is left',
    '        (--advice adds the model-facing steer; an agent asks for this itself via its claude-plan-limits skill)',
    '        (agents are told it at session start by default; PLAN_LIMIT_CONTEXT=off|session|on per agent changes that)',
  ],
  run: cmdLimits,
}

async function cmdLimits(args: string[]): Promise<void> {
  const { bools, values } = parseArgs(args, { boolFlags: ['json', 'fresh', 'advice', 'history'], valueFlags: ['account', 'bots-dir'] })
  if (bools.history) {
    const { gatherPlanMeter } = await import('../commands/plan-meter-run.ts')
    const { formatHistory } = await import('../lib/claude/plan-meter.ts')
    const report = await gatherPlanMeter({ home: SEEYOURAI_HOME, bots: { botsDir: values['bots-dir'], seeyouraiHome: SEEYOURAI_HOME, includeDeclared: true }, account: values.account })
    process.stdout.write((bools.json ? JSON.stringify(report, null, 2) : formatHistory(report.accounts)) + '\n')
    return
  }
  const [r, agy, grok, codex] = await Promise.all([
    planLimits({ fresh: bools.fresh }),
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
    const r = await planLimits({ cacheOnly: true, ttlMs })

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

export const planCommands: Command[] = [usage, limits]
