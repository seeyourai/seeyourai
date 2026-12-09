// Settings → Model → Runs on with the Agent SDK in the list (stage `settings`): helperbot on Claude
// Code, the Agent SDK picked, each choice with its one-line meaning. The state is given here
// (invented), so the picture does not depend on the stage's .env or on which tools this computer has.

import { takeShot, type Scene } from '../scene-kit.ts'

const HARNESS = {
  bot: 'helperbot', current: 'claude-code', imports: [], usesTelegram: true, previous: {},
  harnesses: [
    { id: 'claude-code', label: 'Claude Code', available: true, lacks: [] },
    { id: 'claude-agent-sdk', label: 'Agent SDK', available: true, lacks: [{ key: 'telegram', text: 'Telegram stops working for this agent.' }] },
  ],
}
const PANEL = '[data-testid="runs-on"]'
const answer = { '**/api/bot/*/harness': HARNESS, '**/api/bot/*/harness?*': HARNESS }
const ready = `!!document.querySelector('${PANEL}') && document.body.innerText.includes('Takes effect at the next restart')`
const act = `document.querySelector('${PANEL} input[type="radio"]:not(:checked)').click()`
const then = `!!document.querySelector('[data-testid="harness-warning"]')`

export const scenes: Scene[] = [
  {
    name: 'runs-on-sdk-phone', file: 'runs-on-sdk-phone.webp', about: "An agent's Runs on on a phone: Claude Code or Agent SDK with one plain line each, the SDK picked and what it loses", stage: 'settings',
    shoot: env => takeShot(env, { path: '/bot/helperbot/settings', size: [390, 3200], scale: 2, motion: 'reduce', answer, ready, act, then, final: then, clip: { js: `document.querySelector('${PANEL}').parentElement` }, pad: [4, 4, 4] }),
  },
]
