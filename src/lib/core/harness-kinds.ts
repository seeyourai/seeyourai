// The agent tools a bot can run in its session (harness/which.ts says what each one is).

export const HARNESS_KINDS = ['claude-code', 'antigravity', 'grok', 'codex', 'pi', 'claude-agent-sdk'] as const
export type HarnessKind = (typeof HARNESS_KINDS)[number]
