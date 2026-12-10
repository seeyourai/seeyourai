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

// Each bot's BOT_PICTURE (and the BOT_EMOJI it replaces, and the version of the still of its own
// avatar when it has one), as the fleet reports them, registered like
// the hues; BotPicture reads them here so a row needs no setting passed down. A change tells
// whoever draws a picture (a picker that saved), through the subscription.
export interface KnownPicture { picture: string; emoji: string; still: string; loop: string }
const botPictures = new Map<string, KnownPicture>()
const pictureListeners = new Set<() => void>()
let pictureVersion = 0

export const botPictureOf = (name: string): KnownPicture | null => botPictures.get(name) ?? null
export const subscribePictures = (fn: () => void): (() => void) => {
  pictureListeners.add(fn)
  return () => { pictureListeners.delete(fn) }
}
export const picturesVersion = (): number => pictureVersion

/** What the fleet reports for each bot; a bot that reports neither loses an old one. */
export function registerPictures(bots: Iterable<{ bot: string; picture?: string | null; emoji?: string | null; avatarStill?: string | null; avatarLoop?: string | null }>): void {
  let changed = false
  for (const b of bots) {
    const next = { picture: b.picture ?? '', emoji: b.emoji ?? '', still: b.avatarStill ?? '', loop: b.avatarLoop ?? '' }
    const old = botPictures.get(b.bot)
    if (old && old.picture === next.picture && old.emoji === next.emoji && old.still === next.still && old.loop === next.loop) continue
    if (next.picture || next.emoji || next.still) botPictures.set(b.bot, next)
    else if (!botPictures.delete(b.bot)) continue
    changed = true
  }
  if (!changed) return
  pictureVersion++
  for (const fn of pictureListeners) fn()
}

// Display names (botLabel and the rest) are bot-names.ts, re-exported here: it imports nothing, so tests read it.
export { botDisplayName, botId, botLabel, botUsername, namesVersion, registerNames, registeredBotNames, subscribeNames } from './bot-names.ts'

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
