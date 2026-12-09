// Bill to on an agent's Settings (stage `settings`): helperbot billed to an API key, with a key
// saved (never shown: the field says so) and an example workspace ID. The state is given here
// (invented, like the rest of the stage), so the picture does not depend on the stage's .env.

import { takeShot, type Scene } from '../scene-kit.ts'

const BILLING = { bot: 'helperbot', applies: true, to: 'api-key', hasKey: true, workspace: 'wrkspc_demo', handSettings: null, restricted: false }
const PANEL = '[data-testid="billing-panel"]'
const ready = `!!document.querySelector('.app') && !!document.querySelector('${PANEL}')
  && document.querySelector('${PANEL} input[type="radio"][value="api-key"]')?.checked === true
  && document.querySelector('#billing-ws-helperbot')?.value === 'wrkspc_demo'`
/** Runs-on lists only Claude Code, so the page does not depend on which tools this computer has. */
const HARNESS = { bot: 'helperbot', current: 'claude-code', harnesses: [{ id: 'claude-code', label: 'Claude Code', available: true, lacks: [] }], imports: [], usesTelegram: true, previous: {} }
const answer = { '**/api/bot/helperbot/billing': BILLING, '**/api/bot/*/harness': HARNESS, '**/api/bot/*/harness?*': HARNESS }

export const scenes: Scene[] = [
  {
    name: 'bill-to-phone', file: 'bill-to-phone.webp', about: "An agent's Bill to on a phone: an API key saved, an example workspace, applies at the next restart", stage: 'settings',
    shoot: env => takeShot(env, { path: '/bot/helperbot/settings', size: [390, 3200], scale: 2, motion: 'reduce', answer, ready, clip: PANEL }),
  },
  {
    name: 'bill-to', file: 'bill-to.webp', about: "An agent's Bill to: Plan or API key, the key a masked secret", stage: 'settings',
    shoot: env => takeShot(env, { path: '/bot/helperbot/settings', size: [1508, 3200], scale: 1, motion: 'reduce', answer, ready, clip: PANEL }),
  },
]
