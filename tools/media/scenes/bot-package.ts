// The Package tab (components/BotPackage.tsx): what helperbot would take to a worker, from the real packer. Phone first,
// then desktop. The warnings stand out: a skill that lost front matter keys, and a skill left out. Invented agent.

import { shot, type Scene } from '../scene-kit.ts'

const TOKEN = 'media-package-owner-token'

const common = {
  motion: 'reduce' as const, clock: 'fixed' as const, path: '/bot/helperbot/package',
  init: `document.cookie = ${JSON.stringify(`sya_session=${TOKEN}; path=/`)}`,
  clip: '[data-testid="bot-package"]', pad: [8, 12, 12] as [number, number, number],
  ready: `document.querySelectorAll('[data-testid="package-warning"]').length >= 2 && document.body.innerText.includes('garden-shop')`,
}

export const scenes: Scene[] = [
  shot('bot-package-phone', "An agent's Package tab on a phone: the total size and hash, warnings first (garden-log lost front matter keys, seed-order was left out), then the groups in plain words: who it is, what it can do (skills with their descriptions), what it remembers (notes with their description lines), the tools it connects to, and what is not included", 'package', { ...common, size: [390, 2400] }),
  shot('bot-package-desktop', "An agent's Package tab on a desktop", 'package', { ...common, size: [1280, 1800] }),
]
