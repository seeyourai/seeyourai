// A bot's Telegram, as the dashboard's Telegram section shows and changes it: whether the
// Telegram plugin is installed (and installing it), whether BOT_CMD loads the channel, whether it
// has a token (never the token itself), whether the channel is up right now, who may message it
// (its own access.json, with pairings to approve), where its alerts go, and a getMe test. The
// routes are in bot-admin-routes.ts; `seeyourai bot access <bot> pair` approves through here too.
//
// Everything is written where it already lives, the way it is already written: BOT_CMD, the
// token and TELEGRAM_CHAT_ID through configSet (the .env), access through access.ts. A change to
// BOT_CMD applies at the bot's next restart.

import { readFile } from 'node:fs/promises'
import { botEnvPath, readDeclared, sessionOf } from '../lib/bot/bot-roster.ts'
import { hasChannel, setChannel, TELEGRAM_CHANNEL } from '../lib/bot/channel-flags.ts'
import { botPath, declaredBotDir } from '../lib/bot/config.ts'
import { parseEnvFile, type EnvRecord } from '../lib/bot/env-file.ts'
import { botChannelStatus, type ChannelHealth } from '../lib/channels/channel-status.ts'
import { isDirectChatId, resolveOperator } from '../lib/channels/operator.ts'
import { telegramGetMe, type FetchLike } from '../lib/channels/telegram-bot-api.ts'
import { fixPlugin, pluginFix, TELEGRAM_PLUGIN, userPlugins, type PluginFixResult, type PluginLookup, type PluginState, type RunCommand } from '../lib/claude/plugins.ts'
import { execCapture } from '../lib/system/proc.ts'
import { serverPath } from '../lib/system/tmux.ts'
import { accessBot, accessFileOf, botStateDir, DM_POLICIES, pairCode, readAccessState, type AccessState, type DmPolicy } from './access.ts'
import { INSTALL_CLAUDE } from './bot-ready.ts'
import { configSet } from './bots.ts'

export const TOKEN_KEY = 'TELEGRAM_BOT_TOKEN'
/** Where the bot's own alerts and back-online message go when no machine-wide id is set. */
export const CHAT_ID_KEY = 'TELEGRAM_CHAT_ID'

export interface TelegramPaths {
  seeyouraiHome: string
  /** Where `<bot>.env` is. */
  botsDir: string
  bot: string
}

/** What the section reads from the machine. Every one has a default; tests pass their own. */
export interface TelegramDeps {
  /** Which Claude Code plugins are installed. Default: this user's (CLAUDE_CONFIG_DIR, else ~/.claude). */
  plugins?: () => Promise<PluginLookup>
  /** Whether the bot's Telegram channel is up right now. Default: its process table. */
  observe?: (bot: string, session: string, botCmd: string, plugins: PluginLookup) => Promise<ObservedTelegram>
  /** Runs `claude plugin install`. Default: a real process. */
  run?: RunCommand
  /** Where claude is, for the install; null = not found. Default: where bots look for it. */
  claude?: () => Promise<string | null>
  now?: () => number
  /** What the getMe test asks Telegram with. */
  fetch?: FetchLike
}

/** Is the channel up right now: what the fleet observes, not what the config says. */
export interface ObservedTelegram {
  /** The bot's session is running. */
  running: boolean
  health: ChannelHealth
  detail: string
}

/** A pairing waiting for approval. The person was sent `code` in Telegram. Times are ms. */
export interface PendingPairing {
  code: string
  senderId: string
  createdAt?: number
  expiresAt?: number
  /** The plugin no longer accepts it: they DM the bot again for a new code. */
  expired: boolean
}

export interface TelegramAccessView {
  /** The bot's own access.json. */
  file: string
  dmPolicy: DmPolicy
  allowFrom: string[]
  /** Pairings waiting for approval, oldest first. */
  pending: PendingPairing[]
}

/** The Telegram plugin on this machine. */
export interface TelegramPluginView {
  name: string
  state: PluginState
  /** The command that installs it, or turns it on. */
  fix: string
  /** An install from this dashboard is running now. */
  installing: boolean
  /** Why the last install from here failed, until one works. */
  lastError?: string
}

/** Where the harness sends this bot's alerts and its back-online message (lib/channels/operator.ts). */
export interface TelegramAlertsView {
  to?: string
  /** per-bot / global = TELEGRAM_ADMIN_CHAT_ID here or in ~/.seeyourai/config; legacy = TELEGRAM_CHAT_ID. */
  via?: 'per-bot' | 'global' | 'legacy'
  problem?: string
}

export interface TelegramState {
  bot: string
  /** The bot's launch loads the Telegram channel: BOT_CMD has it, and the bot runs on Claude. */
  enabled: boolean
  /** The .env has a TELEGRAM_BOT_TOKEN. */
  hasToken: boolean
  /** Other bots whose .env has the same token. Only one can listen on it at a time. */
  sharedWith: string[]
  /**
   * BOT_PROVIDER is set: the bot runs on a local model, and Claude Code turns channel plugins
   * off on any endpoint but Anthropic's, so Telegram cannot reach it (docs/OLLAMA.md). Its
   * launch leaves Telegram out (providerBotCmd), whatever BOT_CMD says.
   */
  localModel: boolean
  plugin: TelegramPluginView
  /** Only when Telegram is on: is the channel up right now. */
  observed: ObservedTelegram | null
  /** TELEGRAM_CHAT_ID in the .env, or ''. Not a secret: a Telegram user id. */
  chatId: string
  alerts: TelegramAlertsView
  access: TelegramAccessView
}

/** Why Telegram can't be turned on for a bot on a local model. */
export const LOCAL_MODEL_REFUSAL =
  'Telegram is off for this bot: it runs on a local model, and Claude Code turns channel plugins off for those. Use web chat, or switch it to Claude first.'

/** Why Telegram can't be turned on while its plugin is missing. */
export const pluginRefusal = (state: PluginState): string =>
  `Telegram cannot start: its plugin (${TELEGRAM_PLUGIN}) is ${state === 'disabled' ? 'installed but turned off' : 'not installed'} on this machine, and Claude Code starts a bot without it and says nothing. ` +
  `Press "${state === 'disabled' ? 'Turn plugin on' : 'Install plugin'}" first, or run: ${pluginFix(TELEGRAM_PLUGIN, state)}`

/** A provider bot (BOT_PROVIDER, e.g. ollama) gets no channel plugins. */
export const runsLocalModel = (env: EnvRecord): boolean => (env.BOT_PROVIDER ?? '').trim() !== ''

/** A refusal the page shows as it is. */
export class TelegramError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message)
  }
}

/** The other bots that have this token. Never matches an empty one. */
export function botsSharingToken(declared: readonly { name: string; env: EnvRecord }[], self: string, token: string): string[] {
  const t = token.trim()
  if (!t) return []
  return declared.filter(d => d.name !== self && (d.env[TOKEN_KEY] ?? '').trim() === t).map(d => d.name)
}

/** The bot's .env; an unknown bot is a 404. */
export async function envOf(p: TelegramPaths): Promise<EnvRecord> {
  const f = botEnvPath(p.botsDir, p.bot)
  if (!(await Bun.file(f).exists())) throw new TelegramError(`unknown bot: ${p.bot}`, 404)
  return parseEnvFile(await readFile(f, 'utf8'))
}

async function sharing(p: TelegramPaths, token: string): Promise<string[]> {
  if (!token.trim()) return []
  return botsSharingToken((await readDeclared(p.botsDir, { sort: true, unreadable: 'skip' })) ?? [], p.bot, token)
}

async function accessFile(p: TelegramPaths): Promise<string> {
  return accessFileOf(await botStateDir(p.seeyouraiHome, p.botsDir, p.bot))
}

/** access.json's pending pairings, as the section lists them: oldest first. */
export function pendingPairings(pending: AccessState['pending'], now: number): PendingPairing[] {
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
  return Object.entries(pending)
    .map(([code, e]) => {
      const createdAt = num(e.createdAt)
      const expiresAt = num(e.expiresAt)
      return { code, senderId: String(e.senderId), ...(createdAt !== undefined ? { createdAt } : {}), ...(expiresAt !== undefined ? { expiresAt } : {}), expired: expiresAt !== undefined && expiresAt < now }
    })
    .sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0))
}

async function accessView(file: string, now: number): Promise<TelegramAccessView> {
  const a = await readAccessState(file)
  return { file, dmPolicy: a.dmPolicy, allowFrom: a.allowFrom.map(String), pending: pendingPairings(a.pending, now) }
}

function alertsView(env: EnvRecord, seeyouraiHome: string): TelegramAlertsView {
  const r = resolveOperator(env as Record<string, string>, seeyouraiHome)
  return r.chatId ? { to: r.chatId, via: r.source } : { problem: r.problem }
}

const now = (d: TelegramDeps) => (d.now ?? Date.now)()
const pluginsOf = (d: TelegramDeps) => (d.plugins ?? userPlugins)()

async function observeTelegram(bot: string, session: string, botCmd: string, plugins: PluginLookup): Promise<ObservedTelegram> {
  const s = await botChannelStatus(bot, session, botCmd, undefined, { plugins })
  const c = s.channels.find(c => c.name === 'telegram')
  return { running: s.agentUp, health: c?.health ?? 'unknown', detail: c?.detail ?? s.note ?? '' }
}

// One install at a time, for the whole machine: the plugin is the user's, not a bot's.
let installing: Promise<PluginFixResult> | null = null
let lastInstallError: string | undefined

export async function readTelegramState(p: TelegramPaths, d: TelegramDeps = {}): Promise<TelegramState> {
  const env = await envOf(p)
  const token = (env[TOKEN_KEY] ?? '').trim()
  const localModel = runsLocalModel(env)
  const botCmd = env.BOT_CMD || 'claude'
  const enabled = !localModel && hasChannel(botCmd, TELEGRAM_CHANNEL)
  const plugins = await pluginsOf(d)
  const state = plugins(TELEGRAM_PLUGIN, declaredBotDir(p.seeyouraiHome, p.bot, env))
  const observed = enabled
    ? await (d.observe ?? observeTelegram)(p.bot, sessionOf(p.bot, env), botCmd, plugins).catch((e): ObservedTelegram => ({ running: false, health: 'unknown', detail: `could not check: ${e instanceof Error ? e.message : String(e)}` }))
    : null
  return {
    bot: p.bot,
    enabled,
    hasToken: token !== '',
    sharedWith: await sharing(p, token),
    localModel,
    plugin: { name: TELEGRAM_PLUGIN, state, fix: pluginFix(TELEGRAM_PLUGIN, state), installing: installing !== null, ...(lastInstallError ? { lastError: lastInstallError } : {}) },
    observed,
    chatId: (env[CHAT_ID_KEY] ?? '').trim(),
    alerts: alertsView(env, p.seeyouraiHome),
    access: await accessView(await accessFile(p), now(d)),
  }
}

/** Where claude is for a bot: the PATH its watchdog gives it. */
async function findClaude(): Promise<string | null> {
  return Bun.which('claude', { PATH: botPath((await serverPath().catch(() => null)) ?? process.env.PATH) })
}

/** A real `claude plugin install`, on the bots' PATH, with no Telegram variables: nothing it
 *  starts may take a bot's token. Three minutes at most. */
const runForReal = async (argv: string[]) => {
  const env: Record<string, string | undefined> = { ...process.env, PATH: botPath((await serverPath().catch(() => null)) ?? process.env.PATH) }
  for (const k of Object.keys(env)) if (k.startsWith('TELEGRAM_')) delete env[k]
  return execCapture(argv, { env, timeoutMs: 180_000 })
}

/**
 * Install the Telegram plugin for this user (or turn it on, when it is installed but off), with
 * `claude plugin install telegram@claude-plugins-official --scope user`. One at a time: a second
 * call while one runs gets the same answer.
 */
export function installTelegramPlugin(d: TelegramDeps = {}): Promise<PluginFixResult> {
  installing ??= (async (): Promise<PluginFixResult> => {
    const state = (await pluginsOf(d))(TELEGRAM_PLUGIN)
    if (state === 'installed') return { ok: true, output: `${TELEGRAM_PLUGIN} is already installed` }
    const claude = await (d.claude ?? findClaude)()
    if (!claude) return { ok: false, reason: `Claude Code is not installed where bots look for it, so the plugin cannot be installed. Install Claude Code first: ${INSTALL_CLAUDE}` }
    return fixPlugin(TELEGRAM_PLUGIN, state, claude, d.run ?? runForReal)
  })()
    .catch((e): PluginFixResult => ({ ok: false, reason: e instanceof Error ? e.message : String(e) }))
    .then(r => {
      lastInstallError = r.ok ? undefined : r.reason
      installing = null
      return r
    })
  return installing
}

/**
 * Turn the channel on or off in BOT_CMD. On needs a saved token and the plugin installed: turning
 * it on does not install the plugin, because that changes Claude Code for the whole user account.
 * `changed` false = it already was.
 */
export async function setTelegramEnabled(p: TelegramPaths, on: boolean, d: TelegramDeps = {}): Promise<{ changed: boolean }> {
  const env = await envOf(p)
  if (on && !(env[TOKEN_KEY] ?? '').trim()) throw new TelegramError('Save a bot token first: without one the Telegram channel cannot start.')
  // Off is always allowed, so a bot switched to a local model can still be cleaned up.
  if (on && runsLocalModel(env)) throw new TelegramError(LOCAL_MODEL_REFUSAL, 409)
  if (on) {
    const state = (await pluginsOf(d))(TELEGRAM_PLUGIN, declaredBotDir(p.seeyouraiHome, p.bot, env))
    if (state !== 'installed') throw new TelegramError(pluginRefusal(state), 409)
  }
  const cmd = env.BOT_CMD || 'claude'
  const next = setChannel(cmd, TELEGRAM_CHANNEL, on)
  if (next === cmd) return { changed: false }
  await configSet(p.botsDir, p.bot, 'BOT_CMD', next)
  return { changed: true }
}

/** Not `error` for a failed test: the page's fetch takes that for a failed request. */
export type TelegramTest = { ok: true; username: string; sharedWith: string[] } | { ok: false; reason: string; sharedWith: string[] }

/** getMe with `token` when one is typed, else the saved one. Never getUpdates. */
export async function testTelegram(p: TelegramPaths, typed: string | undefined, o: Pick<TelegramDeps, 'fetch'> = {}): Promise<TelegramTest> {
  const env = await envOf(p)
  const token = (typed ?? '').trim() || (env[TOKEN_KEY] ?? '').trim()
  if (!token) return { ok: false, reason: 'There is no token to test: type one, or save one first.', sharedWith: [] }
  const sharedWith = await sharing(p, token)
  const me = await telegramGetMe(token, { fetch: o.fetch })
  return me.ok ? { ok: true, username: me.username, sharedWith } : { ok: false, reason: me.error, sharedWith }
}

export type AccessChange = { policy: string } | { add: string } | { remove: string } | { deny: string }

/** Change who may message the bot, through access.ts. */
export async function changeTelegramAccess(p: TelegramPaths, change: AccessChange, d: TelegramDeps = {}): Promise<TelegramAccessView> {
  await envOf(p)
  const file = await accessFile(p)
  if ('policy' in change) {
    if (!(DM_POLICIES as readonly string[]).includes(change.policy)) throw new TelegramError(`policy must be one of: ${DM_POLICIES.join(', ')}`)
    await accessBot(file, 'policy', change.policy)
  } else if ('add' in change) {
    const id = String(change.add).trim()
    if (!/^\d{1,20}$/.test(id)) throw new TelegramError('A Telegram user id is a number, like 123456789 (not a @username).')
    await accessBot(file, 'add', id)
  } else if ('remove' in change) {
    await accessBot(file, 'remove', String(change.remove).trim())
  } else if ('deny' in change) {
    await accessBot(file, 'deny', String(change.deny).trim()).catch(e => { throw new TelegramError(e instanceof Error ? e.message : String(e), 404) })
  } else {
    throw new TelegramError('nothing to change')
  }
  return accessView(file, now(d))
}

export interface Approved {
  senderId: string
  /** TELEGRAM_CHAT_ID was empty and is now this person's chat id; else null. */
  chatIdSet: string | null
  alerts: TelegramAlertsView
  access: TelegramAccessView
  /** What happened, in a sentence or two, for the page and the CLI. */
  said: string
}

/** What an approval did, in plain words. */
export function approvedSays(a: Pick<Approved, 'senderId' | 'chatIdSet' | 'alerts'>): string {
  const lines = [`Approved ${a.senderId}: they can message the bot now, and the bot tells them so in Telegram.`]
  if (a.chatIdSet) {
    const goes = a.alerts.to === a.chatIdSet ? `the bot's alerts and its back-online message go there from its next restart` : `alerts still go to ${a.alerts.to} (TELEGRAM_ADMIN_CHAT_ID comes first)`
    lines.push(`TELEGRAM_CHAT_ID was empty, so it is now ${a.chatIdSet}: ${goes}.`)
  }
  return lines.join(' ')
}

/**
 * Approve a pairing code: the person is allowed, the plugin tells them, and when TELEGRAM_CHAT_ID
 * is empty it becomes their chat id (a direct chat only, never a group). The page and
 * `seeyourai bot access <bot> pair <code>` both approve through here.
 */
export async function approveTelegramPairing(p: TelegramPaths, code: string, d: TelegramDeps = {}): Promise<Approved> {
  const env = await envOf(p)
  const file = await accessFile(p)
  const c = code.trim()
  if (!c) throw new TelegramError('Which code? It is the one the bot sent in Telegram.')
  const paired = await pairCode(file, c, now(d)).catch(e => { throw new TelegramError(e instanceof Error ? e.message : String(e), 404) })
  let chatIdSet: string | null = null
  if (!(env[CHAT_ID_KEY] ?? '').trim() && isDirectChatId(paired.chatId)) {
    await configSet(p.botsDir, p.bot, CHAT_ID_KEY, paired.chatId)
    chatIdSet = paired.chatId
  }
  const alerts = alertsView({ ...env, ...(chatIdSet ? { [CHAT_ID_KEY]: chatIdSet } : {}) }, p.seeyouraiHome)
  const r = { senderId: paired.senderId, chatIdSet, alerts }
  return { ...r, access: await accessView(file, now(d)), said: approvedSays(r) }
}
