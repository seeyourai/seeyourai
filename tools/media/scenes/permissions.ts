// A tool permission prompt in a bot's Chat (stage `talk-open`): helperbot asks to run a command, and the
// card above the composer shows what it wants, its own words for why, and Deny then Allow. The
// prompt comes from the media tool, not a session: the stage has no sign-in, and the card's API
// answers only a signed-in owner, so its JSON is given here (invented, like the rest of the stage).

import { COMPOSER_NOISE, pair, type Scene } from '../scene-kit.ts'

const prompts = {
  available: true,
  bot: 'helperbot',
  pending: [{
    pid: '5f0c2a9e7b1d4c38a6e2f91b0d7c3a45',
    request_id: 'kqvzt',
    session: 'demo-session',
    tool: 'Bash',
    description: 'Check the soil sensor log for the last day',
    input_preview: JSON.stringify({ command: 'tail -n 50 ~/garden/sensor-log.csv' }),
    elided: false,
    askedAt: '2026-12-02T14:52:10.000Z',
    state: 'pending',
  }],
  recent: [],
}

/** The chat is drawn and the card is above its composer. */
const ready = `document.querySelector('.bot-tab.on')?.textContent === 'Chat' && !!document.querySelector('[data-testid="permission-card"]') && !!document.querySelector('.chat-composer')`

export const scenes: Scene[] = [
  ...pair('chat-permission-prompt', "A bot's Chat with a permission prompt above the composer: the tool, the bot's own words, the command, Deny then Allow", 'talk-open', {
    path: '/bot/helperbot', motion: 'reduce', maxChanged: COMPOSER_NOISE,
    answer: { '**/api/bot/helperbot/permissions': prompts },
    ready,
    // Deny then Allow, and the whole card on screen, not under the composer.
    final: `[...document.querySelectorAll('[data-testid="permission-card"] button')].map(b => b.textContent).join(',') === 'Deny,Allow'
      && (() => { const c = document.querySelector('[data-testid="permission-card"]').getBoundingClientRect(); const k = document.querySelector('.chat-composer').getBoundingClientRect(); return c.top >= 0 && c.bottom <= k.top + 1 })()`,
  }),
]
