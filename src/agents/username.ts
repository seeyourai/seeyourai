// Three names for a bot (like a chat app's): its ID (BOT_ID, permanent, agents/id.ts), its username (what
// people @ and mail; BOT_USERNAME in its declaration, changeable) and its display name (BOT_DISPLAY_NAME). Its
// *current name*, the file `bots/<name>.env`, which today is also its folder, mail box and tmux session, does
// not change. No BOT_USERNAME = the current name, so a bot made before this needs nothing.
//
// resolveBot() is a lookup from whatever someone typed to the bot that holds it NOW: its ID, its current
// name, or its current username. Dropped usernames are NOT forwarded: they are free at once, and mail to a
// dropped username bounces with a hint from past-usernames.json (or legacy bot-forwards.json, read-only).

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'
import { parseEnvFile } from '../lib/core/env-file.ts'
import { BOT_ID_KEY, BOT_ID_RE } from './id.ts'
import { readForwards } from './forwards.ts'
import { retiredIdError } from './retired.ts'
import { BOT_NAME_RE } from './name.ts'
import { resolveBotFromList, type BotNames } from './resolve.ts'
import { isMaintainerEnv, OLD_USERNAME_RE, reservedUsernameError } from '../host/view.ts'

export type { BotNames }
export const USERNAME_KEY = 'BOT_USERNAME'
export const PAST_USERNAMES_FILE = 'past-usernames.json'

export interface PastUsername {
  /** Bot's permanent ID (BOT_ID) or its declaration name if it has no BOT_ID. */
  id: string
  /** Bot's declaration name when it dropped this username. */
  name: string
  /** ISO timestamp when the bot stopped using this username. */
  until: string
}

/** Every declared bot's names. */
export function readBotNames(home: string): BotNames[] {
  const dir = join(home, 'bots')
  let files: string[] = []
  try { files = readdirSync(dir).filter(f => f.endsWith('.env')).sort() } catch { return [] }
  const past = () => Object.entries(readPastUsernames(home))
  return files.map(f => {
    const name = f.slice(0, -4)
    let env: Record<string, string> = {}
    try { env = parseEnvFile(readFileSync(join(dir, f), 'utf8')) } catch { /* unreadable: its own name only */ }
    const steward = isMaintainerEnv(env)
    const also = steward ? past().filter(([old, p]) => p.id === (env[BOT_ID_KEY] || name) && OLD_USERNAME_RE.test(old)).map(([old]) => old) : []
    return { name, ...(env[BOT_ID_KEY] ? { id: env[BOT_ID_KEY] } : {}), username: (env[USERNAME_KEY] || '').trim() || name, ...(steward ? { maintainer: true as const } : {}), ...(also.length ? { also } : {}) }
  })
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

/** The bot a reference means, or null: its ID, current name, or current username. */
export function resolveBot(home: string, ref: string, bots: BotNames[] = readBotNames(home)): BotNames | null {
  return resolveBotFromList(ref, bots)
}

/** The lasting ID of the agent `ref` means now (the one declared under that very name first); undefined when there is none, or it has no ID. */
export function agentIdNow(home: string, ref: string): string | undefined {
  const bots = readBotNames(home)
  const id = (bots.find(b => b.name === ref) ?? resolveBot(home, ref, bots))?.id?.trim()
  return id && BOT_ID_RE.test(id) ? id : undefined
}

/** Is the agent a job was made for still on this computer, and not another one that has its name now? One made before agents had an ID is known by its name only. */
export const agentStillHere = (home: string, job: { agent?: string; agentId?: string }): boolean =>
  !!job.agent && !!resolveBot(home, job.agent) && (!job.agentId || agentIdNow(home, job.agent) === job.agentId)

/** The current name mail for `ref` goes to: itself when no bot is meant (a peer, the dashboard). */
export const mailboxFor = (home: string, ref: string): string => resolveBot(home, ref)?.name ?? ref

export const pastUsernamesFileOf = (home: string): string => join(home, PAST_USERNAMES_FILE)

/** Old username (lower case) → last holder & when it was dropped. Missing or damaged = empty. */
export function readPastUsernames(home: string): Record<string, PastUsername> {
  const f = pastUsernamesFileOf(home)
  if (!existsSync(f)) return {}
  try {
    const raw = (JSON.parse(readFileSync(f, 'utf8')) as { past?: unknown } | null)?.past
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
    const out: Record<string, PastUsername> = {}
    for (const [k, v] of Object.entries(raw)) {
      if (!v || typeof v !== 'object' || Array.isArray(v)) continue
      const r = v as Partial<PastUsername>
      if (typeof r.id === 'string' && r.id && typeof r.name === 'string' && r.name && typeof r.until === 'string') {
        out[k.toLowerCase()] = { id: r.id, name: r.name, until: r.until }
      }
    }
    return out
  } catch {
    return {}
  }
}

/** Record that `old` was dropped by a bot. Read-only for delivery; used only for bounce hints. */
export async function recordPastUsername(home: string, old: string, entry: PastUsername): Promise<void> {
  const list = readPastUsernames(home)
  list[old.toLowerCase()] = entry
  await writeFileAtomic(pastUsernamesFileOf(home), JSON.stringify({ past: list }, null, 2) + '\n', { mode: 0o600 })
}

/**
 * If nobody holds `ref` now, return a bounce hint when it was used before (from past-usernames.json
 * or legacy bot-forwards.json), or null when unknown or the previous holder no longer exists.
 */
export function pastUsernameHint(home: string, ref: string, bots: BotNames[] = readBotNames(home)): string | null {
  const r = String(ref ?? '').trim()
  if (!r) return null
  const low = r.toLowerCase()
  const past = readPastUsernames(home)[low]
  if (past) {
    const bot = bots.find(b => b.id === past.id) ?? bots.find(b => b.name === past.name)
    if (!bot) return null
    const id = bot.id ?? bot.name
    return `No agent is called ${r} now. ${bot.name} (${id}) used it until ${past.until}; send to its ID or its new name ${bot.username}.`
  }
  const legacyTo = readForwards(home)[low]
  if (legacyTo) {
    const bot = bots.find(b => b.id === legacyTo) ?? bots.find(b => b.name === legacyTo)
    if (!bot) return null
    const id = bot.id ?? bot.name
    return `No agent is called ${r} now. ${bot.name} (${id}) used it before; send to its ID or its new name ${bot.username}.`
  }
  return null
}

/**
 * Why `username` cannot be `bot`'s username, or null. It must be a valid name, free of every bot's ID, current
 * name and current username, and of the names of removed bots (unless `reuse`). Dropped usernames are free at once.
 */
export function usernameError(home: string, bot: BotNames, username: string, o: { reuse?: boolean } = {}): string | null {
  if (!BOT_NAME_RE.test(username)) return `'${username}' is not a username (letters, digits, '-' and '_', starting with a letter or digit, at most 64)`
  const reserved = reservedUsernameError(username, bot.maintainer === true)
  if (reserved) return reserved
  if (same(username, 'seeyourai')) return `'${username}' is the harness's own command; pick another`
  for (const b of readBotNames(home)) {
    if (b.name === bot.name) continue
    if (same(b.name, username) || same(b.username, username) || b.id === username) return `${username} is already ${b.name === username ? "an agent's name" : `${b.name}'s username`}`
  }
  if (!o.reuse) {
    const retired = retiredIdError(home, username)
    if (retired) return retired
  }
  return null
}

export const hasBots = (home: string): boolean => existsSync(join(home, 'bots'))
