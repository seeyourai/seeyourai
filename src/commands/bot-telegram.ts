// A bot's Telegram, as the dashboard's Telegram section shows and changes it: whether BOT_CMD
// loads the channel, whether it has a token (never the token itself), who may message it
// (its own access.json), and a getMe test. The routes are in bot-admin-routes.ts.
//
// Everything is written where it already lives, the way it is already written: BOT_CMD and the
// token through configSet (the .env), access through access.ts. A change to BOT_CMD applies at
// the bot's next restart.

import { readFile } from 'node:fs/promises'
import { botEnvPath, readDeclared } from '../lib/bot/bot-roster.ts'
import { channelsOf, isTelegramChannel, setTelegramChannel, useOwnTelegramChannel, usesStockTelegram } from '../lib/bot/channel-flags.ts'
import { parseEnvFile, type EnvRecord } from '../lib/bot/env-file.ts'
import { telegramGetMe, type FetchLike } from '../lib/channels/telegram-bot-api.ts'
import { accessBot, accessFileOf, botStateDir, DM_POLICIES, readAccessState, type DmPolicy } from './access.ts'
import { configSet } from './bots.ts'
import { isMaintainerEnv } from '../lib/bot/maintainer-role.ts'

export const TOKEN_KEY = 'TELEGRAM_BOT_TOKEN'

export interface TelegramPaths {
  seeyouraiHome: string
  /** Where `<bot>.env` is. */
  botsDir: string
  bot: string
}

export interface TelegramAccessView {
  /** The bot's own access.json. */
  file: string
  dmPolicy: DmPolicy
  allowFrom: string[]
  /** Pairings waiting for approval. Their codes are not shown. */
  pending: number
}

export interface TelegramState {
  bot: string
  /** The bot's launch loads the Telegram channel: BOT_CMD has it. */
  enabled: boolean
  /** The .env has a TELEGRAM_BOT_TOKEN. */
  hasToken: boolean
  /** Other bots whose .env has the same token. Only one can listen on it at a time. */
  sharedWith: string[]
  /**
   * BOT_PROVIDER is set: the bot runs on a local model, and Claude Code turns channel plugins
   * off on any endpoint but Anthropic's. Its launch loads our own Telegram channel (providerBotCmd),
   * which types each message into the session (docs/TELEGRAM.md).
   */
  localModel: boolean
  /** BOT_CMD loads Claude Code's stock Telegram plugin: the agent cannot sleep until it uses the built-in channel. */
  stockPlugin: boolean
  access: TelegramAccessView
}

/** A provider bot (BOT_PROVIDER, e.g. ollama) gets no channel plugins, and Telegram by typed delivery. */
export const runsLocalModel = (env: EnvRecord): boolean => (env.BOT_PROVIDER ?? '').trim() !== ''

/** A refusal the page shows as it is. */
const MAINTAINER_NO_TELEGRAM = "this is a computer's Maintainer, which has the web chat only: no Telegram, since only its owner talks to it, in the dashboard"
const refuseForMaintainer = (env: EnvRecord): void => { if (isMaintainerEnv(env)) throw new TelegramError(MAINTAINER_NO_TELEGRAM, 403) }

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

async function envOf(p: TelegramPaths): Promise<EnvRecord> {
  const f = botEnvPath(p.botsDir, p.bot)
  if (!(await Bun.file(f).exists())) throw new TelegramError(`unknown agent: ${p.bot} (unknown bot)`, 404)
  return parseEnvFile(await readFile(f, 'utf8'))
}

async function sharing(p: TelegramPaths, token: string): Promise<string[]> {
  if (!token.trim()) return []
  return botsSharingToken((await readDeclared(p.botsDir, { sort: true, unreadable: 'skip' })) ?? [], p.bot, token)
}

async function accessFile(p: TelegramPaths): Promise<string> {
  return accessFileOf(await botStateDir(p.seeyouraiHome, p.botsDir, p.bot))
}

async function accessView(file: string): Promise<TelegramAccessView> {
  const a = await readAccessState(file)
  return { file, dmPolicy: a.dmPolicy, allowFrom: a.allowFrom.map(String), pending: Object.keys(a.pending).length }
}

export async function readTelegramState(p: TelegramPaths): Promise<TelegramState> {
  const env = await envOf(p)
  const token = (env[TOKEN_KEY] ?? '').trim()
  const localModel = runsLocalModel(env)
  return {
    bot: p.bot,
    enabled: channelsOf(env.BOT_CMD || 'claude').some(isTelegramChannel),
    hasToken: token !== '',
    sharedWith: await sharing(p, token),
    localModel,
    stockPlugin: usesStockTelegram(env.BOT_CMD || 'claude'),
    access: await accessView(await accessFile(p)),
  }
}

/** Turn the channel on or off in BOT_CMD. On needs a saved token. `changed` false = it already was.
 *  On adds the built-in channel unless either form is already there. */
export async function setTelegramEnabled(p: TelegramPaths, on: boolean): Promise<{ changed: boolean }> {
  const env = await envOf(p)
  if (on) refuseForMaintainer(env)
  if (on && !(env[TOKEN_KEY] ?? '').trim()) throw new TelegramError('Save a bot token first: without one the Telegram channel cannot start.')
  const cmd = env.BOT_CMD || 'claude'
  const next = setTelegramChannel(cmd, on)
  if (next === cmd) return { changed: false }
  await configSet(p.botsDir, p.bot, 'BOT_CMD', next)
  return { changed: true }
}

/** Swap the stock Telegram plugin in BOT_CMD for the built-in channel (same tools, same access.json). Applies at the next restart. */
export async function useBuiltInTelegram(p: TelegramPaths): Promise<{ changed: boolean }> {
  const env = await envOf(p)
  refuseForMaintainer(env)
  const cmd = env.BOT_CMD || 'claude'
  const next = useOwnTelegramChannel(cmd)
  if (next === cmd) return { changed: false }
  await configSet(p.botsDir, p.bot, 'BOT_CMD', next)
  return { changed: true }
}

/** Not `error` for a failed test: the page's fetch takes that for a failed request. */
export type TelegramTest = { ok: true; username: string; sharedWith: string[] } | { ok: false; reason: string; sharedWith: string[] }

/** getMe with `token` when one is typed, else the saved one. Never getUpdates. */
export async function testTelegram(p: TelegramPaths, typed: string | undefined, o: { fetch?: FetchLike } = {}): Promise<TelegramTest> {
  const env = await envOf(p)
  const token = (typed ?? '').trim() || (env[TOKEN_KEY] ?? '').trim()
  if (!token) return { ok: false, reason: 'There is no token to test: type one, or save one first.', sharedWith: [] }
  const sharedWith = await sharing(p, token)
  const me = await telegramGetMe(token, { fetch: o.fetch })
  return me.ok ? { ok: true, username: me.username, sharedWith } : { ok: false, reason: me.error, sharedWith }
}

export type AccessChange = { policy: string } | { add: string } | { remove: string }

/** Change who may message the bot, through access.ts. */
export async function changeTelegramAccess(p: TelegramPaths, change: AccessChange): Promise<TelegramAccessView> {
  const env = await envOf(p)
  if (!('remove' in change)) refuseForMaintainer(env)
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
  } else {
    throw new TelegramError('nothing to change')
  }
  return accessView(file)
}
