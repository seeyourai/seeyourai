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

import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, isAbsolute, join, resolve } from 'node:path'
import { expandTilde } from '../core/paths.ts'
import { launcherOf } from '../core/assets.ts'
import type { BotContext } from './config.ts'
import type { EnvRecord } from './env-file.ts'
import { endTurn, leaveTurn, LOOKS_RUNNING_MS, looksRunningFile, looksRunningOk, ONE_AT_A_TIME } from '../claude/turn.ts'
import { writeFileAtomicSync } from '../core/atomic-write.ts'
import { applyTypedDelivery } from '../channels/delivery.ts'
import { channelsOf, isTelegramChannel, setTelegramChannel } from './channel-flags.ts'

export const DEFAULT_OLLAMA_URL = 'http://127.0.0.1:11434'
/** Nothing listens on the discard port: where a bad declaration's env points. */
const DEAD_URL = 'http://127.0.0.1:9'

/** Everything in a .env that makes or tunes a provider bot, next to BOT_PROVIDER. */
export const PROVIDER_KEYS = ['BOT_PROVIDER_URL', 'BOT_PROVIDER_MODEL', 'BOT_PROVIDER_CONTEXT', 'BOT_CLAUDE_CONFIG_DIR', 'BOT_PROVIDER_ALLOW_BYPASS', 'BOT_PROVIDER_REPLY_FALLBACK', 'BOT_TURN_LOOKS_RUNNING_MS']
const STRIP = /^(ANTHROPIC_|CLAUDE_|CLAUDECODE$)/
/** Settings/BOT_CMD names that would point Claude Code somewhere else. */
const REDIRECTS = /ANTHROPIC_|CLAUDE_CONFIG_DIR|CLAUDE_CODE_OAUTH|CLAUDE_CODE_USE_/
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

const real = (p: string): string => {
  try {
    return realpathSync(p)
  } catch {
    return resolve(p)
  }
}

/** The endpoint a declaration means: BOT_PROVIDER_URL or the default, and why it is refused. */
export function providerUrl(raw: EnvRecord): { url: string; error?: string } {
  const url = (raw.BOT_PROVIDER_URL || DEFAULT_OLLAMA_URL).replace(/\/+$/, '')
  const check = (): string | undefined => {
    let u: URL
    try {
      u = new URL(url)
    } catch {
      return 'BOT_PROVIDER_URL is not a URL'
    }
    // Not echoed: a URL with credentials in it must not land in a log.
    if (u.username || u.password || u.search || u.hash) return 'BOT_PROVIDER_URL must not carry credentials, a query or a fragment'
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return `BOT_PROVIDER_URL must be http(s), not ${u.protocol}`
    if (/(^|\.)(anthropic\.com|claude\.ai)\.?$/i.test(u.hostname)) return 'BOT_PROVIDER_URL points at Anthropic; an ordinary agent (no BOT_PROVIDER) does that'
    return undefined
  }
  const error = check()
  return error ? { url, error } : { url }
}

/** Words of a command as they are written, quotes and all. null = not plainly splittable. */
export function words(cmd: string): string[] | null {
  const re = /(?:'[^']*'|"(?:\\.|[^"\\])*"|\\.|[^\s'"\\])+/g
  return cmd.replace(re, '').trim() === '' ? (cmd.match(re) ?? []) : null
}

/** `VAR=value … claude flags`, which is all the checks below can judge. */
export function plainClaude(cmd: string): boolean {
  if (/[;|&<>\n`#]|\$/.test(cmd.replace(/\$(HOME\b|\{HOME\})/g, ''))) return false
  const run = words(cmd)?.find(w => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(w))
  return /^claude[\w.-]*$/.test(basename((run ?? '').replace(/['"]/g, '')))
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

/** The harness's own notes about a provider bot's session. */
export const providerStateDir = (seeyouraiHome: string, botName: string) => join(seeyouraiHome, 'providers', botName)
type Session = Pick<BotContext, 'provider' | 'seeyouraiHome' | 'botName'>
const runningFile = (c: Session) => join(providerStateDir(c.seeyouraiHome, c.botName), 'running')

const typedFile = (c: Session) => join(providerStateDir(c.seeyouraiHome, c.botName), 'typed')

/**
 * Note what the session about to start runs on, and whether its messages are typed into it
 * (src/lib/channels/delivery.ts). An ordinary bot on channels only ever loses a note.
 */
export function noteRunning(c: Session, o: { typed?: boolean } = {}): void {
  const dir = providerStateDir(c.seeyouraiHome, c.botName)
  for (const f of ['running', 'inject.json', 'typed', 'mail-noticed']) rmSync(join(dir, f), { force: true })
  rmSync(looksRunningFile(dir), { force: true })
  if (!c.provider) {
    endTurn(dir)
    if (!o.typed) return
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    return writeFileSync(typedFile(c), '', { mode: 0o600 })
  }
  leaveTurn(dir)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  writeFileSync(runningFile(c), `${[c.provider.name, c.provider.model, ...(c.provider.replyFallback ? [ONE_AT_A_TIME] : [])].join(' ')}\n`, { mode: 0o600 })
  if (c.provider.looksRunningMs) writeFileSync(looksRunningFile(dir), `${c.provider.looksRunningMs}\n`, { mode: 0o600 })
}

/**
 * Must text be typed only at the input box? A provider bot runs with permission
 * prompts on, and typing into one answers it; a bot on typed delivery has its channel
 * servers typing into that box too. The .env alone can't say: it may have been changed
 * since the session started, and typed delivery can be the watchdog's own choice.
 */
export const typeWithCare = (c: Session): boolean => !!c.provider || existsSync(runningFile(c)) || existsSync(typedFile(c))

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

function readObject(file: string): Record<string, unknown> | null {
  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw e
  }
  let v: unknown
  try {
    v = JSON.parse(text)
  } catch {
    throw new Error(`${file} is not valid JSON`)
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error(`${file} is not a JSON object`)
  return v as Record<string, unknown>
}

/** Throws the reason this provider bot must not launch. A no-op for ordinary bots. */
export function assertProviderLaunchable(ctx: Pick<BotContext, 'provider' | 'botName' | 'botDir'>): void {
  const p = ctx.provider
  if (!p) return
  const refuse = (why: string) => {
    throw new Error(`${ctx.botName}: not launching: ${why}`)
  }
  if (p.error) refuse(p.error)
  // Project settings outrank the env we hand over.
  for (const name of ['settings.json', 'settings.local.json']) {
    const file = join(ctx.botDir, '.claude', name)
    let s: Record<string, unknown> | null = null
    try {
      s = readObject(file)
    } catch (e) {
      refuse(e instanceof Error ? e.message : String(e))
    }
    if (!s) continue
    if (p.replyFallback && s.disableAllHooks) refuse(`${file} sets disableAllHooks, so BOT_PROVIDER_REPLY_FALLBACK cannot work`)
    if (s.apiKeyHelper) refuse(`${file} sets apiKeyHelper`)
    const bad = s.env && typeof s.env === 'object' ? Object.keys(s.env).filter(k => REDIRECTS.test(k)) : []
    if (bad.length) refuse(`${file} overrides ${bad.join(', ')}`)
  }
  // What seedProviderConfig would refuse after the session is already up.
  try {
    readObject(join(p.configDir, '.claude.json'))
    planReplyFallback(p, ctx.botDir)
  } catch (e) {
    refuse(e instanceof Error ? e.message : String(e))
  }
}

/**
 * First-run answers for the bot's own config dir, so an unattended launch isn't
 * parked on the theme picker or the trust dialog. Merges; keys already there win,
 * and a file we can't parse is an error rather than something to overwrite.
 */
export function seedProviderConfig(p: BotProvider, botDir: string, harnessDir: string): void {
  mkdirSync(p.configDir, { recursive: true, mode: 0o700 })
  const file = join(p.configDir, '.claude.json')
  const cfg = readObject(file) ?? {}
  const before = JSON.stringify(cfg)
  cfg.hasCompletedOnboarding = true
  cfg.theme ??= 'dark'
  const projects = (cfg.projects && typeof cfg.projects === 'object' ? cfg.projects : (cfg.projects = {})) as Record<string, Record<string, unknown>>
  for (const dir of new Set([botDir, real(botDir)])) projects[dir] = { ...projects[dir], hasTrustDialogAccepted: true }
  if (JSON.stringify(cfg) !== before) writeObject(file, cfg)
  const settings = planReplyFallback(p, harnessDir)
  if (settings) writeObject(join(p.configDir, 'settings.json'), settings)
}

const EVENTS = ['UserPromptSubmit', 'Stop', 'StopFailure']
const HOOK = /\binternal reply-fallback\s*$/

/** The bot's own settings with our hooks (src/lib/claude/turn.ts) added, or taken out again; undefined = nothing to write. Other hooks stay. */
function planReplyFallback(p: BotProvider, harnessDir: string): Record<string, unknown> | undefined {
  const file = join(p.configDir, 'settings.json')
  // Off: only a file holding our hook is any of our business.
  if (!p.replyFallback && !(existsSync(file) && readFileSync(file, 'utf8').includes('internal reply-fallback'))) return undefined
  const s = readObject(file) ?? {}
  const before = JSON.stringify(s)
  if (p.replyFallback && s.disableAllHooks) throw new Error(`${file} sets disableAllHooks, so BOT_PROVIDER_REPLY_FALLBACK cannot work`)
  const hooks = (s.hooks ?? {}) as Record<string, unknown>
  if (typeof hooks !== 'object' || Array.isArray(hooks) || EVENTS.some(e => hooks[e] !== undefined && !Array.isArray(hooks[e]))) throw new Error(`${file}: "hooks" is not what Claude Code expects`)
  type Group = { hooks?: { command?: unknown }[] }
  for (const event of EVENTS) {
    const groups: unknown[] = ((hooks[event] as Group[]) ?? [])
      .map(g => (Array.isArray(g?.hooks) ? { ...g, hooks: g.hooks.filter(h => !HOOK.test(String(h?.command ?? ''))) } : g))
      .filter(g => !Array.isArray(g?.hooks) || g.hooks.length)
    if (p.replyFallback) {
      const cmd = launcherOf(harnessDir).replace(/'/g, `'\\''`)
      groups.push({ hooks: [{ type: 'command', command: `'${cmd}' internal reply-fallback`, timeout: 30 }] })
    }
    if (groups.length) hooks[event] = groups
    else delete hooks[event]
  }
  if (Object.keys(hooks).length) s.hooks = hooks
  else delete s.hooks
  return JSON.stringify(s) === before ? undefined : s
}

function writeObject(file: string, v: Record<string, unknown>): void {
  writeFileAtomicSync(file, `${JSON.stringify(v, null, 2)}\n`, { mode: 0o600 })
}
