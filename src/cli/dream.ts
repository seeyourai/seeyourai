// `seeyourai dream <agent> --dry-run`: see what the nightly dream would read (commands/dream.ts).

import { formatDreamPlan, gatherDreamPlan } from '../commands/dream.ts'
import { dreamCaps } from '../lib/bot/dream-read.ts'
import { die, resolveBot } from './context.ts'
import type { Command } from './command.ts'

const dream: Command = {
  name: 'dream',
  startsDaemon: false,
  help: ['  seeyourai dream <agent> --dry-run [--backfill]   [whole computer] what the nightly dream would read since its last marker: counts per source and the chunks, no model call; --backfill reads all history (no day limit)'],
  run: async args => {
    const name = args.find(a => !a.startsWith('-'))
    if (!name) return die('usage: seeyourai dream <agent> --dry-run')
    if (!args.includes('--dry-run')) return die('only --dry-run is built so far: seeyourai dream <agent> --dry-run')
    const ctx = await resolveBot(name)
    const backfill = args.includes('--backfill')
    process.stdout.write(formatDreamPlan(ctx.botName, await gatherDreamPlan(ctx, Date.now(), { backfill }), { backfill, maxDays: dreamCaps(ctx.raw).maxDays }))
  },
}

export const dreamCommands: readonly Command[] = [dream]
