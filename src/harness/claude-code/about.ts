import type { Harness } from '../adapter.ts'

export const CLAUDE_CODE: Harness = {
  kind: 'claude-code',
  label: 'Claude Code',
  aliases: ['claude'],
  defaultCmd: 'claude',
  sharesCmdWith: null,
  bin: 'claude',
  jobName: 'claude',
  modelFlags: ['--model'],
  reads: { claudeSkills: true, imports: true, instructions: 'CLAUDE.md', skills: ['.claude/skills', '.agents/skills'], rules: true, filled: false },
  drawsInputBox: true,
  messages: 'channels',
  takesClaudeSettings: true,
  usageWindows: { counts: 'model-family' },
  account: 'claude-plan',
  writesClaudeTranscript: true,
  trust: null,
  stockSkipsApprovals: false,
  ownPermissions: null,
  page: {
    name: 'Claude Code', asked: 'Claude Code', title: 'Model & effort', noModel: 'System default (no --model)', joins: 'switch', newAgent: 'plain', effort: 'flag',
    modelNote: ' Claude does not record effort, so that is the configured setting, unless changed in the session with /effort.',
    consent: 'This agent runs as you on this machine, in Claude Code\'s auto mode: routine work goes ahead without asking, and a check stops actions that look risky. What it does, it does with your account\'s rights. Turning permission checks off is a separate choice, per agent, in its Settings.', channelsFile: '.mcp.json',
    runLabel: null, modelList: true, 
    modelIds: 'friendly', lacks: [],
  },
}
