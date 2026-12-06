// A bot's colour, worked out from its name alone: the same name gives the same colour on every
// device and every reload, with nothing stored. The default avatar, Eye-bot, wears it (its
// orange-to-pink accents turned round the colour wheel to the bot's hue, at the same lightness),
// and the talk card is tinted with it, so bots can be told apart at a glance.
//
// The hue is a well-mixed hash of the name spread over the whole wheel, so names that differ by
// a letter land far apart. Pure: no DOM, no state.

import { hexToRgb, toOklch, turnHueHex } from '../../../packages/buddy-sdk/src/color.ts'

/** Eye-bot's two accents (EYEBOT_ACCENTS in examples/buddies/eyebot/make.ts; a test keeps them the same). */
export const EYEBOT_ACCENTS = ['#f97316', '#ec4899'] as const

/** Eye-bot's own hue (OKLCH degrees): a bot of this hue looks just like the model. */
export const EYEBOT_HUE = toOklch(hexToRgb(EYEBOT_ACCENTS[0])).h

/** FNV-1a, then murmur3's finalizer, so every bit of the name moves every bit of the hash. */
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

/** The name a colour is worked out from: the bot's own, without `@host` (it is one bot from any host). */
export const avatarName = (bot: string): string => bot.split('@')[0] ?? bot

/** The bot's hue, 0 to 360 degrees (OKLCH). */
export function avatarHue(bot: string): number {
  return (hash32(avatarName(bot)) / 2 ** 32) * 360
}

export interface AvatarColors {
  /** The bot's hue (OKLCH degrees). */
  hue: number
  /** How far Eye-bot's colours turn to become the bot's (createVrmBuddy's `hueShift`). */
  hueShift: number
  /** Eye-bot's two accents in the bot's colour, '#rrggbb': for the page around it (the card, the button). */
  from: string
  to: string
}

export function avatarColors(bot: string): AvatarColors {
  const hue = avatarHue(bot)
  const hueShift = hue - EYEBOT_HUE
  return { hue, hueShift, from: turnHueHex(EYEBOT_ACCENTS[0], hueShift), to: turnHueHex(EYEBOT_ACCENTS[1], hueShift) }
}
