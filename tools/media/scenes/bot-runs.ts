// What a bot runs on, beside its status on its page: "Claude · Opus 5.5 · medium · auto mode", quiet text under
// the header (phone), muted with "set:" when the model is only declared and not seen yet. And a bot that
// still skips all permission checks because its model has no auto mode: the owner is asked to decide.

import { COMPOSER_NOISE, shot, type Scene } from '../scene-kit.ts'
import { autoModeWarning } from '../../../src/lib/bot/permission-default.ts'

const base = { motion: 'reduce', clock: 'fixed', maxChanged: COMPOSER_NOISE, path: '/bot/helperbot', size: [390, 844] as [number, number] } as const
const drawn = `document.querySelector('.bot-tab.on')?.textContent === 'Chat' && document.body.innerText.includes('is it going to rain tomorrow')`
const READY = { bot: 'helperbot', state: 'ready', detail: 'It is running and can be reached.', channels: [{ name: 'web', health: 'connected' }] }
const bot = (extra: object) => ({ bots: [{ bot: 'helperbot', running: true, channels: ['web'], channelStates: [{ name: 'web', health: 'connected' }], ...extra }] })

export const scenes: Scene[] = [
  shot('bot-runs-phone', 'A bot page header (phone): what it runs on, quietly, under its name: Claude · Opus 5.5 · medium · auto mode', 'chat-ticks', {
    ...base, ready: drawn,
    answer: { '**/api/bot/helperbot/state': READY,
      '**/api/bots': bot({ model: 'system-default', observedModel: 'claude-opus-5-5', observedModelAt: '2026-12-02T14:40:00Z', effortSetting: { level: 'medium', source: 'settings' }, permissions: { mode: 'auto', running: 'auto' } }) },
    then: `document.querySelector('[data-testid="bot-runs"]')?.textContent === 'Claude · Opus 5.5 · medium · auto mode'`,
  }),
  shot('bot-permission-warning-phone', "A bot page (phone) of a bot that still skips all permission checks, because auto mode does not run on its model: the owner decides", 'chat-ticks', {
    ...base, ready: drawn,
    answer: { '**/api/bot/helperbot/state': READY,
      '**/api/bots': bot({ model: 'claude-haiku-4-5', observedModel: 'claude-haiku-4-5', observedModelAt: '2026-12-02T14:40:00Z', effortSetting: { level: 'high', source: 'settings' },
        permissions: { mode: 'bypass', running: 'bypass', warning: autoModeWarning('Haiku 4.5') } }) },
    then: `!!document.querySelector('[data-testid="permission-warning"]') && document.querySelector('[data-testid="bot-runs"]')?.textContent?.endsWith('skips all checks')`,
  }),
]
