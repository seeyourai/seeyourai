// Where a bot's old username goes. Changing a username (commands/bot-username.ts) leaves everything else where it
// is; this list, `<home>/bot-forwards.json` ({"forwards": {"old username": "bot ID"}}), keeps the old one working:
// mail to it arrives at the same bot (lib/bot/bot-username.ts resolves it). A bot that has that name now (as
// its ID, current name or username) always wins over a forward. Missing or damaged = no forwards, never a
// crash: the worst case is that mail to an old username bounces as it would have.

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from '../core/atomic-write.ts'

export const FORWARDS_FILE = 'bot-forwards.json'
export const forwardsFileOf = (home: string): string => join(home, FORWARDS_FILE)

/** Old name (lower case) → new name. */
export function readForwards(home: string): Record<string, string> {
  const f = forwardsFileOf(home)
  if (!existsSync(f)) return {}
  try {
    const raw = (JSON.parse(readFileSync(f, 'utf8')) as { forwards?: unknown } | null)?.forwards
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
    const out: Record<string, string> = {}
    for (const [k, v] of Object.entries(raw)) if (typeof v === 'string' && v) out[k.toLowerCase()] = v
    return out
  } catch {
    return {}
  }
}

async function save(home: string, forwards: Record<string, string>): Promise<void> {
  await writeFileAtomic(forwardsFileOf(home), JSON.stringify({ forwards }, null, 2) + '\n', { mode: 0o600 })
}

/** `old` (a username the bot had) now goes to the bot `to` (its ID, or its current name when it has none yet). */
export async function addForward(home: string, old: string, to: string): Promise<void> {
  const list = readForwards(home)
  list[old.toLowerCase()] = to
  await save(home, list)
}

/** Stop forwarding `old` (a rollback, or the name taken again). */
export async function dropForward(home: string, old: string): Promise<void> {
  const list = readForwards(home)
  if (!(old.toLowerCase() in list)) return
  delete list[old.toLowerCase()]
  await save(home, list)
}
