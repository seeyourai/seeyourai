// Legacy forwards file (`<home>/bot-forwards.json`). Forwarding on rename was removed: this file is never
// written and never used for mail delivery. Existing files on users' machines are left untouched and read
// only to power the bounce hint when someone mails an old username.

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export const FORWARDS_FILE = 'bot-forwards.json'
export const forwardsFileOf = (home: string): string => join(home, FORWARDS_FILE)

/** Old name (lower case) → bot ID or name (read-only, for legacy bounce hints). */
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
