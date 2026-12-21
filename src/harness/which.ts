// Which AI program an agent runs, by name: small, for code that must stay light. What each program can do is asked of ./index.ts.
//
// Unset is Claude Code. BOT_HARNESS names another, all experimental (docs/AGENT-TOOLS.md): antigravity, grok, codex, pi, or
// claude-agent-sdk, whose runner is fixed: BOT_CMD is never evaluated for it. Pure: no file is read here.

import { CLAUDE_CODE } from './claude-code/about.ts'
import { ANTIGRAVITY } from './antigravity/about.ts'
import { GROK } from './grok/about.ts'
import { CODEX } from './codex/about.ts'
import { PI } from './pi/about.ts'
import { CLAUDE_AGENT_SDK } from './claude-sdk/about.ts'
import type { Harness, JobTool } from './adapter.ts'
import type { EnvRecord } from '../lib/core/env-file.ts'
import { HARNESS_KINDS, type HarnessKind } from '../lib/core/harness-kinds.ts'

export const HARNESS_KEY = 'BOT_HARNESS'

export { ANTIGRAVITY, CLAUDE_AGENT_SDK, CLAUDE_CODE, CODEX, GROK, PI }
export type { Harness }

export interface HarnessChoice {
  harness: Harness
  /** The declaration names a tool this seeyourai does not know: it is not launched. */
  error?: string
}

/** Every program's facts, in the order a list shows them. */
export const HARNESSES: readonly Harness[] = [CLAUDE_CODE, CLAUDE_AGENT_SDK, ANTIGRAVITY, GROK, CODEX, PI]

const NAMES: Record<string, Harness> = Object.fromEntries(HARNESSES.flatMap(h => [h.kind, ...h.aliases].map(name => [name, h])))

/** The tool a declaration asks for. Unset is Claude Code, as before there was a choice. */
export function harnessOf(raw: EnvRecord): HarnessChoice {
  const asked = (raw[HARNESS_KEY] ?? '').trim().toLowerCase()
  const harness = asked ? NAMES[asked] : CLAUDE_CODE
  if (harness) return { harness }
  return { harness: CLAUDE_CODE, error: `${HARNESS_KEY}=${raw[HARNESS_KEY]} is not a tool this seeyourai knows (${HARNESS_KINDS.join(', ')})` }
}

/** Flags a freshly made Claude Code agent's BOT_CMD carries (agents/declaration.ts renderBotEnvScaffold). */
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

/** How to get Claude Code, for a person to run. */
export const INSTALL_CLAUDE = 'curl -fsSL https://claude.ai/install.sh | bash'

const BY_KIND: Record<string, Harness> = Object.fromEntries(HARNESSES.map(h => [h.kind, h]))

/** A program's facts by its kind. Unset is Claude Code; a name that is no kind is undefined. */
export const aboutOf = (kind: string | null | undefined): Harness | undefined => (kind ? BY_KIND[kind] : CLAUDE_CODE)

/** The kind to write down for an agent: undefined for the program an unset BOT_HARNESS means. */
export const kindUnlessDefault = <K extends string>(kind: K): Exclude<K, 'claude-code'> | undefined => (kind === CLAUDE_CODE.kind ? undefined : kind as Exclude<K, 'claude-code'>)

/** A program's name in jobs, from its kind or an AI setup's tool id (`claude-code` is `claude`); a name that is no program stays as it is (`ollama`). */
export const jobNameOf = <T extends string>(id: T): JobTool | Exclude<T, HarnessKind> => (BY_KIND[id]?.jobName ?? id) as JobTool | Exclude<T, HarnessKind>

/** The program a job's tool name runs (`claude` is Claude Code), or undefined (`ollama`). */
export const aboutOfJob = (name: string): Harness | undefined => HARNESSES.find(h => h.jobName === name)

/** The program an unset BOT_HARNESS means. */
export const DEFAULT_HARNESS: Harness = CLAUDE_CODE
