// The IDs of bots that were removed, for good. A bot's name is its machine ID: its mail,
// cards, history and settings are kept under it, and `bot remove` leaves its folder in
// place. A new bot given an old ID would inherit all of that, so an ID that was used is
// never handed out again. One file per install, written atomically; the only writers are
// the remove paths, the only readers the create paths.

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'

export const RETIRED_FILE = 'retired-bots.json'

export const retiredFileOf = (home: string): string => join(home, RETIRED_FILE)

/** The file is there but cannot be read: creating a bot must stop rather than guess. */
export class RetiredListError extends Error {}

/** Name (lower case) → when it was removed (ISO time). Missing file = empty. */
export function readRetired(home: string): Record<string, string> {
  const f = retiredFileOf(home)
  if (!existsSync(f)) return {}
  let data: unknown
  try {
    data = JSON.parse(readFileSync(f, 'utf8'))
  } catch {
    throw new RetiredListError(`${f} is damaged, so seeyourai cannot tell which agent IDs were used before. Fix or restore that file (it is JSON: {"helperbot": "2026-12-01T10:00:00.000Z"}), then try again.`)
  }
  const bots = (data as { bots?: unknown } | null)?.bots
  if (!bots || typeof bots !== 'object' || Array.isArray(bots)) throw new RetiredListError(`${f} is damaged (no "bots" list), so seeyourai cannot tell which agent IDs were used before. Fix or restore that file, then try again.`)
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(bots)) out[k.toLowerCase()] = typeof v === 'string' ? v : ''
  return out
}

/** Record a removed bot. Keeps the first removal time if the ID is already there. */
export async function retireBotId(home: string, name: string, now: Date = new Date()): Promise<void> {
  const list = readRetired(home)
  const key = name.toLowerCase()
  if (list[key]) return
  list[key] = now.toISOString()
  await writeFileAtomic(retiredFileOf(home), JSON.stringify({ bots: list }, null, 2) + '\n', { mode: 0o600 })
}

/** A sentence for the person if this ID may not be used again, else null. Throws
 *  RetiredListError when the list cannot be read. */
export function retiredIdError(home: string, name: string): string | null {
  const at = readRetired(home)[name.toLowerCase()]
  if (at === undefined) return null
  const day = at.slice(0, 10)
  return `${name} was used by an agent you removed${day ? ` on ${day}` : ''}; its mail, cards and history are still on disk, and a new agent of that name would inherit them. Pick another name, like ${name}2.`
}
