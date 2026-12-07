// The canvas: what the bot sets, beside its conversation on a wide screen and filling a phone's screen
// (stages.ts canvas-a2ui, canvas-view). Phone pictures first: that is where it is used.
// A2UI content with a tap that reaches the conversation, and a page of the dashboard in a frame.

import { COMPOSER_NOISE, MIC_STANDIN, shot, tapCall, until, type Scene } from '../scene-kit.ts'

const BOT = 'helperbot'
const drawn = `!!document.querySelector('.app') && !/Loading|Inspecting|Looking…/.test(document.body.innerText)`
const base = { motion: 'reduce', clock: 'paused', maxChanged: COMPOSER_NOISE } as const
/** The text of the A2UI surface. */
const deep = `(document.querySelector('.canvas-a2ui')?.innerText ?? '')`
/** The A2UI surface has drawn: both numbers and the three things to tap. */
const a2uiDrawn = `${drawn} && !!document.querySelector('.canvas-pane') && ['Still to do', 'Done today', 'Pick the plumber', 'Confirm the dentist', 'Collect the parcel'].every(t => ${deep}.includes(t))`
const inFrame = `(() => { const d = document.querySelector('.canvas-pane iframe')?.contentDocument; return !!d && d.body.innerText.includes('Pick the plumber') && !!d.querySelector('.shell.embed') && [...d.querySelectorAll('.topbar, .tabbar')].every(e => getComputedStyle(e).display === 'none') && !d.querySelector('[data-slot="sidebar"]') })()`
const workDrawn = `${drawn} && ['In progress', 'Order new soil sensor batteries', 'Summarise the energy tariffs', 'Waiting on you: Pick the plumber'].every(t => ${deep}.includes(t))`
const throughputDrawn = `${drawn} && ['Finished', 'Queued', 'Thu', 'At this pace the queue takes'].every(t => ${deep}.includes(t))`

/** A phone: the canvas is a sheet over the conversation, and the composer is still there beneath it. */
// The sheet's top edge is on the screen: a sheet as tall as its content once grew off the top, its Close with it.
const phoneSheet = `!!document.querySelector('[data-slot="sheet-content"].canvas-pane') && document.querySelector('[data-slot="sheet-content"].canvas-pane').getBoundingClientRect().top > 100 && !!document.querySelector('.chat-scroll')`
/** A phone with the sheet put away: the chip, and the conversation in full. */
const phoneChat = `!!document.querySelector('.canvas-chip') && !document.querySelector('[data-slot="sheet-content"]') && !!document.querySelector('.chat-scroll')`
/** The header says the canvas is old. */
const stale = `(document.querySelector('.canvas-fresh')?.innerText ?? '').includes('may be out of date')`
const PHONE: [number, number] = [390, 844]
/** The tap: the same Button. */
const tapDentist = async (page: import('playwright-core').Page) => { await page.locator('.canvas-a2ui').getByText('Confirm the dentist').click() }
/** Put the sheet away. */
const putAway = async (page: import('playwright-core').Page) => { await page.getByRole('button', { name: 'Put the canvas away' }).click() }

/** A Live call on the Talk page, its call screen up (the buddy moves with the live microphone, as in talk-mute.ts). */
const CALL_NOISE = 25_000
const callUp = async (page: import('playwright-core').Page) => {
  await tapCall(page)
  await until(page, `!!document.querySelector('.call-screen') && !!document.querySelector('.canvas-pane, .canvas-chip')`, true, 'the call screen with the canvas')
}
const at = (sel: string) => `(() => { const r = document.querySelector('${sel}')?.getBoundingClientRect(); if (!r) return null; return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) })()`
/** The End call button is the thing at its own centre: nothing covers it. */
const endClear = `(${at('.call-end')})?.closest('.call-end') !== null && (${at('.call-end')}) !== null`
/** The canvas panel is on the call screen and is what is at its centre; End call is not covered. */
const panelOnTop = `!!document.querySelector('.call-screen .canvas-pane') && !!(${at('.call-screen .canvas-pane')})?.closest('.canvas-pane') && ${endClear}`
/** Hidden: the chip is on the call screen, is what is at its centre, and sits above the call's row of buttons. */
const chipOnTop = `(() => { const c = document.querySelector('.call-screen .canvas-chip')?.getBoundingClientRect(); const row = document.querySelector('.call-row')?.getBoundingClientRect(); return !!c && !!row && c.bottom <= row.top && !!(${at('.call-screen .canvas-chip')})?.closest('.canvas-chip') })() && !document.querySelector('.call-screen .canvas-pane') && ${endClear}`
const callShot = (name: string, about: string, size: [number, number], hide: boolean, ok: string) => shot(name, about, 'canvas-call-phone', {
  ...base, path: `/talk?bot=${BOT}`, size, init: MIC_STANDIN, ready: `!!document.querySelector('.talk-call-btn')`,
  act: async page => { await callUp(page); if (hide) await page.getByRole('button', { name: 'Put the canvas away' }).click() },
  then: ok, maxChanged: CALL_NOISE, shootAt: 40_000, final: ok,
})

/** Three questions, two Buttons each. */
const questionsDrawn = `${drawn} && !!document.querySelector('.canvas-pane') && ['Water the herb garden tonight?', 'Order more coffee filters?', 'Move the plumber to Friday?'].every(t => ${deep}.includes(t))`
const press = (label: string) => async (page: import('playwright-core').Page) => { await page.locator('.canvas-a2ui').getByRole('button', { name: label }).click() }
/** The Buttons by their words: how many are sent (chosen), off, and free. */
const buttons = `[...document.querySelectorAll('.canvas-a2ui button')]`
const counts = (sent: number, off: number, free: number) =>
  `${buttons}.filter(b => b.dataset.sent !== undefined).length === ${sent} && ${buttons}.filter(b => b.disabled).length === ${off} && ${buttons}.filter(b => b.dataset.sent === undefined && !b.disabled).length === ${free}`
const questionShot = (name: string, about: string, stage: 'canvas-questions-one-phone' | 'canvas-questions-two-phone' | 'canvas-questions-one-desktop' | 'canvas-questions-two-desktop', size: [number, number], taps: string[], line: string, sent: number, off: number, free: number) =>
  shot(name, about, stage, {
    ...base, path: `/bot/${BOT}`, size, ready: `${questionsDrawn}${size[0] < 500 ? ` && ${phoneSheet}` : ''}`,
    act: async page => { for (const t of taps) await press(t)(page) },
    then: `(document.querySelector('.canvas-status')?.innerText ?? '').includes(${JSON.stringify(line)}) && ${counts(sent, off, free)}`,
    // Page time stops before the minute is up, or the picture would show "No answer yet".
    shootAt: 25_000,
  })

export const scenes: Scene[] = [
  questionShot('canvas-questions-one-phone', 'One of three questions answered (phone): its pair of buttons is settled (the answer chosen with a spinner, the other off) and the two other questions can still be answered', 'canvas-questions-one-phone', PHONE, ['Yes, water it'], `Sent: "Yes, water it" · waiting for ${BOT}`, 1, 1, 4),
  questionShot('canvas-questions-two-phone', 'Two of three questions answered, one after the other without waiting (phone): the line counts the answers sent, and the third question is still free', 'canvas-questions-two-phone', PHONE, ['Yes, water it', 'Later'], `2 answers sent · waiting for ${BOT}`, 2, 2, 2),
  questionShot('canvas-questions-one-desktop', 'One of three questions answered, beside the conversation (desktop)', 'canvas-questions-one-desktop', [1280, 800], ['Yes, water it'], `Sent: "Yes, water it" · waiting for ${BOT}`, 1, 1, 4),
  questionShot('canvas-questions-two-desktop', 'Two of three questions answered, beside the conversation (desktop)', 'canvas-questions-two-desktop', [1280, 800], ['Yes, water it', 'Later'], `2 answers sent · waiting for ${BOT}`, 2, 2, 2),
  callShot('canvas-call-phone', "On a Live call the canvas takes the avatar's place, as a shared screen would: the bot is a small circle by its name, and the mic, Speaker, End call and Chat stay in reach (phone)", PHONE, false, panelOnTop),
  callShot('canvas-call-hidden-phone', 'Hide on a call: the big avatar is back, and a Show canvas button waits above the caption, clear of the call buttons (phone)', PHONE, true, chipOnTop),
  callShot('canvas-call-desktop', 'The same call on a wide screen: the canvas in place of the avatar', [1280, 800], false, panelOnTop),
  shot('canvas-a2ui-phone', "On a phone the canvas is its own layer, a sheet with a grab bar and a Hide button over the dimmed conversation: two numbers and three things to tap", 'canvas-a2ui', {
    ...base, path: `/bot/${BOT}`, size: PHONE, ready: `${a2uiDrawn} && ${phoneSheet}`,
  }),
  shot('canvas-chat-chip-phone', 'Put away, the sheet leaves a button over the conversation, \"Show canvas\", that brings it back', 'canvas-a2ui', {
    ...base, path: `/bot/${BOT}`, size: PHONE, ready: `${a2uiDrawn} && ${phoneSheet}`,
    act: putAway,
    then: phoneChat,
  }),
  shot('canvas-pending-phone', "Right after a tap on a phone: the tapped button is pressed with a spinner, the others are off, and a line at the foot says what was sent and that the bot is being waited for", 'canvas-tap-phone', {
    ...base, path: `/bot/${BOT}`, size: PHONE, ready: `${a2uiDrawn} && ${phoneSheet}`,
    act: tapDentist,
    then: `${phoneSheet} && (document.querySelector('.canvas-status')?.innerText ?? '').includes('Sent: "Confirm the dentist" · waiting for ${BOT}') && [...document.querySelectorAll('.canvas-a2ui button')].every(b => b.disabled)`,
    // Page time stops before the minute is up, or the picture would show "No answer yet".
    shootAt: 25_000,
  }),
  shot('canvas-tap-phone', 'After a tap on a phone: the conversation shows what was tapped as a slim line', 'canvas-tap-phone', {
    ...base, path: `/bot/${BOT}`, size: PHONE, ready: `${a2uiDrawn} && ${phoneSheet}`,
    act: async page => {
      await tapDentist(page)
      await page.locator('.chat-tap', { hasText: 'Tapped: Confirm the dentist' }).waitFor({ state: 'attached' })
      await putAway(page)
    },
    then: `${phoneChat} && document.querySelector('.chat-tap')?.innerText.includes('Tapped: Confirm the dentist') && !document.querySelector('.chat-scroll').innerText.includes('[canvas tap')`,
  }),
  shot('canvas-view-phone', "On a phone a page of the dashboard fills the sheet the same way: the bot's Board, in a frame without the dashboard's own chrome", 'canvas-view', {
    ...base, path: `/bot/${BOT}`, size: PHONE, ready: `${drawn} && !!document.querySelector('.canvas-pane iframe') && ${inFrame} && ${phoneSheet}`,
  }),
  shot('canvas-work-phone', 'A bot answers "what is everyone working on?": a card per bot with the one in hand, the next three, and what waits on you (phone)', 'canvas-work', {
    ...base, path: `/bot/${BOT}`, size: PHONE, ready: `${workDrawn} && ${phoneSheet}`,
  }),
  shot('canvas-throughput-phone', 'A bot answers "how fast are we going?": cards finished a day for a week, and how long the queue takes at that pace (phone)', 'canvas-throughput', {
    ...base, path: `/bot/${BOT}`, size: PHONE, ready: `${throughputDrawn} && ${phoneSheet}`,
  }),
  shot('canvas-stale-phone', 'A canvas from two hours ago says so, calmly, and offers Refresh (phone)', 'canvas-stale-phone', {
    ...base, path: `/bot/${BOT}`, size: PHONE, ready: `${a2uiDrawn} && ${phoneSheet} && ${stale}`,
  }),
  shot('canvas-stale-desktop', 'The same beside the conversation: "From 2 h ago · may be out of date", and Refresh (desktop)', 'canvas-stale-desktop', {
    ...base, path: `/bot/${BOT}`, size: [1280, 800], ready: `${a2uiDrawn} && ${stale}`,
  }),
  shot('canvas-a2ui-desktop', "A bot's Chat with its canvas beside it: two numbers and three things to tap (desktop)", 'canvas-a2ui', {
    ...base, path: `/bot/${BOT}`, size: [1280, 800], ready: a2uiDrawn,
  }),
  shot('canvas-work-desktop', 'What everyone is working on, beside the conversation (desktop)', 'canvas-work', {
    ...base, path: `/bot/${BOT}`, size: [1280, 800], ready: workDrawn,
  }),
  shot('canvas-throughput-desktop', 'Throughput, beside the conversation (desktop)', 'canvas-throughput', {
    ...base, path: `/bot/${BOT}`, size: [1280, 800], ready: throughputDrawn,
  }),
  shot('canvas-view-desktop', "The canvas showing a page of the dashboard (the bot's Board), in a frame without the dashboard's own chrome (desktop)", 'canvas-view', {
    ...base, path: `/bot/${BOT}`, size: [1280, 800], ready: `${drawn} && !!document.querySelector('.canvas-pane iframe') && ${inFrame}`,
  }),
  shot('canvas-tap-desktop', 'After a tap on "Confirm the dentist": the bot was told, and the conversation shows it as a slim line', 'canvas-tap-desktop', {
    ...base, path: `/bot/${BOT}`, size: [1280, 800], ready: a2uiDrawn,
    act: tapDentist,
    then: `!!document.querySelector('.chat-tap') && document.querySelector('.chat-tap').innerText.includes('Tapped: Confirm the dentist') && !document.querySelector('.chat-scroll').innerText.includes('[canvas tap')`,
  }),
]
