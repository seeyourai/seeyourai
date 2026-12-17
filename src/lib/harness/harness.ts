// Which agent tool a bot runs in its session, and the few things the rest of seeyourai has to ask
// that tool about. Today every bot runs Claude Code; BOT_HARNESS=antigravity runs Google's
// Antigravity CLI (`agy`) instead, which is experimental (docs/AGENT-TOOLS.md#antigravity), BOT_HARNESS=grok
// runs xAI's Grok Build (`grok`, docs/AGENT-TOOLS.md#grok-build), and BOT_HARNESS=codex runs OpenAI's Codex CLI
// (`codex`, docs/AGENT-TOOLS.md#codex), all experimental. BOT_HARNESS=claude-agent-sdk runs the Claude Agent
// SDK with an Anthropic API key (lib/harness/sdk.ts, docs/design/agent-sdk-harness.md), also
// experimental: its runner is fixed and BOT_CMD is never evaluated for it. BOT_HARNESS=pi runs the
// open-source Pi coding agent (`pi`, docs/AGENT-TOOLS.md#pi), also experimental.
//
// One answer per question, so a caller never tests the tool by name for these: its name for
// people and what to launch when BOT_CMD is empty. The rest of what differs (launch, delivery,
// busy or idle, readiness) is in lib/harness/antigravity.ts and the callers that branch on
// `kind`. Pure: no file is read here.

import type { EnvRecord } from '../bot/env-file.ts'

export const HARNESS_KEY = 'BOT_HARNESS'

export const HARNESS_KINDS = ['claude-code', 'antigravity', 'grok', 'codex', 'pi', 'claude-agent-sdk'] as const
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
  // Jobs use the workspace sandbox. Agents run outside it so they can write to both their brain and data folders.
  defaultCmd: 'grok --always-approve --no-alt-screen',
}

/** No `-m`: codex picks its own default model; the owner can add `-m <model>` (or `--oss`) in BOT_CMD. */
export const CODEX: Harness = {
  kind: 'codex',
  label: 'Codex',
  defaultCmd: 'codex --dangerously-bypass-approvals-and-sandbox --no-alt-screen',
}

/**
 * Pi, the minimal open-source coding agent (@earendil-works/pi-coding-agent). It has no permission prompts, so
 * the flag only keeps it from waiting on a project-trust question at startup. The model is not named here: a
 * local one is declared with BOT_PROVIDER_MODEL (lib/harness/pi.ts), else Pi uses its own default.
 */
export const PI: Harness = {
  kind: 'pi',
  label: 'Pi',
  defaultCmd: 'pi --no-approve',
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
  pi: PI,
  'pi-coding-agent': PI,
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

/** Flags a freshly made Claude Code agent's BOT_CMD carries (commands/bots.ts renderBotEnvScaffold). */
const STOCK_FLAGS = new Set(['--permission-mode', '--dangerously-skip-permissions', '--allow-dangerously-skip-permissions', '--no-chrome', '--remote-control', '--channels', '--dangerously-load-development-channels'])
const STOCK_VALUES = new Set(['auto', 'bypassPermissions'])

/**
 * True for a plain Claude Code launch command as seeyourai itself writes it for a new agent
 * (`claude`, plus the permission flags and channels): nothing the owner added. Any other flag,
 * a model, an env prefix or shell syntax means it was edited by hand.
 */
export function isStockClaudeCmd(cmd: string): boolean {
  const tokens = cmd.trim().split(/\s+/).map(t => t.replace(/^['"]|['"]$/g, '')).filter(Boolean)
  if (tokens[0] !== 'claude') return false
  const rest = tokens.slice(1)
  let after = ''
  return rest.every(t => {
    const flag = STOCK_FLAGS.has(t)
    const ok = flag || (after === '--permission-mode' && STOCK_VALUES.has(t)) || (/channels$/.test(after) && /^(server|plugin):[\w@.:-]+$/.test(t))
    if (flag) after = t
    return ok
  })
}

/**
 * The command to launch for a declaration. A stock Claude Code BOT_CMD next to a BOT_HARNESS that
 * names another tool is ignored (the tool's own default runs): it is what `agent add` or an older
 * `agent new` wrote, not a choice. A BOT_CMD the owner edited is never overridden; it is kept and a
 * warning says it looks like the wrong tool's. The SDK harness never evaluates BOT_CMD.
 */
export function launchCmdOf(raw: EnvRecord, harness: Harness): { cmd: string; warning?: string } {
  const set = raw.BOT_CMD?.trim()
  if (!set) return { cmd: harness.defaultCmd }
  if (harness.kind === 'claude-code' || harness.kind === 'claude-agent-sdk') return { cmd: set }
  if (set.split(/\s+/)[0] !== 'claude') return { cmd: set }
  if (isStockClaudeCmd(set)) return { cmd: harness.defaultCmd }
  return {
    cmd: set,
    warning: `${HARNESS_KEY}=${raw[HARNESS_KEY]} (${harness.label}) but BOT_CMD launches Claude Code and was edited by hand, so it is used as written. Remove BOT_CMD to launch ${harness.label}, or set ${HARNESS_KEY} to claude-code.`,
  }
}
