// A bot's picture: the one way a bot is drawn on every page. Four kinds, set per bot:
//
//   avatar            its still Eye-bot (the Talk page's 3D avatar, as a picture), in the bot's colour
//   image             a still JPG, PNG or WebP the owner uploaded (lib/bot/picture-image.ts)
//   emoji:<e>:<c>     one emoji on a background colour
//   text:<ab>:<c>     one or two characters on a background colour
//
// <c> is one of PICTURE_COLORS, never a free colour: every one passes contrast with the dark text on it
// and against the dark page. A bot with nothing set wears its first two letters on a colour worked out
// from its name (pictureColorOf). The value is kept in the bot's declaration as BOT_PICTURE, written by
// the picker (commands/avatar-routes.ts); it is parsed and checked here, in one place, for the server
// and the page. Pure: no DOM, no files. The image file itself is not this module's.

/** The palette. `bg` is the tile; text on it is always PICTURE_INK (a test keeps every pair at 4.5:1 or better). */
export const PICTURE_COLORS = [
  { id: 'amber', name: 'Amber', bg: '#fbbf24' },
  { id: 'orange', name: 'Orange', bg: '#fb923c' },
  { id: 'rose', name: 'Rose', bg: '#fb7185' },
  { id: 'pink', name: 'Pink', bg: '#f472b6' },
  { id: 'violet', name: 'Violet', bg: '#a78bfa' },
  { id: 'blue', name: 'Blue', bg: '#60a5fa' },
  { id: 'sky', name: 'Sky', bg: '#38bdf8' },
  { id: 'teal', name: 'Teal', bg: '#2dd4bf' },
  { id: 'green', name: 'Green', bg: '#4ade80' },
  { id: 'slate', name: 'Slate', bg: '#94a3b8' },
] as const

export type PictureColorId = (typeof PICTURE_COLORS)[number]['id']
export const PICTURE_INK = '#111111'

/** The biggest still image an agent picture may be. The page shrinks one before sending; the server enforces this either way. */
export const MAX_PICTURE_IMAGE_BYTES = 4 * 1024 * 1024

export type PictureSetting =
  | { kind: 'avatar' }
  | { kind: 'image' }
  | { kind: 'emoji'; emoji: string; color: PictureColorId }
  | { kind: 'text'; text: string; color: PictureColorId }

export const isPictureColor = (c: unknown): c is PictureColorId => PICTURE_COLORS.some(p => p.id === c)
export const pictureBg = (c: PictureColorId): string => PICTURE_COLORS.find(p => p.id === c)!.bg

const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
const graphemes = (s: string): string[] => [...segmenter.segment(s)].map(g => g.segment)

/** Exactly one emoji: one grapheme that is a pictograph (with its modifiers, joiners and variation selector) or a flag. */
export function isOneEmoji(s: string): boolean {
  if (graphemes(s).length !== 1) return false
  return /^\p{Extended_Pictographic}/u.test(s) || /^\p{Regional_Indicator}{2}$/u.test(s)
}

/** The text of a picture, tidied: upper case, 1 or 2 visible characters (letters and digits), or null. */
export function cleanPictureText(s: string): string | null {
  const t = s.trim().toLocaleUpperCase()
  const gs = graphemes(t)
  if (gs.length < 1 || gs.length > 2) return null
  return gs.every(g => /^[\p{L}\p{N}]\p{M}*$/u.test(g)) ? t : null
}

/** The first two letters of a name (`name@host` is its name): what a bot wears when nothing is set. */
export function initialsOf(bot: string): string {
  const name = bot.split('@')[0] || bot
  const gs = graphemes(name).filter(g => /^[\p{L}\p{N}]/u.test(g))
  return (gs.slice(0, 2).join('') || '?').toLocaleUpperCase()
}

/**
 * The letters a bot wears from the name people see for it (its display name): the first letters of its first two
 * words ("Garden helper" is GH), or the first two letters of a single word ("Sprout" is SP). With no display
 * name, or none that has a letter, the ID's (initialsOf).
 */
export function initialsOfName(bot: string, displayName?: string | null): string {
  const words = (displayName ?? '').split(/\s+/).map(w => graphemes(w).find(g => /^[\p{L}\p{N}]/u.test(g)) ?? '').filter(Boolean)
  if (words.length >= 2) return (words[0]! + words[1]!).toLocaleUpperCase()
  if (words.length === 1) return initialsOf(displayName!.trim())
  return initialsOf(bot)
}

/** FNV-1a with murmur3's finalizer: every bit of the name moves every bit of the result. */
function hash32(s: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  h ^= h >>> 16
  h = Math.imul(h, 0x85ebca6b)
  h ^= h >>> 13
  h = Math.imul(h, 0xc2b2ae35)
  h ^= h >>> 16
  return h >>> 0
}

/** The colour a bot wears when it has not chosen: from its name alone, so the same on every device. */
export function pictureColorOf(bot: string): PictureColorId {
  const name = bot.split('@')[0] || bot
  return PICTURE_COLORS[hash32(name) % PICTURE_COLORS.length]!.id
}

export type PictureResult = { ok: true; picture: PictureSetting } | { ok: false; error: string }

/** Check a picture someone sent (the picker's body, `{ kind, emoji?, text?, color? }`). */
export function checkPicture(input: unknown): PictureResult {
  if (!input || typeof input !== 'object') return { ok: false, error: 'a picture is { kind: "avatar" | "image" | "emoji" | "text", ... }' }
  const o = input as Record<string, unknown>
  if (o.kind === 'avatar') return { ok: true, picture: { kind: 'avatar' } }
  if (o.kind === 'image') return { ok: true, picture: { kind: 'image' } }
  if (o.kind !== 'emoji' && o.kind !== 'text') return { ok: false, error: 'kind must be "avatar", "image", "emoji" or "text"' }
  if (!isPictureColor(o.color)) return { ok: false, error: `color must be one of ${PICTURE_COLORS.map(c => c.id).join(', ')}` }
  if (o.kind === 'emoji') {
    if (typeof o.emoji !== 'string' || !isOneEmoji(o.emoji)) return { ok: false, error: 'emoji must be exactly one emoji' }
    return { ok: true, picture: { kind: 'emoji', emoji: o.emoji, color: o.color } }
  }
  const text = typeof o.text === 'string' ? cleanPictureText(o.text) : null
  if (!text) return { ok: false, error: 'text must be one or two letters or digits' }
  return { ok: true, picture: { kind: 'text', text, color: o.color } }
}

/** The BOT_PICTURE value: `avatar`, `image`, `emoji:🦊:amber`, `text:GB:teal`. */
export function formatPicture(p: PictureSetting): string {
  if (p.kind === 'avatar') return 'avatar'
  if (p.kind === 'image') return 'image'
  if (p.kind === 'emoji') return `emoji:${p.emoji}:${p.color}`
  return `text:${p.text}:${p.color}`
}

/** A BOT_PICTURE value back to a picture; null for nothing, and for anything that does not check out (a hand-edited .env). */
export function parsePicture(raw: string | null | undefined): PictureSetting | null {
  const v = (raw ?? '').trim()
  if (!v) return null
  if (v === 'avatar') return { kind: 'avatar' }
  if (v === 'image') return { kind: 'image' }
  const [kind, value, color, ...rest] = v.split(':')
  // `image` and `avatar` are the whole value. `image:extra` is a hand-edited line, not a picture.
  if (rest.length || kind === 'image' || kind === 'avatar') return null
  const r = checkPicture(kind === 'emoji' ? { kind, emoji: value, color } : { kind, text: value, color })
  return r.ok ? r.picture : null
}
