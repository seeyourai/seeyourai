// The small controls in a chat (stages/chat-controls.ts): reaction chips, the message menu, a quoted
// reply, an album, and the background lines. The phone is light, the desktop dark.

import { COMPOSER_NOISE, shot, type Scene, tabOpen } from '../scene-kit.ts'

const base = { motion: 'reduce', clock: 'fixed', maxChanged: COMPOSER_NOISE, path: '/bot/helperbot' } as const
const drawn = `${tabOpen('Chat')} && !!document.querySelector('.chat-chip') && !!document.querySelector('.chat-quote')
  && !!document.querySelector('.chat-album') && !!document.querySelector('.chat-event-line')
  && [...document.querySelectorAll('.chat-album img')].every(i => i.complete && i.naturalWidth > 0)`
const light = `document.documentElement.classList.replace('dark', 'light'); document.documentElement.style.colorScheme = 'light'`

export const scenes: Scene[] = [
  shot('chat-controls-phone', 'A chat with reactions on two messages, a quoted reply, an album and background lines, the message menu open on one message (phone, light)', 'chat-controls', {
    ...base, size: [390, 1100], ready: drawn,
    act: async page => {
      await page.evaluate(light)
      await page.evaluate(`document.querySelector('[data-line-id="msg4"] .chat-react-btn').click()`)
    },
    then: `document.documentElement.classList.contains('light') && !!document.querySelector('.chat-picker')`,
  }),
  shot('chat-controls-desktop', 'The same chat on a wide screen, with a background line opened (desktop, dark)', 'chat-controls', {
    ...base, size: [1280, 900], ready: drawn,
    act: async page => { await page.locator('.chat-event-line').first().click() },
    then: `!!document.querySelector('.chat-event-body')`,
  }),
]
