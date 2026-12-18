// Buzz's one setting for this computer: which agents Buzz may reach.
//
// Buzz has one identity per computer, so unlike Telegram there is no secret per agent: just
// this file, $SEEYOURAI_HOME/buzz/config.json,
//
//   { "agents": "all" }              every agent here, and any made later
//   { "agents": ["mybot", "helperbot"] }   only these
//
// Missing or unreadable = no agents (Buzz is off). The folders Buzz and the agents share live
// beside it (channels/buzz/buzz.ts).

import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { buzzRoot } from '../../../channels/buzz/buzz.ts'
import { writeFileAtomic } from '../core/atomic-write.ts'
import { BOT_NAME_RE } from '../bot/bot-name.ts'

export type BuzzAgents = 'all' | string[]
export interface BuzzConfig {
  agents: BuzzAgents
  /**
   * Agents that may read what OTHER people wrote in a thread when the owner calls them (never what sets
   * them off: that stays the owner alone). Absent = nobody: the default, and what a missing, unreadable
   * or malformed value means.
   */
  readOthers?: BuzzAgents
}

export const buzzConfigPath = (home: string): string => join(buzzRoot(home), 'config.json')
/** The `buzz` app token's plaintext, kept for the Buzz bridge (0600). Only its digest is in the auth store. */
export const buzzTokenPath = (home: string): string => join(buzzRoot(home), 'token')

/** The app token's name: the bridge looks for this one. */
export const BUZZ_APP = 'buzz'

/** Whatever was written, as a config: anything malformed is dropped, never an error. */
export function sanitizeBuzzConfig(raw: unknown): BuzzConfig {
  const r = raw as { agents?: unknown; readOthers?: unknown } | null
  const names = (v: unknown): string[] => [...new Set(Array.isArray(v) ? v.filter((a): a is string => typeof a === 'string' && BOT_NAME_RE.test(a)) : [])]
  const agents: BuzzAgents = r?.agents === 'all' ? 'all' : names(r?.agents)
  // Only an explicit 'all' or a non-empty list of valid names turns reading on; anything else leaves it off.
  const others: BuzzAgents = r?.readOthers === 'all' ? 'all' : names(r?.readOthers)
  return others === 'all' || others.length ? { agents, readOthers: others } : { agents }
}

export async function readBuzzConfig(home: string): Promise<BuzzConfig> {
  try {
    return sanitizeBuzzConfig(JSON.parse(await readFile(buzzConfigPath(home), 'utf8')))
  } catch {
    return { agents: [] }
  }
}

export async function writeBuzzConfig(home: string, config: BuzzConfig): Promise<void> {
  await mkdir(buzzRoot(home), { recursive: true, mode: 0o700 })
  await writeFileAtomic(buzzConfigPath(home), `${JSON.stringify(sanitizeBuzzConfig(config), null, 2)}\n`, { mode: 0o600 })
}

/** Does the setting say Buzz may reach this agent? (Whether it has been applied is apply.ts.) */
export const wantsBuzz = (config: BuzzConfig, agent: string): boolean => config.agents === 'all' || config.agents.includes(agent)

/** May this agent read what other people wrote (in a thread the owner called it in)? Off unless the setting says so. */
export const readsOthers = (config: BuzzConfig, agent: string): boolean => config.readOthers === 'all' || (Array.isArray(config.readOthers) && config.readOthers.includes(agent))
