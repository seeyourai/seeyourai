// The ticks on your messages and the row at the bottom (stages/chat-ticks.ts): a bot that is on a
// turn (two ticks on the message it took up, one on the next, a clock on the one not delivered yet,
// "helperbot is working…" at the foot, in the turn's block), and a bot that is offline (the messages wait). Phone views.
// The bot's busy word is the bot list's (GET /api/bots `working`), answered here.

import { COMPOSER_NOISE, shot, type Scene, tabOpen } from '../scene-kit.ts'

const base = { motion: 'reduce', clock: 'fixed', maxChanged: COMPOSER_NOISE, path: '/bot/helperbot', size: [390, 844] as [number, number] } as const
const drawn = `${tabOpen('Chat')} && document.body.innerText.includes('is it going to rain tomorrow')`
const bot = (extra: object) => ({ bots: [{ bot: 'helperbot', channels: ['web'], channelStates: [{ name: 'web', health: 'connected' }], ...extra }] })

export const scenes: Scene[] = [
  shot('chat-ticks-working-phone', 'Ticks on your messages (picked up, reached) and "Working for 3 min" with "helperbot is working…" at the foot of the chat (phone)', 'chat-ticks', {
    ...base, ready: drawn,
    answer: { '**/api/bots': bot({ running: true, working: true }) },
    // The working row is the turn's block now (chat-turns.ts): its header, with the row's words as the latest action.
    then: `document.querySelectorAll('[data-testid="chat-ticks"]').length === 4 && !!document.querySelector('[data-testid="chat-turn"][data-state="working"]')`,
  }),
  shot('chat-ticks-offline-phone', 'The agent is offline: a message waits ("waiting for helperbot") and the chat says so at the foot (phone)', 'chat-ticks-offline', {
    ...base, ready: drawn,
    answer: { '**/api/bots': bot({ running: false }) },
    then: `[...document.querySelectorAll('[data-testid="chat-ticks"]')].some(t => t.dataset.kind === 'queued') && document.body.innerText.includes('helperbot is offline')`,
  }),
]
