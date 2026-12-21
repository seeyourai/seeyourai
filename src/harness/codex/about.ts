import type { Harness } from '../adapter.ts'

/** Codex's own folder in the agent's. */
export const CODEX_DIR = '.codex'
import { ownPermissions, PROMPTS, USAGE } from '../shared/lacks.ts'

/** No `-m`: codex picks its own default model; the owner can add `-m <model>` (or `--oss`) in BOT_CMD. */
export const CODEX: Harness = {
  kind: 'codex',
  label: 'Codex',
  aliases: ['openai-codex'],
  defaultCmd: 'codex --dangerously-bypass-approvals-and-sandbox --no-alt-screen',
  sharesCmdWith: null,
  bin: 'codex',
  jobName: 'codex',
  modelFlags: ['-m', '--model'],
  reads: { claudeSkills: false, imports: false, instructions: 'AGENTS.md', skills: ['.agents/skills'], rules: false, filled: true },
  drawsInputBox: false,
  messages: 'hooks',
  takesClaudeSettings: false,
  usageWindows: { counts: 'every' },
  account: 'own',
  writesClaudeTranscript: false,
  trust: { how: 'config', whenMade: false },
  stockSkipsApprovals: true,
  ownPermissions: ownPermissions('Codex', 'codex'),
  page: {
    name: 'Codex', asked: 'Codex', title: 'Model & effort', noModel: 'System default (no -m)', joins: 'switch', newAgent: 'with-model', effort: 'choice',
    modelNote: '', consent: 'This agent runs as you on this machine in Codex. What it does, it does with your account\'s rights.', channelsFile: `${CODEX_DIR}/config.toml`, runLabel: 'Codex', modelList: true, cmdNote: 'This agent runs on Codex: its launch command is set in its .env (BOT_CMD), and its model is chosen in Model above.', reach: { id: 'codex-reach', text: 'Reached through its seeyourai setup in .codex/: web chat and mail are put in its inbox and handed over by its hooks, so it needs no channel in BOT_CMD. Telegram does not reach a Codex agent.' }, 
    modelIds: 'plain',
    lacks: [{ ...USAGE, text: 'Per-agent cost, token use and the signed-out alert are not shown.' }, PROMPTS],
  },
}
