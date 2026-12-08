// A decision card in the conversation (stages/chat-decision.ts): the bot's question with lettered
// choices, inline like a message. Phone first: open, with the composer's hint; then answered by a tap
// (through the real answer route), its buttons off. And the open card on a desktop. The tap changes the
// stage, so the answered picture is the last one.

import { COMPOSER_NOISE, shot, type Scene } from '../scene-kit.ts'

const base = { motion: 'reduce', clock: 'fixed', maxChanged: COMPOSER_NOISE, path: '/bot/helperbot' } as const
const drawn = `document.querySelector('.bot-tab.on')?.textContent === 'Chat' && !!document.querySelector('[data-testid="decision-card"]')`
const hint = `document.querySelector('.chat-input')?.getAttribute('placeholder') === 'Answer, or say anything else'`
/** The chat opens at its "new messages" (the bot's two lines since Alex wrote): scroll down to the card, as a reader would. */
const toCard = async (page: import('playwright-core').Page) => {
  const w = page.viewportSize()?.width ?? 390
  await page.mouse.move(w < 500 ? 195 : 800, 600)
  await page.mouse.wheel(0, 2000)
}
const atBottom = `(() => { const c = document.querySelector('[data-testid="decision-card"]')?.getBoundingClientRect(); const s = document.querySelector('.chat-scroll')?.getBoundingClientRect(); return !!c && !!s && c.bottom <= s.bottom })()`
const answered = `!!document.querySelector('[data-testid="decision-card"][data-answered]') && document.body.innerText.includes('Your answer')`

export const scenes: Scene[] = [
  shot('chat-decision-phone', 'A decision card in the chat: the question, a line of context, choices A and B, Something else, and the composer asking for an answer (phone)', 'chat-decision', {
    ...base, size: [390, 844], ready: drawn, act: toCard, then: `${hint} && ${atBottom}`, final: atBottom,
  }),
  shot('chat-decision-desktop', 'A decision card in the chat on a desktop, inline with the conversation', 'chat-decision', {
    ...base, size: [1280, 800], ready: drawn, act: toCard, then: `${hint} && ${atBottom}`, final: atBottom,
  }),
  shot('chat-decision-answered-phone', 'The same card after tapping A: "Yes, post it" shown as the answer, the buttons off, the composer back to Message (phone)', 'chat-decision', {
    ...base, size: [390, 844], ready: drawn,
    act: async page => { await page.locator('[data-testid="decision-card"] [data-choice="A"]').click() },
    then: `${answered} && document.querySelector('.chat-input')?.getAttribute('placeholder') === 'Message'`,
  }),
]
