// `seeyourai dream <agent> --dry-run`: see what the nightly dream would read (brain-care/dream-plan.ts).

import { formatDreamPlan, gatherDreamPlan, dreamRead, formatDreamRead, dreamCaps } from '../brain-care/app.ts'
import { claudeOneshot, killOneshotsOnExit } from '../lib/claude/claude-oneshot.ts'
import { makeLogger } from '../lib/core/log.ts'
import { journalTokenPath } from '../journal/run.ts'
import { die, resolveBot } from './context.ts'
import type { Command } from './command.ts'

/** What `dream` does (its words and help: ./table/dream.ts). */
export const dream: Command['run'] = async args => {
  const name = args.find(a => !a.startsWith('-'))
  if (!name) return die('usage: seeyourai dream <agent> --dry-run | --read')
  const read = args.includes('--read')
  if (!read && !args.includes('--dry-run')) return die('usage: seeyourai dream <agent> --dry-run | --read [--backfill]')
  const ctx = await resolveBot(name)
  const backfill = args.includes('--backfill')
  if (read && !args.includes('--dry-run')) {
    killOneshotsOnExit()
    const res = await dreamRead(ctx, makeLogger(ctx.logFile), { ask: claudeOneshot({ path: ctx.childEnv.PATH, tokenFile: journalTokenPath(ctx.seeyouraiHome) }) }, { backfill })
    process.stdout.write(formatDreamRead(ctx.botName, res))
    if (res.outcome === 'failed') process.exitCode = 1
    return
  }
  process.stdout.write(formatDreamPlan(ctx.botName, await gatherDreamPlan(ctx, Date.now(), { backfill }), { backfill, maxDays: dreamCaps(ctx.raw).maxDays }))
}
