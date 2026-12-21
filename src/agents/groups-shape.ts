// The shape of bot groups (see agents/groups.ts) and the one cleaner every read and write goes through. Pure
// and free of Node, so the page imports its type and the tests its cleaner.

export interface BotGroup { id: string; name: string; collapsed: boolean; bots: string[] }

export const MAX_GROUPS = 40
export const MAX_NAME = 40
const MAX_BOTS = 500

const botIdOk = (s: unknown): s is string => typeof s === 'string' && s.length > 0 && s.length <= 100 && !s.startsWith('.') && !/[/\\@\s]/.test(s)

/**
 * Whatever was read or sent, as a clean list: groups with a name (trimmed, cut to MAX_NAME), a unique id
 * (made when missing), a flag, and bot IDs each in at most one group (the first group naming it keeps it).
 * Anything that is not a group is dropped. Never throws.
 */
export function normalizeBotGroups(raw: unknown): BotGroup[] {
  const list = Array.isArray(raw) ? raw : raw && typeof raw === 'object' && Array.isArray((raw as { groups?: unknown }).groups) ? (raw as { groups: unknown[] }).groups : []
  const ids = new Set<string>()
  const placed = new Set<string>()
  const out: BotGroup[] = []
  for (const g of list.slice(0, MAX_GROUPS)) {
    if (!g || typeof g !== 'object') continue
    const o = g as Record<string, unknown>
    const name = typeof o.name === 'string' ? o.name.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME) : ''
    if (!name) continue
    let id = typeof o.id === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(o.id) ? o.id : ''
    if (!id || ids.has(id)) { do id = `g-${[...crypto.getRandomValues(new Uint8Array(4))].map(n => n.toString(16).padStart(2, '0')).join('')}`; while (ids.has(id)) }
    ids.add(id)
    const bots: string[] = []
    for (const b of Array.isArray(o.bots) ? o.bots.slice(0, MAX_BOTS) : []) if (botIdOk(b) && !placed.has(b)) { placed.add(b); bots.push(b) }
    out.push({ id, name, collapsed: o.collapsed === true, bots })
  }
  return out
}

