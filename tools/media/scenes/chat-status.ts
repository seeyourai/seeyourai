// What the chat says while the bot works (stages/chat-status.ts): the working block after you send a
// message, and a message that did not go, with Retry. Phone views. The bot's busy word is the one
// the bot list carries (GET /api/bots `working`), answered here as "working". While it works and the
// box is empty, Stop (a square) takes the place of the mic and Send; pressing it says "Interrupted".

import { COMPOSER_NOISE, shot, type Scene, tabOpen } from '../scene-kit.ts'

const base = { motion: 'reduce', clock: 'fixed', maxChanged: COMPOSER_NOISE, path: '/bot/helperbot' } as const
const size: [number, number] = [390, 844]
const drawn = `${tabOpen('Chat')} && document.body.innerText.includes('Light rain after 15:00')`
const MESSAGE = 'Please add oat milk and lemons to the shopping list.'
/** Types the message into the box and presses Send, as a person would. */
const send = async (page: import('playwright-core').Page) => {
  await page.locator('textarea.chat-input').fill(MESSAGE)
  await page.locator('button.chat-send').click()
}
/** The working sign: the turn's block (chat-turns.ts), or the quiet row where the chat has no block. */
const workingShown = `(!!document.querySelector('[data-testid="chat-working"]') || !!document.querySelector('[data-testid="chat-turn"][data-state="working"]'))`
const bots = { bots: [{ bot: 'helperbot', running: true, channels: ['web'], channelStates: [{ name: 'web', health: 'connected' }], working: true }] }

export const scenes: Scene[] = [
  shot('chat-working-phone', 'Your message went and the agent is on it: the turn\'s block says "Working…" with what it is doing (phone)', 'chat-status', {
    ...base, size, ready: drawn,
    answer: { '**/api/bots': bots, '**/threads/voice/send': { ok: true, id: 'm0005', thread: 'voice' } },
    act: send,
    then: `${workingShown} && document.body.innerText.includes('oat milk')`,
  }),
  shot('chat-not-sent-phone', 'A message that did not go: it stays in the chat as "Not sent", with Retry and Delete (phone)', 'chat-status', {
    ...base, size, ready: drawn,
    // The server rejected the send: it stays as "Not sent" with Retry and Delete.
    init: `(() => { const f = window.fetch; window.fetch = (u, o) => (String(u).includes('/send') ? Promise.resolve(new Response(JSON.stringify({ error: 'Could not reach the agent' }), { status: 500, headers: { 'Content-Type': 'application/json' } })) : f(u, o)) })()`,
    act: send,
    then: `[...document.querySelectorAll('button')].some(b => b.textContent === 'Retry')`,
  }),
  shot('chat-composer-grow-phone', 'The message box grows with its text (3-4 lines) on a phone', 'chat-status', {
    ...base, size, ready: drawn,
    act: async page => {
      await page.locator('textarea.chat-input').fill('Please add oat milk, lemons, olive oil, and sourdough bread to the list.\nAlso check if the parcel arrived by 4 PM.')
    },
    then: `(document.querySelector('textarea.chat-input')?.getBoundingClientRect().height ?? 0) >= 80`,
  }),
  shot('chat-composer-grow-desktop', 'The message box grows with its text (3-4 lines) on a desktop', 'chat-status', {
    ...base, size: [1280, 800], ready: drawn,
    act: async page => {
      await page.locator('textarea.chat-input').fill('Line one: please add oat milk and lemons to the shopping list.\nLine two: check the porch for the parcel.\nLine three: remind me before five.')
    },
    then: `(document.querySelector('textarea.chat-input')?.getBoundingClientRect().height ?? 0) >= 80`,
  }),
  shot('chat-waiting-phone', 'A message sent while offline waits in the thread as "Waiting to send" with a clock mark (phone)', 'chat-status', {
    ...base, size, ready: drawn,
    init: `(() => { const f = window.fetch; window.fetch = (u, o) => (String(u).includes('/send') ? Promise.reject(new TypeError('Failed to fetch')) : f(u, o)) })()`,
    act: send,
    then: `!!document.querySelector('[data-testid="chat-waiting-meta"]') && document.body.innerText.includes('Waiting to send')`,
  }),
  shot('chat-waiting-desktop', 'A message sent while offline waits in the thread as "Waiting to send" with a clock mark (desktop)', 'chat-status', {
    ...base, size: [1280, 800], ready: drawn,
    init: `(() => { const f = window.fetch; window.fetch = (u, o) => (String(u).includes('/send') ? Promise.reject(new TypeError('Failed to fetch')) : f(u, o)) })()`,
    act: send,
    then: `!!document.querySelector('[data-testid="chat-waiting-meta"]') && document.body.innerText.includes('Waiting to send')`,
  }),
  shot('chat-stop-phone', 'While the agent works and the box is empty, Stop (a square) takes the place of the mic and Send (phone)', 'chat-status', {
    ...base, size, ready: drawn,
    answer: { '**/api/bots': bots, '**/threads/voice/send': { ok: true, id: 'm0005', thread: 'voice' } },
    act: send,
    then: `!!document.querySelector('[data-testid="chat-stop"]') && ${workingShown}`,
  }),
  shot('chat-stop-desktop', 'While the agent works and the box is empty, Stop (a square) takes the place of the mic and Send (desktop)', 'chat-status', {
    ...base, size: [1280, 800], ready: drawn,
    answer: { '**/api/bots': bots, '**/threads/voice/send': { ok: true, id: 'm0005', thread: 'voice' } },
    act: send,
    then: `!!document.querySelector('[data-testid="chat-stop"]') && ${workingShown}`,
  }),
  shot('chat-interrupted-phone', 'Stop pressed: the agent stopped its turn now, and a quiet "Interrupted" shows above the box (phone)', 'chat-status', {
    ...base, size, ready: drawn,
    answer: { '**/api/bots': bots, '**/threads/voice/send': { ok: true, id: 'm0005', thread: 'voice' }, '**/api/bot/helperbot/interrupt': { ok: true, state: 'interrupted', detail: 'Escape sent: its turn stops now' } },
    act: async page => {
      await send(page)
      await page.locator('[data-testid="chat-stop"]').click()
    },
    then: `document.querySelector('[data-testid="chat-interrupted"]')?.textContent === 'Interrupted'`,
  }),
]
