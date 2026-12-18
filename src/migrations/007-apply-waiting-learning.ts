import { botRefs, botsDirOf } from '../lib/bot/bot-roster.ts'
import { readBrain, runMigrations, type Migration, type MigrationResult } from '../lib/core/migrations.ts'
import { appliesOnItsOwn, applyWaiting } from '../lib/jobs/auto-apply.ts'
import { listChanges } from '../lib/jobs/brain-changes.ts'
import { ownWorkAutoFor } from '../lib/jobs/learn-auto.ts'

/**
 * Apply, then review (lib/jobs/auto-apply.ts): what each agent had waiting from its own trusted work before this release
 * (its jobs' notes and skills) is saved now, each marked as saved by the upgrade, so the owner sees it in the
 * feed and can request changes. Never touched: held changes from outside input, records with no trust stamp (older than
 * the stamp), rewrites, a rule an agent proposed, dream skills, anything from a copy (instance:), and any agent whose setting is off (or, unset, that others reach).
 * The day's caps apply. A change that cannot be saved (stale, a file in the way) stays waiting. Every one is logged.
 * Safe to run again.
 */
export const applyWaitingLearning: Migration = {
  id: '007-apply-waiting-learning',
  description: 'Save what each agent had waiting from its own work (not outside input), as saved on its own, for review in the feed',
  dryRun: async ctx => {
    const lines: string[] = []
    const now = Date.now()
    for (const ref of await botRefs({ botsDir: botsDirOf(ctx.home), seeyouraiHome: ctx.home, includeDeclared: true })) {
      if (!await ownWorkAutoFor(ctx.home, ref.name)) continue
      let n = 0
      for (const r of await listChanges(ctx.home, ref.name, now)) if (await appliesOnItsOwn(r, ctx.home, now, { upgrade: true })) n++
      if (n) lines.push(`would save ${n} waiting change${n === 1 ? '' : 's'} for ${ref.name}`)
    }
    return lines.length ? lines : ['nothing waiting to save']
  },
  run: async ctx => {
    const lines: string[] = []
    for (const ref of await botRefs({ botsDir: botsDirOf(ctx.home), seeyouraiHome: ctx.home, includeDeclared: true })) {
      const done = await applyWaiting({ home: ctx.home, botsDir: botsDirOf(ctx.home), agent: ref.name, agentDir: ref.dir, now: Date.now(), upgrade: true, log: l => lines.push(l) })
      if (done.length) lines.push(`saved ${done.length} waiting change${done.length === 1 ? '' : 's'} for ${ref.name}: ${done.map(r => r.id).join(', ')}`)
    }
    return lines.length ? lines : ['nothing waiting to save']
  },
}

/** The daemon runs it once at start, so it never waits for `seeyourai migrate` (it is recorded, so it runs once). */
export async function runApplyWaitingOnce(home: string, version: string): Promise<MigrationResult[]> {
  if ((await readBrain(home)).applied.some(a => a.id === applyWaitingLearning.id)) return []
  return runMigrations([applyWaitingLearning], { home, version })
}
