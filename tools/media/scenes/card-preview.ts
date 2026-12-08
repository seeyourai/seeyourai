// A card opened as a preview in the side pane (components/CardPreview.tsx): on a wide screen, a click on a card's
// name in the chat shows the card beside the conversation, which stays as it was, half-written message and all.
// helperbot on its own machine (stages.ts `card-preview`): the chat names TASK-2 and TASK-3.

import { COMPOSER_NOISE, shot, type Scene } from '../scene-kit.ts'

const drawn = `!!document.querySelector('.app') && !/Loading|Inspecting|Looking…/.test(document.body.innerText)`
const WIDE: [number, number] = [1440, 900]
const DRAFT = 'Yes, go with the rechargeable ones'
const twoHelpers = { '**/api/fleet': { bots: [{ bot: 'helperbot', running: true, channels: [], activeAgents: 0 }], peers: [] } }

export const scenes: Scene[] = [
  shot('card-preview-desktop', "A wide Chat with a card opened from a name in the message: the card beside the conversation (status, who, description, latest notes, links), the half-written reply still in the box", 'card-preview', {
    path: '/bot/helperbot', size: WIDE, motion: 'reduce', maxChanged: COMPOSER_NOISE, answer: twoHelpers,
    ready: `${drawn} && !!document.querySelector('.chat-scroll') && !!document.querySelector('[data-testid="right-now-next"]') && [...document.querySelectorAll('.chat-link')].some(a => a.textContent === 'TASK-2')`,
    act: async page => {
      await page.locator('textarea.chat-input').fill(DRAFT)
      await page.locator('.chat-link', { hasText: 'TASK-2' }).first().click()
      await page.mouse.move(1000, 150)
    },
    then: `!document.querySelector('[data-testid="card-hover"]') && !!document.querySelector('[data-testid="card-preview"]') && !!document.querySelector('[data-testid="card-preview-notes"]')`,
    final: `document.querySelector('textarea.chat-input').value === ${JSON.stringify(DRAFT)} && document.activeElement === document.querySelector('textarea.chat-input') && location.pathname === '/bot/helperbot' && document.querySelector('[data-testid="card-preview-key"]').textContent === 'TASK-2' && document.querySelectorAll('[data-testid="card-preview-link"]').length === 2`,
  }),
]
