// An agent's Heartbeat on its Settings (stage `settings`): Auto, with what it picked and why. The state is given here (invented).

import { takeShot, type Scene } from '../scene-kit.ts'

const HEARTBEAT = { bot: 'helperbot', setting: 'auto', cadence: '1h', count: 42, why: '42 messages from you in the last 7 days: every hour', ownFile: false, agenda: ['07:00 Morning kickoff: look at the board and pick the day\'s first thing', '12:00 weekdays Ship check: anything merged but not released?', '22:00-06:00 Night: deep work only, no messages'], warnings: [], next: ['2026-01-07 11:07', '2026-01-07 12:00', '2026-01-07 12:07'] }
const PANEL = '[data-testid="heartbeat"]'
const ready = `!!document.querySelector('.app') && !!document.querySelector('${PANEL}')`
const answer = { '**/api/bot/helperbot/heartbeat': HEARTBEAT }

export const scenes: Scene[] = [
  {
    name: 'heartbeat-settings', file: 'heartbeat-settings.webp', about: "An agent's Heartbeat setting: Auto picked every hour, from how often the owner talks to it", stage: 'settings',
    shoot: env => takeShot(env, { path: '/bot/helperbot/settings', size: [1508, 3200], scale: 1, motion: 'reduce', answer, ready, clip: PANEL }),
  },
]
