// Who a bot is on the page: its colour, its emoji and the machine it is on. The colours are
// spread over the bots this page has seen, so api.fleet and api.peers register every bot they
// return; a component only reads.

import type { Peer } from './api.ts'

// Per-bot identity: color. The current set of bots is spread evenly around the hue
// wheel (360/n apart), ordered by name hash, so hues never collide. Registered as
// fleet/peer responses arrive; a name seen earlier falls back to its hash hue.

function hashInt(name: string): number {
  let h = 2166136261
  for (let i = 0; i < name.length; i++) {
    h ^= name.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

const botHues = new Map<string, number>()
const knownBots = new Set<string>()

export function registerBots(names: Iterable<string>): void {
  let grew = false
  for (const n of names) if (n && !knownBots.has(n)) { knownBots.add(n); grew = true }
  if (!grew) return
  const bots = [...knownBots].sort((a, b) => hashInt(a) - hashInt(b))
  bots.forEach((b, i) => botHues.set(b, Math.round((200 + (i * 360) / bots.length) % 360)))
}

export const botColor = (name: string): string =>
  `hsl(${botHues.get(name) ?? hashInt(name) % 360} 62% 58%)`

// Optional per-bot glyph from BOT_EMOJI, shown instead of the colour dot. Registered like hues.
const botEmojis = new Map<string, string>()
export const botEmoji = (name: string): string | null => botEmojis.get(name) ?? null

/** Each bot's BOT_EMOJI as the fleet reports it; a bot with none loses an old one. */
export function registerEmojis(bots: Iterable<{ bot: string; emoji?: string | null }>): void {
  for (const b of bots) {
    if (b.emoji) botEmojis.set(b.bot, b.emoji)
    else botEmojis.delete(b.bot)
  }
}

// Qualified mail identity <bot>@<host>; the host is resolved at render time. Bare bot if unknown.
export const qualify = (bot: string, host: string | null | undefined): string =>
  host ? `${bot}@${host}` : bot

// Bot→host resolver from the peer list. On a duplicate name the first host wins.
export function hostMap(peers: Peer[]): { hostOf: (bot: string) => string | null; selfHost: string | null } {
  const m = new Map<string, string>()
  let selfHost: string | null = null
  for (const p of peers) {
    if (p.self) selfHost = p.name
    for (const b of p.bots) if (!m.has(b.name)) m.set(b.name, p.name)
  }
  return { hostOf: (b: string) => m.get(b) ?? null, selfHost }
}
