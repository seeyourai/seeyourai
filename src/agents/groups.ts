// Bot groups: sections the owner makes in the bot list ("Home", "Projects"), names, moves bots into, and
// collapses. One small file in the seeyourai home, `bot-groups.json`: an ordered list of
// { id, name, collapsed, bots: [bot ID] }. Bots are keyed by their fixed ID, never a display name. A bot
// in no group shows under "Other bots" (the page works that out), so nothing disappears; a bot that no
// longer exists simply stays unlisted (it is not cleaned out, naming it again just works). The lead bot is
// pinned above all groups whatever this says. Missing, unreadable or malformed = no groups, never a crash.
// Written whole and atomically by the daemon (agents/groups-routes.ts); this imports no UI.

import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'
import { normalizeBotGroups, type BotGroup } from './groups-shape.ts'

export { normalizeBotGroups, type BotGroup }

export const BOT_GROUPS_FILE = 'bot-groups.json'
export const botGroupsPath = (seeyouraiHome: string): string => join(seeyouraiHome, BOT_GROUPS_FILE)

/** The groups on this install; none when the file is missing or cannot be read. */
export function readBotGroups(seeyouraiHome: string): BotGroup[] {
  const p = botGroupsPath(seeyouraiHome)
  try {
    if (!existsSync(p)) return []
    return normalizeBotGroups(JSON.parse(readFileSync(p, 'utf8')))
  } catch { return [] }
}

/** Replace the groups (cleaned as above); answers what was saved. */
export async function writeBotGroups(seeyouraiHome: string, raw: unknown): Promise<BotGroup[]> {
  const groups = normalizeBotGroups(raw)
  mkdirSync(seeyouraiHome, { recursive: true })
  await writeFileAtomic(botGroupsPath(seeyouraiHome), JSON.stringify({ groups }, null, 2) + '\n', { mode: 0o600 })
  return groups
}
