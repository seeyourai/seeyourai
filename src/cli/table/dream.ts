// `seeyourai dream <agent> --dry-run`: see what the nightly dream would read (brain-care/dream-plan.ts).
// What the commands are: their words, help and checks. What they do is loaded when one runs.

import type { Command } from '../command.ts'

const code = () => import('../dream.ts')

const dream: Command = {
  name: 'dream',
  startsDaemon: false,
  help: [
    '  seeyourai dream <agent> --dry-run [--backfill]   [whole computer] what the nightly dream would read since its last marker: counts per source and the chunks, no model call; --backfill reads all history (no day limit)',
    '  seeyourai dream <agent> --read [--backfill]      [whole computer] read the day now: each chunk goes to a tool-less model call, what is worth keeping becomes notes in the brain-changes queue (owner items queued, the rest quarantined); then, when 3+ memory notes are about one kind of work, it may propose one skill for review; one run at a time per agent',
  ],
  run: (args, daemon) => code().then(m => m.dream(args, daemon)),
}

export const dreamCommands: readonly Command[] = [dream]
