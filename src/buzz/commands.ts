// `seeyourai buzz status | on | off`: which agents the Buzz chat app may reach (lib/buzz).
// What the commands are: their words, help and checks. What they do is loaded when one runs.

import type { Command } from '../cli/command.ts'

const code = () => import('./cli-commands.ts')

const buzz: Command = {
  name: 'buzz',
  startsDaemon: false,
  help: [
    '  seeyourai buzz status                [whole computer] which agents Buzz may reach, and whether each has the channel running',
    '  seeyourai buzz on [--all | AGENT…] [--no-restart]  [whole computer] let Buzz reach all agents (also ones made later) or just these; a running one is restarted (once between turns) to load it',
    '  seeyourai buzz off AGENT… [--no-restart]           [whole computer] take Buzz off these agents (a running one is restarted to unload it)',
  ],
  run: (args, daemon) => code().then(m => m.buzz(args, daemon)),
}

export const buzzCommands: Command[] = [buzz]
