// A bot's reply drawn as Markdown (stages/chat-markdown.ts): heading, bold, lists, a table that
// scrolls inside the bubble, a quote, inline code and a code block; the person's own message stays plain.

import { COMPOSER_NOISE, shot, type Scene } from '../scene-kit.ts'

const base = { motion: 'reduce', clock: 'fixed', maxChanged: COMPOSER_NOISE, path: '/bot/helperbot' } as const
const drawn = `document.querySelector('.bot-tab.on')?.textContent === 'Chat' && !!document.querySelector('.md-chat table') && !!document.querySelector('.chat-code')`
const light = `document.documentElement.classList.replace('dark', 'light'); document.documentElement.style.colorScheme = 'light'`

export const scenes: Scene[] = [
  shot('chat-markdown-dark-phone', 'A bot reply in Markdown: heading, bold, lists, table, quote and code (phone, dark)', 'chat-markdown', { ...base, size: [390, 1250], ready: drawn }),
  shot('chat-markdown-light-phone', 'The same reply in the light theme (phone)', 'chat-markdown', { ...base, size: [390, 1250], ready: drawn, act: light, then: `document.documentElement.classList.contains('light')` }),
  shot('chat-markdown-dark-desktop', 'A bot reply in Markdown (desktop, dark)', 'chat-markdown', { ...base, size: [1280, 800], ready: drawn }),
]
