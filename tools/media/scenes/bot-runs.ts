// What a bot runs on, beside its status on its page: "Claude · Opus 5.5 · medium", quiet text under
// the header (phone), muted with "set:" when the model is only declared and not seen yet.

import { COMPOSER_NOISE, shot, type Scene } from '../scene-kit.ts'

const base = { motion: 'reduce', clock: 'fixed', maxChanged: COMPOSER_NOISE, path: '/bot/helperbot', size: [390, 844] as [number, number] } as const
const drawn = `document.querySelector('.bot-tab.on')?.textContent === 'Chat' && document.body.innerText.includes('is it going to rain tomorrow')`
const bot = (extra: object) => ({ bots: [{ bot: 'helperbot', running: true, channels: ['web'], channelStates: [{ name: 'web', health: 'connected' }], ...extra }] })

export const scenes: Scene[] = [
  shot('bot-runs-phone', 'A bot page header (phone): what it runs on, quietly, under its name: Claude · Opus 5.5 · medium', 'chat-ticks', {
    ...base, ready: drawn,
    answer: { '**/api/bot/helperbot/state': { bot: 'helperbot', state: 'ready', detail: 'It is running and can be reached.', channels: [{ name: 'web', health: 'connected' }] },
      '**/api/bots': bot({ model: 'system-default', observedModel: 'claude-opus-5-5', observedModelAt: '2026-12-02T14:40:00Z', effortSetting: { level: 'medium', source: 'settings' } }) },
    then: `document.querySelector('[data-testid="bot-runs"]')?.textContent === 'Claude · Opus 5.5 · medium'`,
  }),
]
