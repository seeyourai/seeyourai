// Three names for a bot (like a chat app's): its ID (BOT_ID, permanent, lib/bot/bot-id.ts), its username (what
// people @ and mail; BOT_USERNAME in its declaration, changeable) and its display name (BOT_DISPLAY_NAME). Its
// *current name*, the file `bots/<name>.env`, which today is also its folder, mail box and tmux session, does
// not change. No BOT_USERNAME = the current name, so a bot made before this needs nothing.
//
// resolveBot() is the one lookup from whatever someone typed to the bot: its ID, its current name, its
// username, or a username it had before (bot-forwards.json, old username → ID). The answer is the current name,
// which is where its mail box and folder are. Mail addressing uses it (commands/mail.ts, the mail channel).
// Reads the declarations synchronously and has no dependencies on the rest of the harness.

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseEnvFile } from './env-file.ts'
import { BOT_ID_KEY } from './bot-id.ts'
import { readForwards } from './bot-forwards.ts'
import { retiredIdError } from './retired-bots.ts'
import { BOT_NAME_RE } from './bot-name.ts'

export const USERNAME_KEY = 'BOT_USERNAME'

export interface BotNames {
  /** The current name: the declaration's file name. */
  name: string
  id?: string
  username: string
}

/** Every declared bot's names. */
export function readBotNames(home: string): BotNames[] {
  const dir = join(home, 'bots')
  let files: string[] = []
  try { files = readdirSync(dir).filter(f => f.endsWith('.env')).sort() } catch { return [] }
  return files.map(f => {
    const name = f.slice(0, -4)
    let env: Record<string, string> = {}
    try { env = parseEnvFile(readFileSync(join(dir, f), 'utf8')) } catch { /* unreadable: its own name only */ }
    return { name, ...(env[BOT_ID_KEY] ? { id: env[BOT_ID_KEY] } : {}), username: (env[USERNAME_KEY] || '').trim() || name }
  })
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

/** The bot a reference means, or null: its ID, current name, username, or an earlier username. */
export function resolveBot(home: string, ref: string, bots: BotNames[] = readBotNames(home)): BotNames | null {
  const r = String(ref ?? '').trim()
  if (!r) return null
  const hit = bots.find(b => b.id === r) ?? bots.find(b => b.name === r) ?? bots.find(b => same(b.name, r)) ?? bots.find(b => same(b.username, r))
  if (hit) return hit
  const to = readForwards(home)[r.toLowerCase()]
  return to ? bots.find(b => b.id === to) ?? bots.find(b => b.name === to) ?? null : null
}

/** The current name mail for `ref` goes to: itself when no bot is meant (a peer, the dashboard). */
export const mailboxFor = (home: string, ref: string): string => resolveBot(home, ref)?.name ?? ref

/**
 * Why `username` cannot be `bot`'s username, or null. It must be a valid name, free of every bot's ID, current
 * name and username, of the names of removed bots (unless `reuse`), and of an earlier username of another bot.
 * One of this bot's own earlier usernames is free again.
 */
export function usernameError(home: string, bot: BotNames, username: string, o: { reuse?: boolean } = {}): string | null {
  if (!BOT_NAME_RE.test(username)) return `'${username}' is not a username (letters, digits, '-' and '_', starting with a letter or digit, at most 64)`
  if (same(username, 'seeyourai')) return `'${username}' is the harness's own command; pick another`
  for (const b of readBotNames(home)) {
    if (b.name === bot.name) continue
    if (same(b.name, username) || same(b.username, username) || b.id === username) return `${username} is already ${b.name === username ? "a bot's name" : `${b.name}'s username`}`
  }
  const forwardedTo = readForwards(home)[username.toLowerCase()]
  if (forwardedTo && forwardedTo !== bot.id && forwardedTo !== bot.name && !o.reuse) return `${username} was another bot's username, and mail to it still goes there. Pick another name (or --reuse-retired-id, which takes it over)`
  if (!o.reuse) {
    const retired = retiredIdError(home, username)
    if (retired) return retired
  }
  return null
}

export const hasBots = (home: string): boolean => existsSync(join(home, 'bots'))
