// `seeyourai credit-ai [on|off]`: whether commits and pull requests credit the AI (lib/bot/attribution.ts).
// What the commands are: their words, help and checks. What they do is loaded when one runs.

import type { Command } from '../command.ts'

const code = () => import('../credit-ai.ts')

const creditAi: Command = {
  name: 'credit-ai',
  startsDaemon: false,
  help: [
    '  seeyourai credit-ai [on|off]         [whole computer] credit the AI in commits and pull requests? off = no Co-Authored-By line or session link from any Claude Code agent, clone or job; applies at an agent\'s next restart',
  ],
  run: (args, daemon) => code().then(m => m.creditAi(args, daemon)),
}

export const creditAiCommands: readonly Command[] = [creditAi]
