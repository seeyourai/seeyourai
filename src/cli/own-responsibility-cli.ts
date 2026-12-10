// `seeyourai responsibility [on|off|status]`: the same setting as the Computers page.

import { ownResponsibilitySupported, readOwnResponsibility, writeOwnResponsibility } from '../lib/bot/own-responsibility.ts'
import { die, SEEYOURAI_HOME } from './context.ts'
import type { Command } from './command.ts'

const responsibility: Command = {
  name: 'responsibility',
  help: [
    '  seeyourai responsibility [on|off|status]   [whole computer] macOS warnings name each agent (Claude Code, Codex) instead of seeyourai;',
    '                                       takes effect at each agent\'s next start. macOS only, off by default',
  ],
  run: async args => {
    const sub = args[0] ?? 'status'
    if (!['on', 'off', 'status'].includes(sub)) die('usage: seeyourai responsibility [on|off|status]')
    if (!ownResponsibilitySupported()) die('this only applies on macOS')
    if (sub !== 'status') writeOwnResponsibility(SEEYOURAI_HOME, sub === 'on')
    process.stdout.write(`agents answer for themselves in macOS warnings: ${readOwnResponsibility(SEEYOURAI_HOME) ? 'on' : 'off'}${sub === 'status' ? '' : " (applies at each agent's next start)"}\n`)
  },
}

export const ownResponsibilityCommands: Command[] = [responsibility]
