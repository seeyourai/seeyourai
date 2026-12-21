// `seeyourai memory-inbox`: review the notes Claude Code saved for an agent (brain-care/inbox-cli.ts).

import { runMemoryInboxCli } from '../brain-care/app.ts'
import { SEEYOURAI_HOME } from './context.ts'
import type { Command } from './command.ts'

/** What `memoryInbox` does (its words and help: ./table/memory-inbox.ts). */
export const memoryInbox: Command['run'] = async args => {
  const code = await runMemoryInboxCli(args, { home: SEEYOURAI_HOME, env: process.env, cwd: process.cwd(), write: s => process.stdout.write(s) })
  if (code) process.exitCode = code
}
