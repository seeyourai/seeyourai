// `seeyourai memory-inbox`: review the notes Claude Code saved for an agent (brain-care/inbox-cli.ts).
// What the commands are: their words, help and checks. What they do is loaded when one runs.

import type { Command } from '../command.ts'

const code = () => import('../memory-inbox.ts')

const memoryInbox: Command = {
  name: 'memory-inbox',
  startsDaemon: false,
  help: [
    '  seeyourai memory-inbox list [--bot NAME]   [this agent\'s folder] the notes Claude Code saved for the agent, waiting for review',
    '  seeyourai memory-inbox done <file> --as fold|drop|ask [--bot NAME]   [this agent\'s folder] settle a note: fold (into your own memory) and drop remove it, ask sets it aside for your owner',
  ],
  run: (args, daemon) => code().then(m => m.memoryInbox(args, daemon)),
}

export const memoryInboxCommands: readonly Command[] = [memoryInbox]
