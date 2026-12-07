// Code in a chat reply (stages/chat-code.ts): `inline code` set in a chip and a TypeScript block with its language label,
// colours and Copy, on a phone and on a desktop, in the dark and the light theme.

import { COMPOSER_NOISE, shot, type Scene } from '../scene-kit.ts'

const base = { motion: 'reduce', clock: 'fixed', maxChanged: COMPOSER_NOISE, path: '/bot/helperbot' } as const
// The highlighter loads on its own after the page: wait for its colours.
const drawn = `document.querySelector('.bot-tab.on')?.textContent === 'Chat' && !!document.querySelector('.chat-code .hl-keyword') && !!document.querySelector('.chat-inline-code')`
const light = `document.documentElement.classList.replace('dark', 'light'); document.documentElement.style.colorScheme = 'light'`

export const scenes: Scene[] = [
  shot('chat-code-dark-phone', 'A reply with `inline code` and a highlighted TypeScript block, language label and Copy (phone, dark)', 'chat-code', { ...base, size: [390, 844], ready: drawn }),
  shot('chat-code-light-phone', 'The same reply in the light theme (phone)', 'chat-code', { ...base, size: [390, 844], ready: drawn, act: light, then: `document.documentElement.classList.contains('light')` }),
  shot('chat-code-dark-desktop', 'A reply with `inline code` and a highlighted TypeScript block, language label and Copy (desktop, dark)', 'chat-code', { ...base, size: [1280, 800], ready: drawn }),
  shot('chat-code-light-desktop', 'The same reply in the light theme (desktop)', 'chat-code', { ...base, size: [1280, 800], ready: drawn, act: light, then: `document.documentElement.classList.contains('light')` }),
]
