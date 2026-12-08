// The paperclip's menu (stages/chat-reply.ts), phone view: a bottom sheet with "Take a photo" first and big,
// then "Photo or video" and "File".

import { COMPOSER_NOISE, shot, type Scene } from '../scene-kit.ts'

export const scenes: Scene[] = [
  shot('chat-attach-menu-phone', 'The attach menu on a phone: a bottom sheet with Take a photo (large, first), Photo or video, and File (phone)', 'chat-reply', {
    motion: 'reduce', clock: 'fixed', maxChanged: COMPOSER_NOISE, path: '/bot/helperbot', size: [390, 844],
    ready: `document.querySelector('.bot-tab.on')?.textContent === 'Chat' && !!document.querySelector('.chat-attach')`,
    act: async page => { await page.locator('.chat-attach').click() },
    then: `!!document.querySelector('[data-testid="attach-sheet"]') && document.querySelectorAll('[data-attach-item]').length === 3`,
  }),
]
