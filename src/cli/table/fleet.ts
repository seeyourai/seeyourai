// `seeyourai fleet`: model, effort and restart for the bots on this computer (agents/fleet-change.ts).
// What the commands are: their words, help and checks. What they do is loaded when one runs.

import type { Command } from '../command.ts'

const code = () => import('../fleet.ts')

const fleet: Command = {
  name: 'fleet',
  help: [
    '  seeyourai fleet set-model <model> | set-effort <level> [--bots a,b] [--restart]',
    '  seeyourai fleet restart <agent>[,<agent>...] | --all',
    '                                       [whole computer] change the agents on this computer; from the lead agent (full scope);',
    '                                       rewrites <agent>.env outside each folder (applies on next restart unless --restart); each change waits for your OK on the dashboard',
    '  seeyourai fleet requests | approve <id> | decline <id>',
    '                                       [whole computer] the changes waiting for your OK',
  ],
  startsDaemon: false,
  run: (args, daemon) => code().then(m => m.fleet(args, daemon)),
}

export const fleetCommands: Command[] = [fleet]
