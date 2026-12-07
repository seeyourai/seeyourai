// Pictures, a video and files in a bot's Chat (stages/chat-media.ts): the chat on a phone, the
// viewer open on a picture, and the composer with a picture and a PDF waiting to go.

import { COMPOSER_NOISE, shot, type Scene } from '../scene-kit.ts'
import { gradientPng } from '../lib/placeholder-media.ts'

const BOT = 'helperbot'
const base = { motion: 'reduce', clock: 'paused', maxChanged: COMPOSER_NOISE, path: `/bot/${BOT}` } as const
const size: [number, number] = [390, 844]
/** The chat shown whole, not just its newest messages: a window tall enough for the album, the clip and the file. */
const tall: [number, number] = [390, 1280]
/** The chat is drawn, and every picture and the clip in it has loaded its first frame. */
const drawn = `document.querySelector('.bot-tab.on')?.textContent === 'Chat'
  && document.querySelectorAll('.chat-album-tile img').length === 4 && [...document.querySelectorAll('.chat-album-tile img')].every(i => i.complete && i.naturalWidth > 0)
  && !!document.querySelector('.chat-fileb') && document.querySelector('.chat-video video')?.readyState >= 3`
/** The newest message at the bottom of the list. */
const toEnd = `(() => { const s = document.querySelector('.chat-scroll'); s.scrollTop = s.scrollHeight; s.dispatchEvent(new Event('scroll')) })()`

const picture = Buffer.from(gradientPng(640, 480, [32, 80, 130], [240, 160, 110]))
const pdf = Buffer.concat([Buffer.from('%PDF-1.4\n% an example\n'), Buffer.alloc(48_000, 0x2e), Buffer.from('\n%%EOF\n')])

/** The Telegram bubbles are drawn and their pictures have loaded. */
const telegramDrawn = `document.querySelector('.bot-tab.on')?.textContent === 'Chat' && document.querySelectorAll('.chat-row .chat-tag').length >= 3
  && document.querySelectorAll('.chat-bubble img').length === 3 && [...document.querySelectorAll('.chat-bubble img')].every(i => i.complete && i.naturalWidth > 0)
  && document.body.innerText.includes('no longer on this computer')`

export const scenes: Scene[] = [
  shot('chat-telegram-media-phone', "A bot's Chat: pictures and a PDF it sent on Telegram shown in the chat, and a file that is gone, named (phone)", 'telegram-media', {
    ...base, size: [390, 1100], ready: telegramDrawn, act: toEnd,
  }),
  shot('chat-media-phone', 'A bot\'s Chat: an album of four pictures, a short video and a PDF with its name and size (phone)', 'chat-media', {
    ...base, size: tall, ready: drawn, act: `${toEnd}; document.querySelector('.chat-video video').currentTime = 0.6`,
    then: `document.querySelector('.chat-video video')?.seeking === false && document.querySelector('.chat-video video').currentTime > 0`,
  }),
  shot('chat-viewer', 'A picture opened full screen: its counter, Save and Close, and the arrows to the others (phone)', 'chat-media', {
    ...base, size, ready: drawn,
    act: `document.querySelector('.chat-album-tile:nth-child(2)').click()`,
    then: `!!document.querySelector('.chat-viewer-stage img')?.complete && document.querySelector('.chat-viewer-stage img').naturalWidth > 0`,
    final: `document.querySelector('.chat-viewer-count')?.textContent === '2 of 5'`,
  }),
  shot('chat-composer-files', 'The composer with a picture and a PDF waiting to go (phone)', 'chat-media', {
    ...base, size, ready: drawn,
    act: async page => {
      await page.locator('.chat-composer input[type=file]').setInputFiles([
        { name: 'harbour at dawn.png', mimeType: 'image/png', buffer: picture },
        { name: 'Ferry timetable.pdf', mimeType: 'application/pdf', buffer: pdf },
      ])
    },
    then: `document.querySelectorAll('.chat-staged-item').length === 2 && !!document.querySelector('.chat-staged-item img')?.complete`,
  }),
  shot('chat-staged-viewer', 'A picture waiting to be sent, opened full size from the composer (phone)', 'chat-media', {
    ...base, size, ready: drawn,
    act: async page => {
      await page.locator('.chat-composer input[type=file]').setInputFiles([
        { name: 'harbour at dawn.png', mimeType: 'image/png', buffer: picture },
        { name: 'harbour at dusk.png', mimeType: 'image/png', buffer: picture },
      ])
      await page.locator('.chat-staged-open').first().click()
    },
    then: `!!document.querySelector('.chat-viewer-stage img')?.complete && document.querySelector('.chat-viewer-stage img').naturalWidth > 0`,
    final: `document.querySelector('.chat-viewer-count')?.textContent === '1 of 2'`,
  }),
]
