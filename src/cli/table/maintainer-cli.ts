// `seeyourai internal steward …` (was: maintainer): this computer's Steward (docs/STEWARD.md).
// What the commands are: their words, help and checks. What they do is loaded when one runs.

import type { Command } from '../command.ts'
import { isAgentSession } from '../../lib/core/agent-session.ts'
import { SEEYOURAI_HOME } from '../home.ts'

const code = () => import('../maintainer-cli.ts')

/** Whether `internal steward <verb>` needs the dashboard service up: the verbs that ask it, or make the Steward. */
export const hostStartsDaemon = (args: readonly string[]): boolean => args[0] === 'propose' || args[0] === 'do' || args[0] === 'ensure' || args[0] === 'on'

/** Is this the Steward's own session? Outside an agent's session it is not, with nothing more loaded. Inside, the Steward is looked
 *  up: with require, because whether a command starts the dashboard is asked without waiting (no top-level await below it). */
export function inHostSession(): boolean {
  if (!isAgentSession(process.env)) return false
  const { maintainerOf } = require('../../host/index.ts') as typeof import('../../host/index.ts')
  const host = maintainerOf(SEEYOURAI_HOME)
  return !!host && host.name === (process.env.BOT_NAME ?? '').trim()
}

const renamed: Command = {
  name: 'maintainer',
  startsDaemon: args => hostStartsDaemon(args) && inHostSession(),
  run: (args, daemon) => code().then(m => m.renamed(args, daemon)),
}

export const maintainerCommands: Command[] = [renamed]
