// `seeyourai journal`: gist notes of past conversations, and the detached worker that writes them.
// What the commands are: their words, help and checks. What they do is loaded when one runs.

import type { Command } from '../command.ts'

const code = () => import('../journal-cli.ts')

const journal: Command = {
  name: 'journal',
  startsDaemon: false,
  help: [
    '  seeyourai journal <agent> --consolidate [--dry-run]   [this agent\'s folder] gather what is new by topic, as the daily pass does',
    '  seeyourai journal <agent> --rebuild --since YYYY-MM-DD (--dry-run | --confirm-calls N)   [this agent\'s folder] archive the notes and write them again from the conversations',
    '  seeyourai journal <agent> [--dry-run] [--since YYYY-MM-DD] [--show]   [this agent\'s folder] gist notes of past conversations: run what is due / backfill / print',
  ],
  run: (args, daemon) => code().then(m => m.journal(args, daemon)),
}

export const journalCommands: Command[] = [journal]
