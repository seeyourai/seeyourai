// The BOT_CMD grammar: parse a launch command into fields and rebuild it losslessly. No React
// and no DOM types, because the server-side typecheck reaches this file through the tests.

import { CHANNELS_FLAG, channelArgs, DEV_CHANNELS_FLAG, OWN_TELEGRAM_CHANNEL } from '../lib/bot/channel-flags.ts'
import { isPermissionWord, MODE_FLAG } from '../lib/bot/permission-mode.ts'

const EFFORT_FLAG = '--effort'

// The model strings Claude Code accepts. A bare alias means the newest of that tier; `[1m]`
// picks the 1M-context variant. Also the /model completion.
export const MODEL_CHOICES: { value: string; label: string }[] = [
  { value: 'opus[1m]', label: 'opus[1m] — newest Opus, 1M context (recommended)' },
  { value: 'opus', label: 'opus — newest Opus' },
  { value: 'sonnet[1m]', label: 'sonnet[1m] — newest Sonnet, 1M context' },
  { value: 'sonnet', label: 'sonnet — newest Sonnet' },
  { value: 'haiku', label: 'haiku — newest Haiku' },
  { value: 'fable', label: 'fable — most capable, ~2× Opus token cost' },
  { value: 'opusplan', label: 'opusplan — Opus to plan, Sonnet to execute' },
  { value: 'claude-opus-5', label: 'claude-opus-5 (pinned)' },
  { value: 'claude-opus-4-8', label: 'claude-opus-4-8 (pinned)' },
  { value: 'claude-sonnet-5', label: 'claude-sonnet-5 (pinned)' },
  { value: 'claude-fable-5', label: 'claude-fable-5 (pinned)' },
  { value: 'claude-haiku-4-5', label: 'claude-haiku-4-5 (pinned)' },
]

// Reasoning effort. Per bot, not fleet-wide: too low degrades judgment and debugging slowly and
// without any error.
export const EFFORT_CHOICES: { value: string; label: string }[] = [
  { value: 'low', label: 'low — heartbeats, ticks, routine checks' },
  { value: 'medium', label: 'medium — ordinary work' },
  { value: 'high', label: 'high — judging, debugging live failures' },
  { value: 'xhigh', label: 'xhigh' },
  { value: 'max', label: 'max' },
]

// Boolean flags surfaced as checkboxes. Anything not here (and not --model/its arg)
// falls through to the advanced field verbatim, so no flag is silently lost. How the bot answers
// permission prompts is not one of them: it has its own control (Permissions, the owner's
// choice) and is kept as it is here (`permission`).
export const BOOL_FLAGS: { flag: string; label: string }[] = [
  { flag: '--remote-control', label: '--remote-control' },
]

// Channels are how a bot is REACHED. Two CLI spellings, so rebuild splits by PREFIX:
//   plugin:*  →  --channels a,b                              (comma-joined)
//   otherwise →  --dangerously-load-development-channels a b  (space-separated)
export const KNOWN_CHANNELS: { spec: string; label: string; hint: string }[] = [
  { spec: OWN_TELEGRAM_CHANNEL, label: 'Telegram', hint: 'operator DMs' },
  { spec: 'server:mail', label: 'mail', hint: 'agent↔agent mail' },
  { spec: 'server:web', label: 'web', hint: 'dashboard Chat' },
]

// BOT_CMD runs as `sh -c "<cmd>"`, so a model like `opus[1m]` must be quoted: a file named
// `opus1` in the bot's cwd would rewrite it to an invalid model.
const NEEDS_QUOTING = /[[\]*?~]/
const quoteArg = (v: string): string => (NEEDS_QUOTING.test(v) ? `'${v}'` : v)
const unquote = (v: string): string =>
  (v.startsWith("'") && v.endsWith("'") && v.length > 1) ? v.slice(1, -1) : v

export interface ParsedCmd { base: string; model: string; effort: string; flags: Set<string>; channels: string[]; rest: string[]; permission: string[] }
export function parseBotCmd(cmd: string): ParsedCmd {
  const tokens = cmd.trim().split(/\s+/).filter(Boolean)
  let base = 'claude'
  let model = ''
  let effort = ''
  const flags = new Set<string>()
  const channels: string[] = []
  const rest: string[] = []
  const permission: string[] = []
  let i = 0
  if (tokens.length && !tokens[0]!.startsWith('-')) { base = tokens[0]!; i = 1 }
  const known = new Set(BOOL_FLAGS.map(f => f.flag))
  for (; i < tokens.length; i++) {
    const t = tokens[i]!
    if (t === '--model') { model = unquote(tokens[i + 1] ?? ''); i++; continue }
    // `--effort=high` is as valid as `--effort high`; accept both so a hand-typed
    // command keeps its meaning instead of being demoted to the advanced field.
    if (t === EFFORT_FLAG) { effort = tokens[i + 1] ?? ''; i++; continue }
    if (t.startsWith(`${EFFORT_FLAG}=`)) { effort = t.slice(EFFORT_FLAG.length + 1); continue }
    if (known.has(t)) { flags.add(t); continue }
    if (isPermissionWord(t)) {
      permission.push(t)
      if (t === MODE_FLAG && i + 1 < tokens.length && !tokens[i + 1]!.startsWith('-')) permission.push(tokens[++i]!)
      continue
    }
    // --channels takes ONE comma-joined argument.
    if (t === CHANNELS_FLAG || t.startsWith(`${CHANNELS_FLAG}=`)) {
      const v = t === CHANNELS_FLAG ? tokens[i + 1] : t.slice(CHANNELS_FLAG.length + 1)
      if (v && !v.startsWith('-')) {
        for (const c of v.split(',')) { const s = c.trim().replace(/^['"]|['"]$/g, ''); if (s) channels.push(s) }
        if (t === CHANNELS_FLAG) i++
      }
      continue
    }
    // The dev flag is variadic — it swallows every following token until the next
    // flag. Stopping at the leading '-' is what keeps `… server:web
    // --dangerously-skip-permissions` from eating that trailing flag as a channel.
    if (t === DEV_CHANNELS_FLAG) {
      while (i + 1 < tokens.length && !tokens[i + 1]!.startsWith('-')) channels.push(tokens[++i]!.replace(/^['"]|['"]$/g, ''))
      continue
    }
    rest.push(t)
  }
  return { base, model, effort, flags, channels, rest, permission }
}
// `effort` and `permission` are last and optional so every existing caller keeps working.
export function buildBotCmd(
  base: string,
  model: string,
  flags: Set<string>,
  channels: string[],
  rest: string[],
  effort = '',
  permission: string[] = [],
): string {
  const parts = [base || 'claude', ...permission]
  for (const f of BOOL_FLAGS) if (flags.has(f.flag)) parts.push(f.flag)
  if (model) parts.push('--model', quoteArg(model))
  if (effort) parts.push(EFFORT_FLAG, effort)
  // Deduped (a channel registered twice can silently destroy mail), and in ONE flag: with
  // both, Claude Code SILENTLY DROPS the --channels entries (lib/bot/channel-flags.ts).
  parts.push(...channelArgs(channels))
  parts.push(...rest)
  return parts.join(' ')
}
