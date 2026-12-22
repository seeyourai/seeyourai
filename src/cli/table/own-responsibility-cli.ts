// `seeyourai responsibility [on|off|status]` (the same setting as the Computers page) and `seeyourai signing`: what
// macOS's privacy warnings do about seeyourai.
// What the commands are: their words, help and checks. What they do is loaded when one runs.

import type { Command } from '../command.ts'

const code = () => import('../own-responsibility-cli.ts')
const signingCode = () => import('../signing-cli.ts')

const responsibility: Command = {
  name: 'responsibility',
  startsDaemon: false, // a settings-file write: install.sh calls it on a --no-daemon install too
  help: [
    '  seeyourai responsibility [on|off|status]   [whole computer] macOS warnings name each agent (Claude Code, Codex) instead of seeyourai;',
    '                                       takes effect at each agent\'s next restart. macOS only, on for new installs',
  ],
  run: (args, daemon) => code().then(m => m.responsibility(args, daemon)),
}

const signing: Command = {
  name: 'signing',
  startsDaemon: false, // signs a file and writes a setting; the owner restarts the dashboard
  help: [
    '  seeyourai signing [status|on|off]          [whole computer] sign seeyourai on this Mac so macOS keeps its privacy answers across updates;',
    '                                       on and off ask for the owner, at a terminal. macOS only, off unless turned on',
  ],
  run: (args, daemon) => signingCode().then(m => m.signing(args, daemon)),
}

export const ownResponsibilityCommands: Command[] = [responsibility, signing]
