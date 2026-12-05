// Child process for tests/transcript-budget.test.ts: run one gather over a big transcript and
// report this process's peak RSS before and after. A fresh process, so the high-water mark is
// the gather's own and not whatever ran earlier in the test runner.
//   bun transcript-budget-child.ts <telemetry|usage|schedules> <projectsDir> <botDir> <nowIso> [repoRoot]

import { join } from 'node:path'

const [what, projectsDir, botDir, nowIso, root = join(import.meta.dir, '..', '..')] = process.argv.slice(2)
const { gatherTelemetry } = await import(join(root, 'src/lib/claude/telemetry.ts'))
const { gatherUsage, encodeProjectDir } = await import(join(root, 'src/commands/usage.ts'))
const now = new Date(nowIso!)
const bots = [{ name: 'bigbot', dir: botDir! }]

const beforeKb = process.resourceUsage().maxRSS
let count = 0
if (what === 'telemetry') {
  const t = await gatherTelemetry({ claudeProjectsDir: projectsDir, bots, now, sinceHours: 24, maxEvents: 1_000_000 })
  count = t.summary.totalCalls
} else if (what === 'schedules') {
  const { readRuns, scheduleHistory } = await import(join(root, 'src/lib/bot/schedule-history.ts'))
  for (let poll = 0; poll < 5; poll++) {
    const runs = await readRuns(join(projectsDir!, encodeProjectDir(botDir!)), now.getTime())
    scheduleHistory([{ name: 'brief', cron: '0 * * * *' }], runs, now.getTime())
    count = runs.length
  }
} else {
  const u = await gatherUsage({ claudeProjectsDir: projectsDir, bots, now })
  count = u.totals.messages
}
const afterKb = process.resourceUsage().maxRSS
console.log(JSON.stringify({ beforeKb, afterKb, count }))
