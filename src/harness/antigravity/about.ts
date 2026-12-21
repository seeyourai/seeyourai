import type { Harness } from '../adapter.ts'
import { ownPermissions, PROMPTS, USAGE } from '../shared/lacks.ts'

export const ANTIGRAVITY: Harness = {
  kind: 'antigravity',
  label: 'Antigravity',
  aliases: ['agy'],
  defaultCmd: 'agy --dangerously-skip-permissions',
  sharesCmdWith: null,
  bin: 'agy',
  jobName: 'antigravity',
  modelFlags: ['--model'],
  reads: { claudeSkills: false, imports: false, instructions: 'AGENTS.md', skills: ['.agents/skills'], rules: false, filled: true },
  drawsInputBox: false,
  messages: 'hooks',
  takesClaudeSettings: false,
  usageWindows: { counts: 'named', word: 'gemini' },
  account: 'own',
  writesClaudeTranscript: false,
  trust: { how: 'config', whenMade: true },
  stockSkipsApprovals: true,
  ownPermissions: ownPermissions('Antigravity', 'antigravity'),
  page: {
    name: 'Antigravity', asked: 'agy', title: 'Model & effort', noModel: 'System default (agy chooses)', joins: 'switch', newAgent: 'plain', effort: 'in-model',
    modelNote: ' The effort is part of each model.', consent: 'This agent runs as you on this machine in Antigravity. What it does, it does with your account\'s rights.', channelsFile: '.mcp.json', runLabel: 'Antigravity', modelList: true, cmdNote: 'This agent runs on Antigravity: its model is chosen in Model & effort above.', reach: { id: 'agy-reach', text: 'Reached through its seeyourai plugin: web chat and mail are put in its inbox and handed over by its hooks, so it needs no channel in BOT_CMD. Telegram does not reach an Antigravity agent yet.' }, 
    modelIds: 'with-effort', lacks: [USAGE, PROMPTS],
  },
}
