// Bot Mail after a bot is picked, Talk with no bot yet, and Talk with no microphone
// (stages/fixes.ts, stages/talk-http.ts). The talk pages are opened on the made-up host name over
// plain http, which is not a secure context, so there is no microphone.

import { COMPOSER_NOISE, shot, type Scene } from '../scene-kit.ts'

const talk = { motion: 'reduce', clock: 'paused', maxChanged: COMPOSER_NOISE } as const
const orb = `!!document.querySelector('.talk-head-face canvas, .talk-head-face [data-avatar="still"] img, .talk-head-face [data-avatar="still"], .talk-head-face .psdk-orb')`

export const scenes: Scene[] = [
  // The page's bot list answered empty, as on a machine where no bot is made yet.
  shot('talk-no-bot', 'Talk with no agent yet: it asks for one', 'fixes', {
    ...talk, path: '/talk', size: [390, 760], answer: { '**/api/bots': { bots: [] }, '**/api/fleet': { bots: [] } },
    ready: `document.querySelector('.talk-picker-name')?.textContent === 'Pick an agent'`,
  }),
  // Over plain http there is no microphone: the buttons are off, with one line on why.
  shot('talk-mic-off', 'Talk over plain http: no microphone, and a line on why', 'fixes', {
    ...talk, path: '/talk?bot=helperbot', size: [390, 760], onHost: true,
    ready: `!!document.querySelector('.talk-micnote') && ${orb}`,
  }),
  shot('talk-mic-help', 'Talk over plain http: how to turn the microphone on', 'fixes', {
    ...talk, path: '/talk?bot=helperbot', size: [390, 844], onHost: true,
    ready: `!!document.querySelector('.talk-micnote') && ${orb}`,
    // Its note opened; the whole page, so no scroll position decides what is in the picture.
    act: `document.querySelector('.talk-micnote').open = true`,
    then: `!!document.querySelector('.talk-micnote-body')`,
    fullPage: true,
  }),
  // Opened on a phone with nothing remembered: it opens in Chat, with one line about the microphone.
  shot('talk-http-chat', 'Talk over plain http on a phone: Chat, and a line about the microphone', 'talk-http', {
    ...talk, path: '/talk?bot=demobot', size: [390, 844], onHost: true,
    ready: `!!document.querySelector('.talk-micnote') && ${orb}`,
  }),
  shot('talk-http-howto', 'The same, with How to turn it on opened', 'talk-http', {
    ...talk, path: '/talk?bot=demobot', size: [390, 844], onHost: true,
    ready: `!!document.querySelector('.talk-micnote') && ${orb}`,
    act: `document.querySelector('.talk-micnote').open = true`,
  }),
]
