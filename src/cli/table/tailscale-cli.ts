// `seeyourai tailscale [status|always|after-restart|off]`: the same setting as on the computer's page.
// What the command is: its words and help. What it does is loaded when it runs.

import type { Command } from '../command.ts'

const code = () => import('../tailscale-cli.ts')

export const tailscaleCommands: Command[] = [{
  name: 'tailscale',
  startsDaemon: false, // reads or writes a setting
  help: [
    '  seeyourai tailscale [status]               [whole computer] keep Tailscale connected: the setting, and when it last had to act',
    '  seeyourai tailscale always|after-restart|off   reconnect it whenever it is off, only when it comes back off after a restart, or never;',
    '                                       asks for the owner, at a terminal',
  ],
  run: (args, daemon) => code().then(m => m.tailscale(args, daemon)),
}]
