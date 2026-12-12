// The paperclip's menu (stages/chat-reply.ts), phone view: a bottom sheet with "Take a photo" first and big,
// then "Photo or video" and "File".

import { COMPOSER_NOISE, shot, type Scene, tabOpen } from '../scene-kit.ts'
import { gradientPng } from '../lib/placeholder-media.ts'

const picture = Buffer.from(gradientPng(640, 480, [32, 80, 130], [240, 160, 110]))

export const scenes: Scene[] = [
  shot('chat-attach-menu-phone', 'The attach menu on a phone: a bottom sheet with Take a photo (large, first), Photo or video, and File (phone)', 'chat-reply', {
    motion: 'reduce', clock: 'fixed', maxChanged: COMPOSER_NOISE, path: '/bot/helperbot', size: [390, 844],
    ready: `${tabOpen('Chat')} && !!document.querySelector('.chat-attach')`,
    act: async page => { await page.locator('.chat-attach').click() },
    then: `!!document.querySelector('[data-testid="attach-sheet"]') && document.querySelectorAll('[data-attach-item]').length === 3`,
  }),
  shot('chat-sending-phone', 'The composer while two pictures upload: the text box dimmed, a spinner and "Sending 2 images…" (phone)', 'chat-reply', {
    motion: 'reduce', clock: 'fixed', maxChanged: COMPOSER_NOISE, path: '/bot/helperbot', size: [390, 844],
    hold: ['**/api/chat/*/threads/*/attach'],
    ready: `${tabOpen('Chat')} && !!document.querySelector('.chat-attach')`,
    act: async page => {
      await page.locator('.chat-composer input[data-attach="media"]').setInputFiles([
        { name: 'harbour at dawn.png', mimeType: 'image/png', buffer: picture },
        { name: 'harbour at dusk.png', mimeType: 'image/png', buffer: picture },
      ])
      await page.locator('.chat-composer textarea').fill('Two views from the ferry')
      await page.locator('.chat-send').click()
    },
    then: `!!document.querySelector('.chat-sending')`,
    final: `document.querySelector('.chat-sending')?.textContent.includes('Sending 2 images')`,
  }),
]
