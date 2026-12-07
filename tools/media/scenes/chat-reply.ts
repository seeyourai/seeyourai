// Reply to a message (stages/chat-reply.ts), phone views: a thread with a quoted reply from each
// side, and the "Replying to" strip above the composer after Reply is chosen in a message's menu.

import { COMPOSER_NOISE, shot, type Scene } from '../scene-kit.ts'

const base = { motion: 'reduce', clock: 'fixed', maxChanged: COMPOSER_NOISE, path: '/bot/helperbot', size: [390, 844] as [number, number] } as const
const drawn = `document.querySelector('.bot-tab.on')?.textContent === 'Chat' && document.body.innerText.includes('bring a string')`

/** Opens the menu of the bot's first message and chooses Reply, as a person would. */
const chooseReply = async (page: import('playwright-core').Page) => {
  await page.evaluate(`document.querySelector('[data-line-id="m0002"] .chat-react-btn').click()`)
  await page.locator('.chat-picker-reply').click()
}

export const scenes: Scene[] = [
  shot('chat-reply-quoted-phone', 'A chat with replies: Alex answers the bot\'s first message and the bot answers him, each bubble headed by what it answers (phone)', 'chat-reply', {
    ...base, ready: drawn,
    then: `document.querySelectorAll('.chat-quote').length === 2`,
  }),
  shot('chat-replying-phone', 'Reply chosen on a message: the "Replying to" strip with a snippet and a cancel button sits above the composer (phone)', 'chat-reply', {
    ...base, ready: drawn, act: chooseReply,
    then: `!!document.querySelector('.chat-replying') && document.querySelector('.chat-replying').textContent.includes('Lettuce and spinach')`,
  }),
]
