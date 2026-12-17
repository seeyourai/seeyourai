// The OPERATOR CHANNEL: the harness's own line to the person running the fleet.
//
// Framework notifications go HERE and only here, from the harness to Telegram's HTTP API,
// with no agent, plugin or tmux pane involved: they must work when the agent is broken.
//   - One numeric Telegram user id in ~/.seeyourai/config, inherited by every bot. A
//     per-bot override works but is never required.
//   - ADMIN ONLY: from config, never from an inbound message. A GROUP id (negative) is
//     refused.
//   - UNSET: fail loud, send nothing.

import { join } from 'node:path'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { parseEnvFile } from '../bot/env-file.ts'
import { declaredFilesIn } from '../bot/bot-roster.ts'

/** Harness-global config file: non-git local settings shared by every bot. */
export function globalConfigPath(seeyouraiHome: string): string {
  return join(seeyouraiHome, 'config')
}

export function loadGlobalConfig(seeyouraiHome: string): Record<string, string> {
  const p = globalConfigPath(seeyouraiHome)
  try {
    if (existsSync(p)) return parseEnvFile(readFileSync(p, 'utf8'))
  } catch {
    // unreadable/malformed global config → treat as empty; the caller fails loud
    // downstream if that leaves the operator id unset.
  }
  return {}
}

// A user's chat id is a positive integer; a group's or channel's is negative.
export function isDirectChatId(id: string | undefined): boolean {
  return !!id && /^\d+$/.test(id.trim())
}

export interface OperatorResolution {
  /** The resolved admin destination, when a valid DM id was configured. */
  chatId?: string
  /** Where it came from (for logs/debug). */
  source?: 'per-bot' | 'global' | 'legacy'
  /** Set when unusable (unset, or a group id). The caller MUST fail loud and
   *  send nothing — never fall back to any other chat. */
  problem?: string
}


/** A local bot that can carry framework alerts to the admin (holds a token). */
export interface TokenHolder {
  name: string
  token: string
}

// Token-holding bots declared on THIS host, in deterministic (sorted) order.
export function localTokenHolders(botsDir: string): TokenHolder[] {
  let entries: string[]
  try {
    entries = readdirSync(botsDir)
  } catch {
    return []
  }
  const out: TokenHolder[] = []
  for (const { name, envPath } of declaredFilesIn(botsDir, entries, { sort: true })) {
    try {
      const token = (parseEnvFile(readFileSync(envPath, 'utf8')).TELEGRAM_BOT_TOKEN || '').trim()
      if (token) out.push({ name, token })
    } catch {
      // unreadable .env — skip
    }
  }
  return out
}

export interface OperatorTransport {
  token: string
  /** The bot whose Telegram token carries the alert. */
  via: string
  /** false only for the bot's OWN token; true when relayed through another bot. */
  relayed: boolean
}

// How THIS bot reaches the admin, always on this computer, because the network may be what is
// failing: its own token, else OPERATOR_TRANSPORT_BOT's, else any token-holding bot's
// (deterministic pick). null: the caller must FAIL LOUD. The message still names the
// originating bot.
export function resolveOperatorTransport(
  botName: string,
  ownToken: string | undefined,
  botsDir: string,
  seeyouraiHome: string,
): OperatorTransport | null {
  if (ownToken && ownToken.trim()) return { token: ownToken.trim(), via: botName, relayed: false }
  const holders = localTokenHolders(botsDir)
  if (!holders.length) return null
  const designated = (loadGlobalConfig(seeyouraiHome).OPERATOR_TRANSPORT_BOT || '').trim()
  const pick = (designated && holders.find(h => h.name === designated)) || holders[0]
  return pick ? { token: pick.token, via: pick.name, relayed: true } : null
}

// The operator's chat id: per-bot TELEGRAM_ADMIN_CHAT_ID, then the global one, then the
// deprecated per-bot TELEGRAM_CHAT_ID. A group id is refused at every step.
export function resolveOperator(
  raw: Record<string, string>,
  seeyouraiHome: string,
): OperatorResolution {
  const global = loadGlobalConfig(seeyouraiHome)
  const tiers: Array<[string, OperatorResolution['source']]> = [
    [(raw.TELEGRAM_ADMIN_CHAT_ID || '').trim(), 'per-bot'],
    [(global.TELEGRAM_ADMIN_CHAT_ID || '').trim(), 'global'],
    [(raw.TELEGRAM_CHAT_ID || '').trim(), 'legacy'],
  ]
  for (const [val, source] of tiers) {
    if (!val) continue
    if (!isDirectChatId(val)) {
      return {
        problem:
          `${source} operator id "${val}" is a group/channel id, not a Telegram DM — refused; ` +
          `framework/status alerts must never reach a group. Set TELEGRAM_ADMIN_CHAT_ID (your numeric Telegram user id) in ~/.seeyourai/config.`,
      }
    }
    return { chatId: val, source }
  }
  return {
    problem:
      'no operator (admin) Telegram id configured — set TELEGRAM_ADMIN_CHAT_ID (your numeric Telegram user id) in ~/.seeyourai/config.',
  }
}
