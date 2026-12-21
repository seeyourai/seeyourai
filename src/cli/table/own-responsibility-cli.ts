// `seeyourai responsibility [on|off|status]`: the same setting as the Computers page.
// What the commands are: their words, help and checks. What they do is loaded when one runs.

import type { Command } from '../command.ts'

const code = () => import('../own-responsibility-cli.ts')

const responsibility: Command = {
  name: 'responsibility',
  startsDaemon: false, // a settings-file write: install.sh calls it on a --no-daemon install too
  help: [
    '  seeyourai responsibility [on|off|status]   [whole computer] macOS warnings name each agent (Claude Code, Codex) instead of seeyourai;',
    '                                       takes effect at each agent\'s next restart. macOS only, on for new installs',
  ],
  run: (args, daemon) => code().then(m => m.responsibility(args, daemon)),
}

export const ownResponsibilityCommands: Command[] = [responsibility]
