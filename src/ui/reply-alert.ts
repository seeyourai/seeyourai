// When a reply lands and nobody is looking: the rules for the tab's title, the icon's count and the
// optional sound. Pure and DOM-free (the page passes what it read, and a clock), so the tests compile it.
// What counts as unread is chat-seen.ts (the same per-device count Home and the menu use); the
// page side that draws and plays is useReplyAlert.ts.
//
// THE KEY IS A CONTRACT: sya:reply-sound = '1' (play a short sound) | anything else (off, the default).

import { badgeText } from '../lib/core/nav.ts'

interface KVLike { get(key: string): string | null; set(key: string, value: string): void }

export const SOUND_KEY = 'sya:reply-sound'
export const readSoundSetting = (kv: KVLike): boolean => kv.get(SOUND_KEY) === '1'
export const writeSoundSetting = (kv: KVLike, on: boolean): void => kv.set(SOUND_KEY, on ? '1' : '0')

/** At most one sound in this many milliseconds, however many replies land. */
export const SOUND_GAP_MS = 5000

const PREFIX = /^\(\d+\+?\)\s+/

/** The title without any count in front (what it is when nothing is unread). */
export const baseTitle = (title: string): string => title.replace(PREFIX, '')

/** The tab's title: "(3) See Your AI" while 3 replies wait, the plain title at none. */
export function tabTitle(base: string, count: number): string {
  const plain = baseTitle(base)
  return count > 0 ? `(${badgeText(count)}) ${plain}` : plain
}

/** The count written on the tab's icon: "" at none, "9+" past 9 (it is a few pixels wide). */
export const iconText = (count: number): string => (count <= 0 ? '' : count > 9 ? '9+' : String(count))

/** What the Badging API is given: a count, or null to clear it. */
export const appBadge = (count: number): number | null => (count > 0 ? Math.min(count, 99) : null)

/** The bots whose unread count went up since the last look (the first look is only a baseline). */
export function risen(prev: Readonly<Record<string, number>> | null, now: Readonly<Record<string, number>>): string[] {
  if (!prev) return []
  return Object.keys(now).filter(b => now[b]! > (prev[b] ?? 0))
}

export interface SoundInput {
  enabled: boolean
  /** The bots a new reply just landed from. */
  landed: readonly string[]
  /** The page is in a background tab or minimised. */
  hidden: boolean
  /** The bot whose chat is on screen (null: none). */
  viewing: string | null
  /** A call (Live) is running: the bot is speaking there. */
  inCall: boolean
  /** When the last sound played (ms), null if none yet. */
  lastAt: number | null
  now: number
}

/**
 * Should a sound play now? Only when the person turned it on, a reply landed, no call is running,
 * and they are not looking at that very chat; and not twice within SOUND_GAP_MS.
 */
export function soundDue(i: SoundInput): boolean {
  if (!i.enabled || i.inCall) return false
  const elsewhere = i.landed.filter(b => i.hidden || b !== i.viewing)
  if (!elsewhere.length) return false
  return i.lastAt === null || i.now - i.lastAt >= SOUND_GAP_MS
}
