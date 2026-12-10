// Clear when idle on an agent's Settings (stage `settings`): helperbot with a 500k window and 120 minutes,
// so the 45-minute hint shows, and its history suggesting 120. The state is given here (invented), so the picture does not
// depend on the stage's .env.

import { takeShot, type Scene } from '../scene-kit.ts'

const CONFIG = {
  bot: 'helperbot', path: 'bots/helperbot.env',
  entries: [
    { key: 'BOT_CMD', value: 'claude --permission-mode auto', secret: false, masked: false },
    { key: 'IDLE_CLEAR_MINUTES', value: '120', secret: false, masked: false },
    { key: 'CONTEXT_WINDOW_TOKENS', value: '500000', secret: false, masked: false },
  ],
}
const FIT = { bot: 'helperbot', recommended: 120, reason: 'example' }
const PANEL = '[data-testid="idle-clear"]'
const ready = `!!document.querySelector('.app') && !!document.querySelector('${PANEL}')
  && !!document.querySelector('[data-testid="idle-clear-fit"]') && !!document.querySelector('[data-testid="context-window-hint"]')`
const HARNESS = { bot: 'helperbot', current: 'claude-code', harnesses: [{ id: 'claude-code', label: 'Claude Code', available: true, lacks: [] }], imports: [], usesTelegram: true, previous: {} }
const answer = {
  '**/api/bot/helperbot/config': CONFIG, '**/api/bot/helperbot/config?*': CONFIG,
  '**/api/bot/helperbot/idle-fit': FIT,
  '**/api/bot/*/harness': HARNESS, '**/api/bot/*/harness?*': HARNESS,
}

export const scenes: Scene[] = [
  {
    name: 'idle-clear-phone', file: 'idle-clear-phone.webp', about: "An agent's Clear when idle on a phone: a 500k context window with Clear when idle at 2 hours, and the hint to use 45 minutes", stage: 'settings',
    shoot: env => takeShot(env, { path: '/bot/helperbot/settings', size: [390, 3200], scale: 2, motion: 'reduce', answer, ready, clip: PANEL }),
  },
]
