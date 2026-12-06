// The canvas: what the bot sets, beside its conversation on a wide screen and filling a phone's screen
// (stages.ts canvas-a2ui, canvas-view). Phone pictures first: that is where it is used.
// A2UI content with a tap that reaches the conversation, and a page of the dashboard in a frame.

import { COMPOSER_NOISE, shot, type Scene } from '../scene-kit.ts'

const BOT = 'helperbot'
const drawn = `!!document.querySelector('.app') && !/Loading|Inspecting|Looking…/.test(document.body.innerText)`
const base = { motion: 'reduce', clock: 'paused', maxChanged: COMPOSER_NOISE } as const
/** The text of the A2UI surface, shadow roots included (the basic catalog's components are web components). */
const deep = `(() => { const out = []; const walk = n => { if (n.nodeType === 3) out.push(n.textContent); (n.shadowRoot ? [n.shadowRoot] : []).concat([...n.childNodes]).forEach(walk) }; walk(document.querySelector('.canvas-a2ui')); return out.join(' ') })()`
/** The A2UI surface has drawn: both numbers and the three things to tap. */
const a2uiDrawn = `${drawn} && !!document.querySelector('.canvas-pane') && ['Still to do', 'Done today', 'Pick the plumber', 'Confirm the dentist', 'Collect the parcel'].every(t => ${deep}.includes(t))`
const inFrame = `(() => { const d = document.querySelector('.canvas-pane iframe')?.contentDocument; return !!d && d.body.innerText.includes('Pick the plumber') && !!d.querySelector('.shell.embed') && [...d.querySelectorAll('.side, .topbar, .tabbar')].every(e => getComputedStyle(e).display === 'none') })()`

/** A phone's screen is the canvas: its header, the strip with the last message, and the conversation's composer, nothing of the chat above it. */
const phoneCanvas = `!!document.querySelector('.canvas-pane.layer-canvas') && !!document.querySelector('.canvas-strip') && (!document.querySelector('.chat-scroll') || getComputedStyle(document.querySelector('.chat-scroll')).display === 'none')`
/** A phone's screen is the conversation, with the chip back to the canvas above it. */
const phoneChat = `!!document.querySelector('.canvas-chip') && getComputedStyle(document.querySelector('.canvas-chip')).display !== 'none' && getComputedStyle(document.querySelector('.canvas-pane')).display === 'none' && !!document.querySelector('.chat-scroll') && getComputedStyle(document.querySelector('.chat-scroll')).display !== 'none'`
const PHONE: [number, number] = [390, 844]
/** The tap, on the phone: the same Button. */
const tapDentist = async (page: import('playwright-core').Page) => { await page.locator('.canvas-a2ui').getByText('Confirm the dentist').click() }

export const scenes: Scene[] = [
  shot('canvas-a2ui-phone', "On a phone the canvas fills the screen: a thin header with Chat and close, two numbers and three things to tap, and the conversation's last message as one line above the message box", 'canvas-a2ui', {
    ...base, path: `/bot/${BOT}`, size: PHONE, ready: `${a2uiDrawn} && ${phoneCanvas}`,
  }),
  shot('canvas-chat-chip-phone', 'Chat on a phone: the conversation, with a chip that goes back to the canvas', 'canvas-a2ui', {
    ...base, path: `/bot/${BOT}`, size: PHONE, ready: `${a2uiDrawn} && ${phoneCanvas}`,
    act: async page => { await page.locator('.canvas-chat-btn').click() },
    then: phoneChat,
  }),
  shot('canvas-tap-phone', 'After a tap on a phone: the conversation shows what was tapped as a slim line, and the chip goes back to the canvas', 'canvas-tap-phone', {
    ...base, path: `/bot/${BOT}`, size: PHONE, ready: `${a2uiDrawn} && ${phoneCanvas}`,
    act: async page => {
      await tapDentist(page)
      // The tap is in the strip once the conversation has it; then Chat.
      await page.locator('.canvas-strip', { hasText: 'Tapped: Confirm the dentist' }).waitFor()
      await page.locator('.canvas-chat-btn').click()
    },
    then: `${phoneChat} && document.querySelector('.chat-tap')?.innerText.includes('Tapped: Confirm the dentist') && !document.querySelector('.chat-scroll').innerText.includes('[canvas tap')`,
  }),
  shot('canvas-view-phone', "On a phone a page of the dashboard fills the canvas the same way: the bot's Board, in a frame without the dashboard's own chrome", 'canvas-view', {
    ...base, path: `/bot/${BOT}`, size: PHONE, ready: `${drawn} && !!document.querySelector('.canvas-pane iframe') && ${inFrame} && ${phoneCanvas}`,
  }),
  shot('canvas-a2ui-desktop', "A bot's Chat with its canvas beside it: two numbers and three things to tap (desktop)", 'canvas-a2ui', {
    ...base, path: `/bot/${BOT}`, size: [1280, 800], ready: a2uiDrawn,
  }),
  shot('canvas-view-desktop', "The canvas showing a page of the dashboard (the bot's Board), in a frame without the dashboard's own chrome (desktop)", 'canvas-view', {
    ...base, path: `/bot/${BOT}`, size: [1280, 800], ready: `${drawn} && !!document.querySelector('.canvas-pane iframe') && ${inFrame}`,
  }),
  // A tap: one of the three things, and the conversation shows what the bot was told (desktop, so
  // the pane and the conversation are both in the picture).
  shot('canvas-tap-desktop', 'After a tap on "Confirm the dentist": the bot was told, and the conversation shows it as a slim line', 'canvas-tap-desktop', {
    ...base, path: `/bot/${BOT}`, size: [1280, 800], ready: a2uiDrawn,
    // The items are inside the surface's shadow roots: playwright's text engine pierces them.
    act: tapDentist,
    then: `!!document.querySelector('.chat-tap') && document.querySelector('.chat-tap').innerText.includes('Tapped: Confirm the dentist') && !document.querySelector('.chat-scroll').innerText.includes('[canvas tap')`,
  }),
]
