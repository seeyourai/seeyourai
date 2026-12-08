// Edit and delete your own messages (stages/chat-edit.ts): phone menu with Edit/Delete,
// phone view with an "edited" bubble, and desktop view with the edited bubble.

import { COMPOSER_NOISE, shot, type Scene } from '../scene-kit.ts'

const phone = { motion: 'reduce', clock: 'fixed', maxChanged: COMPOSER_NOISE, path: '/bot/helperbot', size: [390, 844] as [number, number] } as const
const desktop = { motion: 'reduce', clock: 'fixed', maxChanged: COMPOSER_NOISE, path: '/bot/helperbot', size: [1280, 800] as [number, number] } as const
const drawn = `document.querySelector('.bot-tab.on')?.textContent === 'Chat' && document.body.innerText.includes('remind me at 08:00')`

const openOwnMenu = async (page: import('playwright-core').Page) => {
  await page.evaluate(`document.querySelector('[data-line-id="m0005"] .chat-react-btn').click()`)
}

export const scenes: Scene[] = [
  shot('chat-edit-menu-phone', 'Message menu on Alex\'s own message showing Reply, Edit, reactions, Copy, and Delete (phone)', 'chat-edit', {
    ...phone, ready: drawn, act: openOwnMenu,
    then: `!!document.querySelector('.chat-picker-edit') && !!document.querySelector('.chat-picker-delete')`,
  }),
  shot('chat-edited-phone', 'An edited message bubble showing the updated text and "edited" in its metadata (phone)', 'chat-edit', {
    ...phone, ready: drawn,
    then: `!!document.querySelector('[data-line-id="m0003"] .chat-edited') && document.body.innerText.includes('spinach and peas')`,
  }),
  shot('chat-edited-desktop', 'Chat thread on desktop showing the edited message bubble and "edited" label', 'chat-edit', {
    ...desktop, ready: drawn,
    then: `!!document.querySelector('[data-line-id="m0003"] .chat-edited')`,
  }),
]
