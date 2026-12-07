// What the chat says while the bot works (stages/chat-status.ts): the working row after you send a
// message, and a message that did not go, with Retry. Phone views. The bot's busy word is the one
// the bot list carries (GET /api/bots `working`), answered here as "working".

import { COMPOSER_NOISE, shot, type Scene } from '../scene-kit.ts'

const base = { motion: 'reduce', clock: 'fixed', maxChanged: COMPOSER_NOISE, path: '/bot/helperbot' } as const
const size: [number, number] = [390, 844]
const drawn = `document.querySelector('.bot-tab.on')?.textContent === 'Chat' && document.body.innerText.includes('Light rain after 15:00')`
const MESSAGE = 'Please add oat milk and lemons to the shopping list.'
/** Types the message into the box and presses Send, as a person would. */
const send = async (page: import('playwright-core').Page) => {
  await page.locator('textarea.chat-input').fill(MESSAGE)
  await page.locator('button.chat-send').click()
}
const bots = { bots: [{ bot: 'helperbot', running: true, channels: ['web'], channelStates: [{ name: 'web', health: 'connected' }], working: true }] }

export const scenes: Scene[] = [
  shot('chat-working-phone', 'Your message went and the bot is on it: a quiet row with its picture and three dots (phone)', 'chat-status', {
    ...base, size, ready: drawn,
    answer: { '**/api/bots': bots, '**/threads/voice/send': { ok: true, id: 'm0005', thread: 'voice' } },
    act: send,
    then: `!!document.querySelector('[data-testid="chat-working"]') && document.body.innerText.includes('oat milk')`,
  }),
  shot('chat-not-sent-phone', 'A message that did not go: it stays in the chat as "Not sent", with Retry and Delete (phone)', 'chat-status', {
    ...base, size, ready: drawn,
    // The network is down: the send fails the way a dropped connection does.
    init: `(() => { const f = window.fetch; window.fetch = (u, o) => (String(u).includes('/send') ? Promise.reject(new TypeError('Failed to fetch')) : f(u, o)) })()`,
    act: send,
    then: `[...document.querySelectorAll('button')].some(b => b.textContent === 'Retry')`,
  }),
]
