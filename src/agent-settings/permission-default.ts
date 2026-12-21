// Which bots leave bypass for auto mode on their own. Bypass (`--dangerously-skip-permissions`) was
// every new bot's default before auto mode, so a bot that has it is taken to have it by default,
// not by choice, and is switched to auto: by the dashboard when it starts (after an update) and by
// the bot's own watchdog when it starts (agent-settings/permissions.ts). The switch is recorded as
// PERMISSIONS=auto in its declaration. The owner's own choice of bypass is PERMISSIONS=bypass,
// which only the owner's signed-in session can write (commands/bot-admin-routes.ts); a bot with
// it is never switched. So bypass is kept only with that record: the skip flag added to BOT_CMD
// by hand, or by anything else, is switched back at the next start. Running it again changes nothing.
//
// Left exactly as they are:
//   - a bot with PERMISSIONS=bypass (the owner chose it);
//   - one launched locked down (provisioned or `--restricted`), or on a local model (BOT_PROVIDER);
//   - one on another agent tool than Claude Code (BOT_HARNESS=antigravity): its flags are its own;
//   - one whose launch command carries permission settings of its own: `--settings`,
//     `--permission-mode`, `--permission-prompt-tool`, `--allowedTools`, `--disallowedTools`, `--tools`;
//   - one whose model cannot run auto mode. Claude Code does not refuse auto mode there: it starts
//     in `default` mode and asks about nearly every command, which on a bot nobody watches is a hang.
//     Such a bot keeps skipping all checks and the dashboard says so, so the owner decides.
//
// Pure: the settings files are passed in.

import { isRestrictedBot } from '../lib/core/restricted.ts'
import { harnessOf } from '../harness/which.ts'
import { cmdArgs, flagValue } from './command.ts'
import { envPrefix, parseSettings } from './effort.ts'
import { bareModel, friendlyModel, parseModel } from '../lib/claude/model-name.ts'
import { MODE_FLAG, permissionModeOf, SKIP_FLAG, setPermissionMode } from './permission-mode.ts'

/** The declaration key that records the decision: `bypass` = the owner chose it, `auto` = auto (chosen or switched). */
export const PERMISSIONS_KEY = 'PERMISSIONS'

/** Launch flags that set permissions their own way: such a bot's launch is the owner's, and is left alone. */
export const OWN_PERMISSION_FLAGS = ['--settings', MODE_FLAG, '--permission-prompt-tool', '--allowedTools', '--allowed-tools', '--disallowedTools', '--disallowed-tools', '--tools'] as const

/** Ways of sending Claude Code to another endpoint than Anthropic's own: auto mode there is not known to work. */
const ENDPOINT_VARS = ['ANTHROPIC_BASE_URL', 'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY'] as const

/** The settings files that can name a model, highest precedence first (file contents; null = none). */
export interface ModelFiles {
  botSettingsLocal?: string | null
  botSettings?: string | null
  userSettings?: string | null
}

export type DefaultDecision =
  /** Switch to auto: `botCmd` is the new launch command. */
  | { action: 'switch'; botCmd: string }
  /** Leave it as it is, and why. */
  | { action: 'keep'; why: 'not-bypass' | 'chosen' | 'locked-down' | 'local-model' | 'own-config' | 'no-claude' }
  /** Keep bypass, and tell the owner: auto mode would not work on what it runs (`on`, as a person says it). */
  | { action: 'warn'; on: string }

/** Is this a launch with the old default: the skip flag, and no `--permission-mode` of its own? */
export function hasDefaultBypass(botCmd: string): boolean {
  const args = cmdArgs(botCmd)
  return args.includes(SKIP_FLAG) && flagValue(args, MODE_FLAG) === null
}

/** Could this bot be switched (before its model is looked at)? Cheap: no file is read. */
export function switchCandidate(raw: Readonly<Record<string, string | undefined>>): boolean {
  if (otherTool(raw)) return false
  const cmd = raw.BOT_CMD || 'claude'
  return hasDefaultBypass(cmd) && !chosenBypass(raw)
}

/** Does this bot run another agent tool than Claude Code (harness/which.ts)? Its permissions are that tool's own. */
export function otherTool(raw: Readonly<Record<string, string | undefined>>): boolean {
  return !harnessOf(raw as Record<string, string>).harness.takesClaudeSettings
}

/** Did the owner choose bypass for this bot (PERMISSIONS=bypass)? */
export function chosenBypass(raw: Readonly<Record<string, string | undefined>>): boolean {
  return (raw[PERMISSIONS_KEY] ?? '').trim().toLowerCase() === 'bypass'
}

const ALIASES_WITH_AUTO = new Set(['default', 'best', 'opus', 'sonnet', 'fable', 'opusplan'])

/**
 * Does Claude Code's auto mode run on this model? null (no model named) is Claude Code's own
 * default, a current model. The `haiku` alias is not trusted: it has named a model without auto
 * mode. An id must be a current one: Opus, Sonnet or Fable 5 and later, Haiku 5.5 and later.
 */
export function modelHasAutoMode(model: string | null): boolean {
  if (!model) return true
  const id = bareModel(model).toLowerCase()
  if (ALIASES_WITH_AUTO.has(id)) return true
  const m = parseModel(id)
  if (!m) return false
  if (m.family === 'haiku') return m.version[0] > 5 || (m.version[0] === 5 && m.version[1] >= 5)
  return m.version[0] >= 5
}

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)
const envOf = (file: Record<string, unknown> | null): Record<string, unknown> =>
  file && file.env && typeof file.env === 'object' ? (file.env as Record<string, unknown>) : {}

/** What the launch runs on, as far as its command and settings files say: a model (null = none named) or another endpoint. */
export function launchTarget(botCmd: string, files: ModelFiles = {}): { model: string | null; endpoint: boolean } {
  const parsed = [files.botSettingsLocal, files.botSettings, files.userSettings].map(parseSettings)
  const endpoint = ENDPOINT_VARS.some(v => !!str(envPrefix(botCmd, v)) || parsed.some(f => !!str(envOf(f)[v])))
  // Claude Code's order: --model, then ANTHROPIC_MODEL, then the settings files' model.
  const model = str(flagValue(cmdArgs(botCmd), '--model'))
    ?? str(envPrefix(botCmd, 'ANTHROPIC_MODEL'))
    ?? parsed.map(f => str(envOf(f).ANTHROPIC_MODEL)).find(Boolean)
    ?? parsed.map(f => str(f?.model)).find(Boolean)
    ?? null
  return { model, endpoint }
}

const CLAUDE_WORD = /^(?:.*\/)?claude$/

/** What to do with this bot's permissions. `raw` is its declaration. */
export function decideDefault(raw: Readonly<Record<string, string | undefined>>, files: ModelFiles = {}): DefaultDecision {
  // Another agent tool (BOT_HARNESS=antigravity): its launch flags are its own, and auto mode is Claude Code's.
  if (otherTool(raw)) return { action: 'keep', why: 'no-claude' }
  const cmd = raw.BOT_CMD || 'claude'
  // `--permission-mode bypassPermissions` is the owner's own spelling, not the old default.
  if (!hasDefaultBypass(cmd)) return { action: 'keep', why: permissionModeOf(cmd).mode === 'bypass' ? 'own-config' : 'not-bypass' }
  if (chosenBypass(raw)) return { action: 'keep', why: 'chosen' }
  if (isRestrictedBot(raw, cmd)) return { action: 'keep', why: 'locked-down' }
  if ((raw.BOT_PROVIDER ?? '').trim()) return { action: 'keep', why: 'local-model' }
  const args = cmdArgs(cmd)
  if (OWN_PERMISSION_FLAGS.some(f => args.some(a => a === f || a.startsWith(`${f}=`)))) return { action: 'keep', why: 'own-config' }
  if (!args.some(a => CLAUDE_WORD.test(a))) return { action: 'keep', why: 'no-claude' }
  const t = launchTarget(cmd, files)
  if (t.endpoint) return { action: 'warn', on: 'another API endpoint' }
  if (!modelHasAutoMode(t.model)) return { action: 'warn', on: friendlyModel(t.model) }
  return { action: 'switch', botCmd: setPermissionMode(cmd, 'auto') }
}

/** What the owner is told about a bot that keeps bypass because auto mode would not work on it. */
export function autoModeWarning(on: string): string {
  return `This agent can't use auto mode on ${on}, so it still skips nearly all permission checks. Change its model, or confirm with "Skip all permission checks" in Settings → Permissions.`
}
