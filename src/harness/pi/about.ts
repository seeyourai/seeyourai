import type { Harness } from '../adapter.ts'
import { ownPermissions, PROMPTS, TELEGRAM, USAGE } from '../shared/lacks.ts'

/**
 * Pi, the minimal open-source coding agent (@earendil-works/pi-coding-agent). It has no permission prompts, so
 * the flag only keeps it from waiting on a project-trust question at startup. The model is not named here: a
 * local one is declared with BOT_PROVIDER_MODEL (harness/pi/program.ts), else Pi uses its own default.
 */
export const PI: Harness = {
  kind: 'pi',
  label: 'Pi',
  aliases: ['pi-coding-agent'],
  defaultCmd: 'pi --no-approve',
  sharesCmdWith: null,
  bin: 'pi',
  // A copy of a Pi agent runs Claude Code.
  jobName: null,
  modelFlags: ['--model'],
  reads: { claudeSkills: false, imports: false, instructions: 'AGENTS.md', skills: ['.agents/skills'], rules: false, filled: true },
  drawsInputBox: false,
  messages: 'none',
  takesClaudeSettings: false,
  usageWindows: null,
  account: 'own',
  writesClaudeTranscript: false,
  trust: null,
  // As before: the words name Antigravity (docs/design/harness-interface.md, oddities).
  stockSkipsApprovals: false, // As before, though `pi --no-approve` skips them too (docs/design/harness-interface.md, oddities).
  ownPermissions: ownPermissions('Antigravity', 'antigravity'),
  page: {
    // Set by hand (BOT_HARNESS=pi): shown, never a switch target.
    name: 'Pi (experimental)', asked: 'Pi (experimental)', title: 'Model', noModel: null, joins: 'by-hand', newAgent: null, effort: null, modelNote: '',
    channelsFile: '.mcp.json', runLabel: 'Pi (experimental)', install: 'npm install -g --ignore-scripts @earendil-works/pi-coding-agent', modelList: true, 
    modelIds: 'plain', lacks: [TELEGRAM, USAGE, PROMPTS],
  },
}
