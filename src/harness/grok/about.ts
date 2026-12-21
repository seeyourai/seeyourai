import type { Harness } from '../adapter.ts'
import { ownPermissions, PROMPTS, USAGE } from '../shared/lacks.ts'

/** No `-m`: grok picks its own default model; the owner can add `-m <model>` in BOT_CMD. */
export const GROK: Harness = {
  kind: 'grok',
  label: 'Grok Build',
  aliases: ['grok-build'],
  // Jobs use the workspace sandbox. Agents run outside it so they can write to both their brain and data folders.
  defaultCmd: 'grok --always-approve --no-alt-screen',
  sharesCmdWith: null,
  bin: 'grok',
  jobName: 'grok',
  modelFlags: ['-m', '--model'],
  reads: { claudeSkills: false, imports: false, instructions: 'AGENTS.md', skills: ['.agents/skills', '.grok/skills'], rules: false, filled: false },
  drawsInputBox: false,
  messages: 'hooks',
  takesClaudeSettings: false,
  usageWindows: { counts: 'every' },
  account: 'own',
  writesClaudeTranscript: false,
  trust: { how: 'screen', whenMade: false },
  stockSkipsApprovals: true,
  ownPermissions: ownPermissions('Grok Build', 'grok-build'),
  page: {
    name: 'Grok Build', asked: 'Grok Build', title: 'Model', noModel: 'System default (no -m)', joins: 'switch', newAgent: 'plain', effort: null,
    modelNote: ' Third-party models inside Grok Build are billed separately.', consent: 'This agent runs as you on this machine in Grok Build. What it does, it does with your account\'s rights.', channelsFile: '.mcp.json', runLabel: 'Grok Build', modelList: true, cmdNote: 'This agent runs on Grok Build: its launch command is set in its .env (BOT_CMD), and its model is chosen in Model above.', reach: { id: 'grok-reach', text: 'Reached through its seeyourai setup in .grok/: web chat and mail are put in its inbox and handed over by its hooks, so it needs no channel in BOT_CMD. Telegram does not reach a Grok Build agent.' }, 
    modelIds: 'plain', lacks: [USAGE, PROMPTS],
  },
}
