// The Talk page on a wide screen: the conversation fills the page and the canvas beside it is as wide as the
// Chat tab's (talk-wide-*), and the same page on a phone, which keeps its narrow column.
// Pictures of the example machine's Talk page, with and without a canvas.

import { COMPOSER_NOISE, shot, type Scene } from '../scene-kit.ts'

const BOT = 'helperbot'
const base = { motion: 'reduce', clock: 'paused', maxChanged: COMPOSER_NOISE, path: `/talk?bot=${BOT}` } as const
const chatDrawn = `document.body.innerText.includes('pick up the parcel') && !!document.querySelector('.chat-composer')`
const a2uiDrawn = `${chatDrawn} && !!document.querySelector('.canvas-pane') && ['Still to do', 'Pick the plumber', 'Confirm the dentist'].every(t => (document.querySelector('.canvas-a2ui')?.innerText ?? '').includes(t))`
const WIDE: [number, number] = [1728, 1000]

export const scenes: Scene[] = [
  shot('talk-wide-canvas-desktop', "Talk on a wide screen with the agent's canvas open: the conversation fills the middle, the canvas beside it is wide enough to read, and the composer spans the conversation (desktop)", 'canvas-a2ui', {
    ...base, size: WIDE, ready: a2uiDrawn,
  }),
  shot('talk-wide-desktop', 'Talk on a wide screen with no canvas: the header, conversation and composer use the page width, not a narrow strip (desktop)', 'bots', {
    ...base, size: WIDE, ready: chatDrawn,
  }),
  shot('talk-wide-canvas-phone', 'Talk on a phone with a canvas: unchanged, the canvas is a sheet over the conversation (phone)', 'canvas-a2ui', {
    ...base, size: [390, 844], ready: `${chatDrawn} && !!document.querySelector('.canvas-pane')`,
  }),
]
