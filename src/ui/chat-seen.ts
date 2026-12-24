// Unread replies: how far this person has read each bot's chat. Pure over an injected KV; the page passes
// localStorage. Two marks count, the later one wins: when THIS device last saw the chat (kept here), and how far the
// person has read it on any of their devices (`read` on the lists the server sends, notifications/read-marks.ts;
// ui/read-report.ts tells the server). A server without the second leaves each device its own count.
//
// THE KEY IS A CONTRACT: sya:chat-seen = JSON { "<bot address>": "<ISO time of the newest line seen>" }.
// A clone's own thread is marked the same way under "<agent>/<clone id>" (cloneKey); an agent name never holds a slash.

import { safeKV, type KV } from '../../packages/talk-sdk/src/browser/prefs.ts'

/** What is read of a bot's last chat line (api.ts FleetBot.lastChat). */
export interface ChatTail { direction: 'in' | 'out'; ts: string; replies: number }

export const SEEN_KEY = 'sya:chat-seen'

/** This browser's storage (none in a test or a private window: then nothing is remembered). */
export const deviceKV: KV = safeKV(() => (typeof localStorage === 'undefined' ? null : localStorage))

const ms = (iso: string | undefined): number => {
  const t = Date.parse(iso ?? '')
  return Number.isFinite(t) ? t : 0
}

export function readSeen(kv: KV): Record<string, string> {
  try {
    const v = JSON.parse(kv.get(SEEN_KEY) ?? '{}') as unknown
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {}
    return Object.fromEntries(Object.entries(v).filter(([, t]) => typeof t === 'string')) as Record<string, string>
  } catch {
    return {}
  }
}

/** This device has seen the bot's chat up to `ts` (never moves back). */
export function markSeen(kv: KV, bot: string, ts: string): void {
  const seen = readSeen(kv)
  if (ms(ts) <= ms(seen[bot])) return
  kv.set(SEEN_KEY, JSON.stringify({ ...seen, [bot]: ts }))
  // Tell this page (the tab's count reads it); the storage event only reaches other tabs.
  for (const f of [...seenListeners]) f()
}

const seenListeners = new Set<() => void>()
/** Call `f` whenever this page marks a chat seen; returns the way to stop. */
export function onSeen(f: () => void): () => void {
  seenListeners.add(f)
  return () => { seenListeners.delete(f) }
}

/** The mark of a bot listed before it had any chat: everything it says later is new. */
export const NEVER_SEEN = new Date(0).toISOString()

/**
 * The first time this device lists a bot, its chat so far counts as read: a new phone does not
 * open on a badge for every reply ever sent. A bot of this computer listed with no chat yet is
 * marked too (at NEVER_SEEN), so its first reply is new rather than seeded as read. A bot on
 * another computer is left alone: its chat is never carried here, so having none says nothing.
 * Returns the map with those added.
 */
export function seedSeen(kv: KV, bots: readonly { bot: string; lastChat?: { ts: string }; remote?: unknown; read?: { ts: string } }[]): Record<string, string> {
  const seen = withRead(readSeen(kv), bots.map(b => ({ key: b.bot, read: b.read })))
  const add = bots.filter(b => seen[b.bot] === undefined && (b.lastChat?.ts || !b.remote))
  if (!add.length) return seen
  const next = { ...seen, ...Object.fromEntries(add.map(b => [b.bot, b.lastChat?.ts || NEVER_SEEN])) }
  kv.set(SEEN_KEY, JSON.stringify(next))
  return next
}

/** The marks with what was read on another device in them, wherever that is later. */
function withRead(seen: Record<string, string>, rows: readonly { key: string; read?: { ts: string } }[]): Record<string, string> {
  const later = rows.filter(r => r.read && ms(r.read.ts) > ms(seen[r.key]))
  return later.length ? { ...seen, ...Object.fromEntries(later.map(r => [r.key, r.read!.ts])) } : seen
}

/** The marks, with the clones' too. */
export const withClones = (seen: Record<string, string>, clones: readonly CloneTail[]): Record<string, string> =>
  withRead(seen, clones.map(c => ({ key: cloneKey(c.agent, c.id), read: c.read })))

/** Replies waiting: the bot spoke last, after what this device saw. */
export function unreadCount(last: ChatTail | undefined, seenTs: string | undefined): number {
  if (!last || last.direction !== 'out') return 0
  return ms(last.ts) > ms(seenTs) ? Math.max(1, last.replies) : 0
}

/** Each bot's unread replies on this device (only those with some), the one rule behind every count. */
export function unreadByBot(bots: readonly { bot: string; lastChat?: ChatTail }[], seen: Readonly<Record<string, string>>): Record<string, number> {
  const out: Record<string, number> = {}
  for (const b of bots) {
    const n = unreadCount(b.lastChat, seen[b.bot])
    if (n > 0) out[b.bot] = n
  }
  return out
}

/** All unread replies across bots. */
export const totalUnread = (by: Readonly<Record<string, number>>): number => Object.values(by).reduce((a, n) => a + n, 0)

/** The mark's name for a clone's thread (a clone is a conversation of its own, under its agent). */
export const cloneKey = (agent: string, id: string): string => `${agent}/${id}`

/** A running clone, as the counts read it. */
export interface CloneTail { id: string; agent: string; lastChat?: ChatTail; read?: { ts: string } }

/**
 * Each clone's unread replies on this device, by cloneKey (only those with some). A clone never listed before has no mark, so what it
 * says is new (it is started for a task and speaks first), unlike an agent listed for the first time (seedSeen).
 */
export function unreadByClone(clones: readonly CloneTail[], seen: Readonly<Record<string, string>>): Record<string, number> {
  const out: Record<string, number> = {}
  const marks = withClones(seen, clones)
  for (const c of clones) {
    const n = unreadCount(c.lastChat, marks[cloneKey(c.agent, c.id)])
    if (n > 0) out[cloneKey(c.agent, c.id)] = n
  }
  return out
}

/** An agent's row count: its own unread replies plus those of its clones (one number, so the row says "something is waiting here"). */
export function agentUnread(last: ChatTail | undefined, seenTs: string | undefined, agent: string, byClone: Readonly<Record<string, number>>): number {
  let n = unreadCount(last, seenTs)
  for (const [k, v] of Object.entries(byClone)) if (k.startsWith(`${agent}/`)) n += v
  return n
}
