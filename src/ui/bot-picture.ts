// What a bot's picture shows, worked out from its settings: one pure function, so every page
// draws a bot the same way (components/BotPicture.tsx draws it). No DOM.
//
//   a chosen avatar        the still of its own model, when it has one (pictures/avatar.ts ownStill), with
//                          the still Eye-bot of its colour (assets/eyebot-stills.webp) under it until that
//                          loads, and for good if it cannot; without one, that Eye-bot
//   a chosen image         the uploaded still (the same avatar-still address), or letters until it is known
//   a chosen emoji / text  on its chosen colour
//   nothing chosen         BOT_EMOJI from before pictures existed, if it has one, on a colour from its name;
//                          else its first two letters on a colour from its name

import { avatarHue, EYEBOT_HUE } from './avatar/avatar-color.ts'
import { initialsOfName, parsePicture, pictureBg, pictureColorOf, type PictureColorId } from '../pictures/view.ts'

/** The stills are Eye-bot turned round the colour wheel in this many steps (tools/media/bot-stills.ts makes them). */
export const STILL_FRAMES = 24
/** One still's width and height, in pixels (the sheet is STILL_FRAMES of them side by side). */
export const STILL_PX = 128
/** Where the daemon serves the sheet (pictures/routes.ts). */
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

/** Where the still of a bot's own avatar is (pictures/routes.ts): `version` makes a new still a new address. A bot on another computer (`name@host`) is read through this one. */
export const ownStillUrl = (bot: string, version: string): string =>
  `/api/bot/${encodeURIComponent(bot)}/avatar-still?v=${encodeURIComponent(version)}`

export type PictureLook =
  | { kind: 'avatar'; frame: number; chosen: true; own?: string }
  | { kind: 'image'; chosen: true; src?: string }
  | { kind: 'emoji'; emoji: string; color: PictureColorId; bg: string; chosen: boolean }
  | { kind: 'text'; text: string; color: PictureColorId; bg: string; chosen: boolean }

/**
 * `picture`: the bot's BOT_PICTURE. `emoji`: its BOT_EMOJI, which pictures replace and which still counts until one is chosen.
 * `still`: the version of the still of its own avatar, or of an uploaded image (the fleet's `avatarStill`).
 * `displayName`: the name people see for it; its letters come from that, not from its ID (the colour stays the ID's, so a rename does not change it).
 */
export function decidePicture(o: { bot: string; picture?: string | null; emoji?: string | null; still?: string | null; displayName?: string | null }): PictureLook {
  const p = parsePicture(o.picture)
  if (p?.kind === 'avatar') return { kind: 'avatar', frame: stillFor(o.bot), chosen: true, ...(o.still ? { own: ownStillUrl(o.bot, o.still) } : {}) }
  if (p?.kind === 'image') return { kind: 'image', chosen: true, ...(o.still ? { src: ownStillUrl(o.bot, o.still) } : {}) }
  if (p?.kind === 'emoji') return { kind: 'emoji', emoji: p.emoji, color: p.color, bg: pictureBg(p.color), chosen: true }
  if (p?.kind === 'text') return { kind: 'text', text: p.text, color: p.color, bg: pictureBg(p.color), chosen: true }
  const color = pictureColorOf(o.bot)
  const legacy = o.emoji?.trim()
  if (legacy) return { kind: 'emoji', emoji: legacy, color, bg: pictureBg(color), chosen: false }
  return { kind: 'text', text: initialsOfName(o.bot, o.displayName), color, bg: pictureBg(color), chosen: false }
}

/** The "Give <bot> a face" nudge on a bot's page: once its list is read, while nothing is chosen and it has not been put away. */
export const showPictureNudge = (o: { listed: boolean; chosen: boolean; dismissed: boolean }): boolean => o.listed && !o.chosen && !o.dismissed

/** Where a bot's put-away nudge is remembered (this browser). */
export const nudgeKey = (bot: string): string => `sya:picture-nudge-off:${bot}`

/** A few emoji to tap, for a keyboard that makes one hard to type. */
export const SUGGESTED_EMOJI = ['🤖', '🦊', '🐙', '🦉', '🌱', '🔧', '📚', '🏠', '🎧', '🚀', '🧠', '🐝'] as const

/** What each way of being drawn is, in a line: shown under the Avatar / Emoji / Letters choice. */
export const WAY_HINTS = {
  avatar: 'A character, your own model, or a still picture (JPG, PNG or WebP).',
  emoji: 'One emoji on a colour you pick.',
  text: 'One or two letters on a colour you pick.',
} as const

/** A tile in the Avatar grid: a ready-made avatar, the bot's own model, or the way to add one. */
export interface AvatarTile { id: 'eyebot' | 'own' | 'add'; label: string; note: string; selected: boolean }

/**
 * The tiles under Avatar, in order. The ready-made avatars are the ones the app ships (only Eye-bot, in the
 * colour worked out from the bot's name); then the bot's own model when it has one, marked "Your own"; then
 * "Add your own (.vrm)". The Talk page draws the own model when there is one and Eye-bot when not, so the
 * selected tile is the one the Talk page shows too.
 */
export function avatarTiles(o: { bot: string; own: boolean; avatarChosen: boolean }): AvatarTile[] {
  return [
    { id: 'eyebot', label: 'Eye-bot', note: `In ${o.bot}'s colour`, selected: o.avatarChosen && !o.own },
    ...(o.own ? [{ id: 'own' as const, label: 'Your own', note: 'Your model (.vrm)', selected: o.avatarChosen }] : []),
    { id: 'add', label: 'Add your own (.vrm)', note: o.own ? 'Replace your model' : 'Upload a model', selected: false },
  ]
}

/** The question asked before a bot's own model is taken off (it is kept aside, never deleted). */
export const removeOwnPrompt = (bot: string): string =>
  `Remove ${bot}'s own model? ${bot} wears Eye-bot again, here and on the Talk page. The file is kept in its folder as avatar.vrm.bak.`

// "Let it choose": the picker asks the agent to pick its own picture, in one ordinary chat message.

/** The words sent. Plain: the agent looks, sets it with its own command, and says why. */
export const letItChooseMessage = (): string =>
  'Please pick a picture that fits you. Look at what you can choose with `seeyourai picture options`, set it with `seeyourai picture set` (--emoji E --color C, or --letters AB --color C, or --avatar ID, or --file PATH for an image), then tell me in one line why you chose it.'

export type ChooseState =
  | { kind: 'ready' }
  /** Not sent: it is not running. An agent that is asleep can be asked: the message wakes it. */
  | { kind: 'unavailable'; why: string }
  | { kind: 'asked'; text: string }
  | { kind: 'chose'; text: string }

/** How long one ask holds the button: an agent that keeps the picture it has changes nothing we could see. */
export const ASK_HOLD_MS = 2 * 60_000

/**
 * What the button area shows. `askedFrom` is the picture setting when it was asked (null: not asked); a different
 * one now means the agent chose.
 */
export function chooseState(o: { bot: string; running: boolean; askedFrom: string | null; current: string }): ChooseState {
  if (o.askedFrom !== null) {
    return o.current !== o.askedFrom ? { kind: 'chose', text: `${o.bot} chose its picture.` } : { kind: 'asked', text: `Asked ${o.bot} to choose. Its answer comes in the chat.` }
  }
  if (!o.running) return { kind: 'unavailable', why: `${o.bot} is stopped. Start it first, then ask.` }
  return { kind: 'ready' }
}
