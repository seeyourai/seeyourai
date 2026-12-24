// `seeyourai usage|limits`: tokens used, and how much of the Claude plan is left. Also the
// What the commands are: their words, help and checks. What they do is loaded when one runs.

import type { Command } from '../cli/command.ts'

const code = () => import('./cli.ts')

const usage: Command = {
  name: 'usage',
  help: [
    '  seeyourai usage [--json]             [whole computer] what your agents, their jobs and clones cost at API prices, on all accounts and computers; then per agent here',
    '  seeyourai usage --since 24h [--by trigger|card|where] [--json]   [whole computer] the last N hours: what started each turn, which cards, where it ran, each with its cost and share',
  ],
  run: (args, daemon) => code().then(m => m.usage(args, daemon)),
}

const limits: Command = {
  name: 'limits',
  startsDaemon: false,
  help: [
    '  seeyourai limits --history [--account A] [--json]   [whole computer] the 7-day meter per Claude account over time: burn rate, pace, projection, $ per 1% (estimates)',
    '  seeyourai limits [--json] [--fresh] [--advice]   [whole computer] how much of the Claude, Antigravity, Grok and Codex plans is left',
    '        (--advice adds the model-facing steer; an agent asks for this itself via its claude-plan-limits skill)',
    '        (agents are told it at session start by default; PLAN_LIMIT_CONTEXT=off|session|on per agent changes that)',
  ],
  run: (args, daemon) => code().then(m => m.limits(args, daemon)),
}

export const planCommands: Command[] = [usage, limits]
