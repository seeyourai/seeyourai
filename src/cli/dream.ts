// `seeyourai dream <agent> --dry-run`: see what the nightly dream would read (commands/dream.ts).

import { formatDreamPlan, gatherDreamPlan } from '../commands/dream.ts'
import { dreamRead, formatDreamRead } from '../commands/dream-extract.ts'
import { dreamCaps } from '../lib/bot/dream-read.ts'
import { claudeOneshot, killOneshotsOnExit } from '../lib/claude/claude-oneshot.ts'
import { makeLogger } from '../lib/core/log.ts'
import { journalTokenPath } from '../commands/journal-run.ts'
import { die, resolveBot } from './context.ts'
import type { Command } from './command.ts'

const dream: Command = {
  name: 'dream',
  startsDaemon: false,
  help: [
    '  seeyourai dream <agent> --dry-run [--backfill]   [whole computer] what the nightly dream would read since its last marker: counts per source and the chunks, no model call; --backfill reads all history (no day limit)',
    '  seeyourai dream <agent> --read [--backfill]      [whole computer] read the day now: each chunk goes to a tool-less model call, what is worth keeping becomes notes in the brain-changes queue (owner items queued, the rest quarantined); then, when 3+ memory notes are about one kind of work, it may propose one skill for review; one run at a time per agent',
  ],
  run: async args => {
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
  },
}

export const dreamCommands: readonly Command[] = [dream]
