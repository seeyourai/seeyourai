// Run one bot's Claude Code on a non-Anthropic, Anthropic-compatible endpoint
// (Ollama), declared in its .env. Operator guide: docs/OLLAMA.md.
//
// The rule everything here serves: a provider bot must never reach the
// operator's Claude login. So its env is built by stripping every ambient
// ANTHROPIC_*/CLAUDE* variable first, it always gets a private CLAUDE_CONFIG_DIR,
// and a bad declaration is an error that stops the launch, not a fallback.
//
// resolveBotContext() runs for every bot on every tick and must not throw for
// one bad declaration, so the error travels on the context (`provider.error`)
// next to an env that fails closed, and assertProviderLaunchable() throws it.

import { realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import { expandTilde } from '../../lib/core/paths.ts'
import { launcherOf } from '../../lib/core/assets.ts'
import type { BotContext } from '../../agents/index.ts'
import { providerStateDir } from '../../screen/session-notes.ts'
import { plainClaude } from '../../lib/core/command-words.ts'
import type { EnvRecord } from '../../lib/core/env-file.ts'
import { LOOKS_RUNNING_MS, looksRunningOk } from '../../screen/turn.ts'
import { applyTypedDelivery, channelsOf, isTelegramChannel, setTelegramChannel } from '../../channels/command.ts'
import { providerUrl } from '../shared/model-server.ts'

/** Nothing listens on the discard port: where a bad declaration's env points. */
const DEAD_URL = 'http://127.0.0.1:9'

/** Everything in a .env that makes or tunes a provider bot, next to BOT_PROVIDER. */
export const PROVIDER_KEYS = ['BOT_PROVIDER_URL', 'BOT_PROVIDER_MODEL', 'BOT_PROVIDER_CONTEXT', 'BOT_CLAUDE_CONFIG_DIR', 'BOT_PROVIDER_ALLOW_BYPASS', 'BOT_PROVIDER_REPLY_FALLBACK', 'BOT_TURN_LOOKS_RUNNING_MS']
const STRIP = /^(ANTHROPIC_|CLAUDE_|CLAUDECODE$)/
/** Settings/BOT_CMD names that would point Claude Code somewhere else. */
export const REDIRECTS = /ANTHROPIC_|CLAUDE_CONFIG_DIR|CLAUDE_CODE_OAUTH|CLAUDE_CODE_USE_/
const BYPASS = /dangerously-skip-permissions|bypassPermissions/i
const AUTO_MODE = /--permission-mode[= ]+auto\b/

export interface BotProvider {
  name: string
  url: string
  model: string
  contextTokens?: number
  /** This bot's own CLAUDE_CONFIG_DIR. Holds its transcripts too. */
  configDir: string
  allowBypass: boolean
  /** Post a turn's final text when it answered a web message without `reply`. */
  replyFallback: boolean
  /** The model has no `reply`: the fallback's posts are its only voice. */
  textReplies: boolean
  /** BOT_TURN_LOOKS_RUNNING_MS: how long a turn that only looks running is watched before it counts as over. */
  looksRunningMs?: number
  /** Why this declaration must not launch. Set means `childEnv` fails closed. */
  error?: string
}

export interface ResolveProviderInput {
  raw: EnvRecord
  ambient: NodeJS.ProcessEnv
  seeyouraiHome: string
  botName: string
  botCmd: string
}

export const real = (p: string): string => {
  try {
    return realpathSync(p)
  } catch {
    return resolve(p)
  }
}

/**
 * Is the reply fallback on? Yes unless BOT_PROVIDER_REPLY_FALLBACK=0: a provider bot that made
 * no choice gets it, since a small model often answers without its reply tool (docs/OLLAMA.md).
 */
export const replyFallbackOn = (raw: EnvRecord): boolean => (raw.BOT_PROVIDER_REPLY_FALLBACK ?? '') !== '0'

/** BOT_CMD takes the web channel's reply tool away (--disallowedTools). */
export function deniesReply(botCmd: string): boolean {
  return [...botCmd.matchAll(/--disallowed-?tools[=\s]+((?:(?!\s--).)*)/gi)].some(m => /\bmcp__web(__reply|__\*)?(?![\w*])/.test(m[1]!))
}

/** undefined = an ordinary bot. Never throws. */
export function resolveProvider(i: ResolveProviderInput): BotProvider | undefined {
  const { raw } = i
  const name = (raw.BOT_PROVIDER ?? '').trim()
  const stray = PROVIDER_KEYS.filter(k => raw[k])
  if (!name && !stray.length && !('BOT_PROVIDER' in raw)) return undefined

  const endpoint = providerUrl(raw)
  const p: BotProvider = {
    name,
    url: endpoint.url,
    model: (raw.BOT_PROVIDER_MODEL ?? '').trim(),
    configDir: join(providerStateDir(i.seeyouraiHome, i.botName), 'claude'),
    allowBypass: raw.BOT_PROVIDER_ALLOW_BYPASS === '1',
    replyFallback: replyFallbackOn(raw),
    textReplies: replyFallbackOn(raw) && deniesReply(i.botCmd),
  }
  const dir = raw.BOT_CLAUDE_CONFIG_DIR ? expandTilde(raw.BOT_CLAUDE_CONFIG_DIR) : ''
  const ctxRaw = (raw.BOT_PROVIDER_CONTEXT ?? '').trim()
  if (/^[1-9]\d{2,8}$/.test(ctxRaw)) p.contextTokens = Number(ctxRaw)
  const lookRaw = (raw.BOT_TURN_LOOKS_RUNNING_MS ?? '').trim()
  if (/^\d+$/.test(lookRaw) && looksRunningOk(Number(lookRaw))) p.looksRunningMs = Number(lookRaw)

  const check = (): string | undefined => {
    if (!name) return `BOT_PROVIDER is not set, but ${stray.join(', ') || 'an empty BOT_PROVIDER'} is (set BOT_PROVIDER=ollama, or remove it)`
    if (name !== 'ollama') return `unknown BOT_PROVIDER '${name}' (known: ollama)`
    if (!p.model) return 'BOT_PROVIDER_MODEL is required'
    if (/[\s\x00-\x1f\x7f]/.test(p.model) || p.model.startsWith('-')) return `BOT_PROVIDER_MODEL '${p.model}' is not a model name`
    if (ctxRaw && !p.contextTokens) return `BOT_PROVIDER_CONTEXT '${ctxRaw}' is not a token count`
    if (lookRaw && !p.looksRunningMs) return `BOT_TURN_LOOKS_RUNNING_MS '${lookRaw}' must be ms from ${LOOKS_RUNNING_MS.min} (5 min) to ${LOOKS_RUNNING_MS.max} (24 h)`
    if (!['', '0', '1'].includes(raw.BOT_PROVIDER_REPLY_FALLBACK ?? '')) return `BOT_PROVIDER_REPLY_FALLBACK must be 1 or 0, not '${raw.BOT_PROVIDER_REPLY_FALLBACK}'`
    if (endpoint.error) return endpoint.error
    if (dir) {
      if (!isAbsolute(dir)) return 'BOT_CLAUDE_CONFIG_DIR must be an absolute path'
      const own = [homedir(), join(homedir(), '.claude')]
      // Inside another provider bot's session the ambient one is not the operator's.
      if (i.ambient.CLAUDE_CONFIG_DIR && !i.ambient.BOT_PROVIDER) own.push(i.ambient.CLAUDE_CONFIG_DIR)
      if (own.map(real).includes(real(dir))) return `BOT_CLAUDE_CONFIG_DIR must not be the operator's own Claude config (${dir})`
    }
    // The checks below read BOT_CMD, and a permission flag is appended to it.
    if (!plainClaude(i.botCmd)) return 'BOT_CMD of a provider agent must be one plain command, `VAR=value … claude flags` (no ; | & < > # ` or $ other than $HOME)'
    const cmd = i.botCmd.replace(/['"\\]/g, '')
    if (REDIRECTS.test(cmd)) return 'BOT_CMD of a provider agent must not set ANTHROPIC_*, CLAUDE_CONFIG_DIR, CLAUDE_CODE_OAUTH* or CLAUDE_CODE_USE_*'
    if (!p.allowBypass && BYPASS.test(cmd)) return 'BOT_CMD skips permissions; refused for a provider agent unless BOT_PROVIDER_ALLOW_BYPASS=1 (docs/OLLAMA.md)'
    if (!p.allowBypass && AUTO_MODE.test(cmd)) return 'BOT_CMD asks for auto permission mode, where the local model would approve its own actions; refused unless BOT_PROVIDER_ALLOW_BYPASS=1'
    // Another settings file could do any of the above.
    if (/--settings\b/.test(cmd)) return 'BOT_CMD of a provider agent must not use --settings; put them in .claude/settings.json of its folder'
    return undefined
  }
  p.error = check()
  if (dir && !p.error) p.configDir = dir
  return p
}

/**
 * BOT_CMD as a provider bot launches it. Telegram is ours alone: Claude Code turns channel
 * plugins off on any endpoint but Anthropic's, so the plugin could never reach the bot (and a
 * poller nobody listens to only takes the messages). Whichever form BOT_CMD names, the launch
 * has `server:telegram` instead, which types each message into the session (typed delivery,
 * docs/TELEGRAM.md). The saved BOT_CMD keeps what it says, for a switch back.
 *
 * Claude Code's default permission mode is `auto`: the model judges its own tool
 * calls. On a small local model that is no check at all, so ask for prompts
 * unless BOT_CMD already picked a mode.
 */
export function providerBotCmd(p: BotProvider, botCmd: string): string {
  if (channelsOf(botCmd).some(isTelegramChannel)) botCmd = setTelegramChannel(setTelegramChannel(botCmd, false), true)
  if (p.error || BYPASS.test(botCmd) || /--permission-mode\b/.test(botCmd)) return botCmd
  return `${botCmd} --permission-mode default`
}

/** Rewrites `env` in place. */
export function applyProviderEnv(env: Record<string, string>, p: BotProvider, o: { tmuxSession: string; harnessDir: string; logFile: string }): void {
  for (const k of Object.keys(env)) if (STRIP.test(k)) delete env[k]
  env.BOT_PROVIDER = p.name || 'invalid'
  env.CLAUDE_CONFIG_DIR = p.configDir
  env.ANTHROPIC_BASE_URL = p.error ? DEAD_URL : p.url
  env.ANTHROPIC_AUTH_TOKEN = 'ollama'
  env.ANTHROPIC_API_KEY = ''
  const model = p.error ? 'invalid' : p.model
  env.ANTHROPIC_MODEL = model
  for (const tier of ['HAIKU', 'SONNET', 'OPUS', 'FABLE']) env[`ANTHROPIC_DEFAULT_${tier}_MODEL`] = model
  if (p.contextTokens) {
    env.CLAUDE_CODE_MAX_CONTEXT_TOKENS = String(p.contextTokens)
    // Auto-compact keeps room for a full reply plus a margin. At the default
    // reply size that is all of a 32k window, and it compacts on every turn.
    env.CLAUDE_CODE_MAX_OUTPUT_TOKENS = String(Math.min(8192, Math.floor(p.contextTokens / 8)))
  }
  env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC = '1'
  env.DISABLE_AUTOUPDATER = '1'
  env.MAX_THINKING_TOKENS = '0'
  // Claude Code delivers no channel notifications on these endpoints; the web
  // channel types into the session instead (channels/web/inject.ts).
  applyTypedDelivery(env, { tmuxSession: o.tmuxSession, injectCmd: launcherOf(o.harnessDir) })
  env.BOT_PROVIDER_ALLOW_BYPASS = p.allowBypass ? '1' : '0'
  env.BOT_PROVIDER_REPLY_FALLBACK = p.replyFallback ? '1' : '0'
  // So the channel doesn't tell the model to call a tool it lacks.
  if (p.textReplies) env.BOT_WEB_REPLIES = 'text'
  else delete env.BOT_WEB_REPLIES
  env.BOT_LOG_FILE = o.logFile
}

/**
 * An ordinary bot resolved from inside a provider bot's session (BOT_PROVIDER in
 * the ambient env) must not inherit its endpoint. Otherwise leaves `env` alone.
 */
export function dropLeakedProviderEnv(env: Record<string, string>): void {
  if (!env.BOT_PROVIDER) return
  for (const k of Object.keys(env)) if (STRIP.test(k)) delete env[k]
  for (const k of ['BOT_PROVIDER', 'BOT_CHANNEL_DELIVERY', 'BOT_TMUX_SESSION', 'BOT_INJECT_CMD', 'BOT_PROVIDER_ALLOW_BYPASS', 'BOT_PROVIDER_REPLY_FALLBACK', 'BOT_WEB_REPLIES', 'BOT_LOG_FILE', 'DISABLE_AUTOUPDATER', 'MAX_THINKING_TOKENS']) delete env[k]
}

/** Where the bot's Claude Code keeps its config and transcripts. */
export const sessionConfigDir = (c: Pick<BotContext, 'provider' | 'childEnv'>): string => c.provider?.configDir ?? (c.childEnv.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'))

/** Where Claude Code keeps a bot's transcripts; undefined = the default place. */
export function providerProjectsRoot(p: BotProvider | undefined): string | undefined {
  return p && join(p.configDir, 'projects')
}

/** The same, for readers that only have the bot's .env. */
export function declaredProjectsRoot(raw: EnvRecord, seeyouraiHome: string, botName: string): string | undefined {
  return providerProjectsRoot(resolveProvider({ raw, ambient: process.env, seeyouraiHome, botName, botCmd: raw.BOT_CMD || '' }))
}
