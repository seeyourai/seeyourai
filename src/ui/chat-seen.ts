// Unread replies, per device: when this device last saw each bot's chat. Pure over an injected
// KV; the page passes localStorage. Nothing is sent to the host, so each phone and browser keeps
// its own count, like a chat app signed in on two devices before they sync.
//
// THE KEY IS A CONTRACT: sya:chat-seen = JSON { "<bot address>": "<ISO time of the newest line seen>" }.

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
export function seedSeen(kv: KV, bots: readonly { bot: string; lastChat?: { ts: string }; remote?: unknown }[]): Record<string, string> {
  const seen = readSeen(kv)
  const add = bots.filter(b => seen[b.bot] === undefined && (b.lastChat?.ts || !b.remote))
  if (!add.length) return seen
  const next = { ...seen, ...Object.fromEntries(add.map(b => [b.bot, b.lastChat?.ts || NEVER_SEEN])) }
  kv.set(SEEN_KEY, JSON.stringify(next))
  return next
}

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
