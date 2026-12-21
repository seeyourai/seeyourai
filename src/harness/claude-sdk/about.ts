import type { Harness } from '../adapter.ts'
import { ownPermissions, TELEGRAM } from '../shared/lacks.ts'

/**
 * The Claude Agent SDK with the agent's own API key. Its runner is `seeyourai internal sdk-runner`,
 * started by the watchdog; defaultCmd only names it, BOT_CMD stays the Claude Code profile.
 */
export const CLAUDE_AGENT_SDK: Harness = {
  kind: 'claude-agent-sdk',
  label: 'Claude Agent SDK',
  aliases: ['agent-sdk'],
  defaultCmd: 'seeyourai internal sdk-runner',
  sharesCmdWith: 'claude-code',
  bin: null,
  // Its jobs and copies run in Claude Code (the same profile).
  jobName: 'claude',
  modelFlags: ['--model'],
  reads: { claudeSkills: true, imports: false, instructions: 'CLAUDE.md', skills: ['.claude/skills', '.agents/skills'], rules: false, filled: false },
  drawsInputBox: false,
  messages: 'runner',
  takesClaudeSettings: false,
  usageWindows: null,
  account: 'api-key',
  writesClaudeTranscript: false,
  trust: null,
  // As before: the words name Antigravity (docs/design/harness-interface.md, oddities).
  stockSkipsApprovals: false,
  ownPermissions: ownPermissions('Antigravity', 'antigravity'),
  page: {
    name: 'Agent SDK', asked: 'Agent SDK', title: 'Runs on', noModel: null, joins: 'key', newAgent: null, effort: null, modelNote: '',
    channelsFile: '.mcp.json',
    runLabel: 'Agent SDK', modelList: false, 
    modelIds: 'plain', lacks: [TELEGRAM],
  },
}
