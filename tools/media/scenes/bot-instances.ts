// An agent's page with two instances running (commands/instances.ts): copies of the agent, started for one task each.
// Each row shows its ID, age, card, mail address, a box to type to it, and End (the owner's).

import { COMPOSER_NOISE, shot, type Scene, tabOpen } from '../scene-kit.ts'

const drawn = `${tabOpen('Chat')} && document.body.innerText.includes('is it going to rain tomorrow') && !!document.querySelector('[data-testid="bot-instances"]')`
const NOW = Date.parse('2026-12-02T14:53:00Z')
const READY = { bot: 'helperbot', state: 'ready', detail: 'It is running and can be reached.', channels: [{ name: 'web', health: 'connected' }] }

export const scenes: Scene[] = [
  shot('bot-instances-phone', 'An agent page (phone) with two instances running, as one line that opens on a tap', 'chat-ticks', {
    motion: 'reduce', clock: 'fixed', maxChanged: COMPOSER_NOISE, path: '/bot/helperbot', size: [390, 844], ready: drawn,
    answer: {
      '**/api/bot/helperbot/state': READY,
      '**/api/instances*': {
        isOwner: true, now: NOW,
        instances: [
          { id: 'i-3f9a1c20', agent: 'helperbot', task: 'Sort the tomato notes into one plan for the spring beds', state: 'running', created: NOW - 12 * 60_000, address: 'helperbot+i-3f9a1c20', thread: 'i-3f9a1c20', card: 'HELP-7' },
          { id: 'i-9c04be71', agent: 'helperbot', task: 'Check the seed order against the garden calendar', state: 'running', created: NOW - 95 * 60_000, address: 'helperbot+i-9c04be71', thread: 'i-9c04be71', card: 'HELP-9' },
        ],
      },
    },
    then: `document.querySelector('[data-testid="instances-toggle"]')?.textContent?.includes('2 instances running') === true`,
  }),
]
