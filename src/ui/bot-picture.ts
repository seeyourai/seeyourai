// What a bot's picture shows, worked out from its settings: one pure function, so every page
// draws a bot the same way (components/BotPicture.tsx draws it). No DOM.
//
//   a chosen avatar        the still of its own model, when it has one (lib/bot/avatar.ts ownStill), with
//                          the still Eye-bot of its colour (assets/eyebot-stills.webp) under it until that
//                          loads, and for good if it cannot; without one, that Eye-bot
//   a chosen emoji / text  on its chosen colour
//   nothing chosen         BOT_EMOJI from before pictures existed, if it has one, on a colour from its name;
//                          else its first two letters on a colour from its name

import { avatarHue, EYEBOT_HUE } from './avatar/avatar-color.ts'
import { initialsOf, parsePicture, pictureBg, pictureColorOf, type PictureColorId } from '../lib/bot/picture.ts'

/** The stills are Eye-bot turned round the colour wheel in this many steps (tools/media/bot-stills.ts makes them). */
export const STILL_FRAMES = 24
/** One still's width and height, in pixels (the sheet is STILL_FRAMES of them side by side). */
export const STILL_PX = 128
/** Where the daemon serves the sheet (commands/avatar-routes.ts). */
export const STILLS_URL = '/api/avatar/eyebot-stills.webp'

/** Hue (OKLCH degrees) of still `i`: the sheet's script and the page agree on it here. */
export const stillHue = (i: number): number => (i * 360) / STILL_FRAMES
/** How far Eye-bot's colours are turned for still `i`. */
export const stillHueShift = (i: number): number => stillHue(i) - EYEBOT_HUE

/** The still nearest the bot's colour: the one the Talk page's 3D Eye-bot of this bot looks most like. */
export function stillFor(bot: string): number {
  const step = 360 / STILL_FRAMES
  return Math.round(avatarHue(bot) / step) % STILL_FRAMES
}

/** Where the still of a bot's own avatar is (commands/avatar-routes.ts): `version` makes a new still a new address. A bot on another computer (`name@host`) is read through this one. */
export const ownStillUrl = (bot: string, version: string): string =>
  `/api/bot/${encodeURIComponent(bot)}/avatar-still?v=${encodeURIComponent(version)}`

export type PictureLook =
  | { kind: 'avatar'; frame: number; chosen: true; own?: string }
  | { kind: 'emoji'; emoji: string; color: PictureColorId; bg: string; chosen: boolean }
  | { kind: 'text'; text: string; color: PictureColorId; bg: string; chosen: boolean }

/**
 * `picture`: the bot's BOT_PICTURE. `emoji`: its BOT_EMOJI, which pictures replace and which still counts until one is chosen.
 * `still`: the version of the still of its own avatar, when it has one (the fleet's `avatarStill`).
 */
export function decidePicture(o: { bot: string; picture?: string | null; emoji?: string | null; still?: string | null }): PictureLook {
  const p = parsePicture(o.picture)
  if (p?.kind === 'avatar') return { kind: 'avatar', frame: stillFor(o.bot), chosen: true, ...(o.still ? { own: ownStillUrl(o.bot, o.still) } : {}) }
  if (p?.kind === 'emoji') return { kind: 'emoji', emoji: p.emoji, color: p.color, bg: pictureBg(p.color), chosen: true }
  if (p?.kind === 'text') return { kind: 'text', text: p.text, color: p.color, bg: pictureBg(p.color), chosen: true }
  const color = pictureColorOf(o.bot)
  const legacy = o.emoji?.trim()
  if (legacy) return { kind: 'emoji', emoji: legacy, color, bg: pictureBg(color), chosen: false }
  return { kind: 'text', text: initialsOf(o.bot), color, bg: pictureBg(color), chosen: false }
}

/** The "Give <bot> a face" nudge on a bot's page: once its list is read, while nothing is chosen and it has not been put away. */
export const showPictureNudge = (o: { listed: boolean; chosen: boolean; dismissed: boolean }): boolean => o.listed && !o.chosen && !o.dismissed

/** Where a bot's put-away nudge is remembered (this browser). */
export const nudgeKey = (bot: string): string => `sya:picture-nudge-off:${bot}`

/** A few emoji to tap, for a keyboard that makes one hard to type. */
export const SUGGESTED_EMOJI = ['🤖', '🦊', '🐙', '🦉', '🌱', '🔧', '📚', '🏠', '🎧', '🚀', '🧠', '🐝'] as const
