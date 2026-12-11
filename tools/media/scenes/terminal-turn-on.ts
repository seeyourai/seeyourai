// Terminal page when Terminal is off for the computer: the owner turns it on right there.

import { shot, type Scene } from '../scene-kit.ts'

const ACCESS = { profile: 'locked', signIn: 'on', terminal: false, configured: true, pin: true, password: false, passkeys: 1, owner: true, widened: [], ignored: [] }

export const scenes: Scene[] = [
  shot('terminal-turn-on-phone', 'Terminal page on a phone with Terminal off for the computer: a panel with a Turn on button and a small Access settings link (example agent helperbot on demo-host)', 'computers', {
    path: '/terminal', size: [390, 520], motion: 'reduce',
    answer: {
      '**/api/terminal/sessions': { __status: 403, body: { error: 'Terminal is off on this computer. The owner can turn it on from the Access page, signed in.' } },
      '**/api/access': ACCESS,
    },
    ready: `!!document.querySelector('[data-testid="terminal-turn-on"]')`,
  }),
]
