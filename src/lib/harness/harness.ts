// Which agent tool a bot runs in its session, and the few things the rest of seeyourai has to ask
// that tool about. Today every bot runs Claude Code; BOT_HARNESS=antigravity runs Google's
// Antigravity CLI (`agy`) instead, which is experimental (docs/ANTIGRAVITY.md), BOT_HARNESS=grok
// runs xAI's Grok Build (`grok`, docs/GROK.md), and BOT_HARNESS=codex runs OpenAI's Codex CLI
// (`codex`, docs/CODEX.md), all experimental. BOT_HARNESS=claude-agent-sdk runs the Claude Agent
// SDK with an Anthropic API key (lib/harness/sdk.ts, docs/design/agent-sdk-harness.md), also
// experimental: its runner is fixed and BOT_CMD is never evaluated for it.
//
// One answer per question, so a caller never tests the tool by name for these: its name for
// people and what to launch when BOT_CMD is empty. The rest of what differs (launch, delivery,
// busy or idle, readiness) is in lib/harness/antigravity.ts and the callers that branch on
// `kind`. Pure: no file is read here.

import type { EnvRecord } from '../bot/env-file.ts'

export const HARNESS_KEY = 'BOT_HARNESS'

export const HARNESS_KINDS = ['claude-code', 'antigravity', 'grok', 'codex', 'claude-agent-sdk'] as const
export type HarnessKind = (typeof HARNESS_KINDS)[number]

export interface Harness {
  kind: HarnessKind
  /** The tool's own name, for people: "Claude Code", "Antigravity". */
  label: string
  /** BOT_CMD when the declaration has none. */
  defaultCmd: string
}

export const CLAUDE_CODE: Harness = {
  kind: 'claude-code',
  label: 'Claude Code',
  defaultCmd: 'claude',
}

export const ANTIGRAVITY: Harness = {
  kind: 'antigravity',
  label: 'Antigravity',
  defaultCmd: 'agy --dangerously-skip-permissions',
}

/** No `-m`: grok picks its own default model; the owner can add `-m <model>` in BOT_CMD. */
export const GROK: Harness = {
  kind: 'grok',
  label: 'Grok Build',
  defaultCmd: 'grok --always-approve --no-alt-screen',
}

/** No `-m`: codex picks its own default model; the owner can add `-m <model>` (or `--oss`) in BOT_CMD. */
export const CODEX: Harness = {
  kind: 'codex',
  label: 'Codex',
  defaultCmd: 'codex --dangerously-bypass-approvals-and-sandbox --no-alt-screen',
}

/**
 * The Claude Agent SDK with the agent's own API key. Its runner is `seeyourai internal sdk-runner`,
 * started by the watchdog; defaultCmd only names it, BOT_CMD stays the Claude Code profile.
 */
export const CLAUDE_AGENT_SDK: Harness = {
  kind: 'claude-agent-sdk',
  label: 'Claude Agent SDK',
  defaultCmd: 'seeyourai internal sdk-runner',
}

export interface HarnessChoice {
  harness: Harness
  /** The declaration names a tool this seeyourai does not know: it is not launched. */
  error?: string
}

const NAMES: Record<string, Harness> = {
  '': CLAUDE_CODE,
  claude: CLAUDE_CODE,
  'claude-code': CLAUDE_CODE,
  antigravity: ANTIGRAVITY,
  agy: ANTIGRAVITY,
  grok: GROK,
  'grok-build': GROK,
  codex: CODEX,
  'openai-codex': CODEX,
  'claude-agent-sdk': CLAUDE_AGENT_SDK,
  'agent-sdk': CLAUDE_AGENT_SDK,
}

/** The tool a declaration asks for. Unset is Claude Code, as before there was a choice. */
export function harnessOf(raw: EnvRecord): HarnessChoice {
  const asked = (raw[HARNESS_KEY] ?? '').trim().toLowerCase()
  const harness = NAMES[asked]
  if (harness) return { harness }
  return { harness: CLAUDE_CODE, error: `${HARNESS_KEY}=${raw[HARNESS_KEY]} is not a tool this seeyourai knows (${HARNESS_KINDS.join(', ')})` }
}
