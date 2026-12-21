// `seeyourai responsibility [on|off|status]`: the same setting as the Computers page.

import { ownResponsibilitySupported, readOwnResponsibility, writeOwnResponsibility } from '../lib/bot/own-responsibility.ts'
import { die, SEEYOURAI_HOME } from './context.ts'
import type { Command } from './command.ts'

/** What `responsibility` does (its words and help: ./table/own-responsibility-cli.ts). */
export const responsibility: Command['run'] = async args => {
  const sub = args[0] ?? 'status'
  if (!['on', 'off', 'status'].includes(sub)) die('usage: seeyourai responsibility [on|off|status]')
  if (!ownResponsibilitySupported()) die('this only applies on macOS')
  if (sub !== 'status') writeOwnResponsibility(SEEYOURAI_HOME, sub === 'on')
  process.stdout.write(`agents answer for themselves in macOS warnings: ${readOwnResponsibility(SEEYOURAI_HOME) ? 'on' : 'off'}${sub === 'status' ? '' : " (applies at each agent's next restart)"}\n`)
}
