// `seeyourai memory-inbox`: review the notes Claude Code saved for an agent (commands/memory-inbox-cli.ts).

import { runMemoryInboxCli } from '../commands/memory-inbox-cli.ts'
import { SEEYOURAI_HOME } from './context.ts'
import type { Command } from './command.ts'

const memoryInbox: Command = {
  name: 'memory-inbox',
  startsDaemon: false,
  help: [
    '  seeyourai memory-inbox list [--bot NAME]   [this agent\'s folder] the notes Claude Code saved for the agent, waiting for review',
    '  seeyourai memory-inbox done <file> --as fold|drop|ask [--bot NAME]   [this agent\'s folder] settle a note: fold (into your own memory) and drop remove it, ask sets it aside for your owner',
  ],
  run: async args => {
    const code = await runMemoryInboxCli(args, { home: SEEYOURAI_HOME, env: process.env, cwd: process.cwd(), write: s => process.stdout.write(s) })
    if (code) process.exitCode = code
  },
}

export const memoryInboxCommands: readonly Command[] = [memoryInbox]
