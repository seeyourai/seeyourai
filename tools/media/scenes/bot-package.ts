// The Package tab (components/BotPackage.tsx): what helperbot would take to a worker, from the real packer. Phone first,
// then desktop. The warnings stand out: a skill that lost front matter keys, and a skill left out. Invented agent.

import type { Page } from 'playwright-core'
import { shot, type Scene } from '../scene-kit.ts'

const TOKEN = 'media-package-owner-token'

const common = {
  motion: 'reduce' as const, clock: 'fixed' as const, path: '/bot/helperbot/package',
  init: `document.cookie = ${JSON.stringify(`sya_session=${TOKEN}; path=/`)}`,
  clip: '[data-testid="bot-package"]', pad: [8, 12, 12] as [number, number, number],
  ready: `document.querySelectorAll('[data-testid="package-warning"]').length >= 2 && document.body.innerText.includes('garden-shop')`,
}

// An opened item, the note "Bed layout", with the Rendered | Raw switch on it. The picture keeps just that item.
const note = '[data-testid="package-file"]:has([data-testid="package-file-text"], [data-testid="package-file-rendered"])'
const open = async (page: Page, mode: 'Rendered' | 'Raw') => {
  await page.locator('[data-testid="package-file"] button', { hasText: 'Bed layout' }).click()
  await page.locator('[role="tab"]', { hasText: mode }).click()
}
const opened = (mode: 'rendered' | 'raw') => ({
  ...common, clip: { js: `document.querySelector(${JSON.stringify(note)})` }, pad: [8, 12, 12] as [number, number, number],
  act: (page: Page) => open(page, mode === 'raw' ? 'Raw' : 'Rendered'),
  then: `!!document.querySelector('[data-testid="${mode === 'raw' ? 'package-file-text' : 'package-file-rendered'}"]') && document.querySelector('[role="tab"][data-state="active"]').textContent === '${mode === 'raw' ? 'Raw' : 'Rendered'}' && document.querySelector(${JSON.stringify(note)}).getBoundingClientRect().height > 300 && document.getAnimations().every(a => a.playState !== 'running')`,
  final: `!!document.querySelector('[role="tablist"]')`,
})

export const scenes: Scene[] = [
  shot('bot-package-phone', "An agent's Package tab on a phone: the total size and hash, warnings first (garden-log lost front matter keys, seed-order was left out), then the groups in plain words: who it is, what it can do (skills with their descriptions), what it remembers (notes with their description lines), the tools it connects to, and what is not included", 'package', { ...common, size: [390, 2400] }),
  shot('bot-package-desktop', "An agent's Package tab on a desktop", 'package', { ...common, size: [1280, 1800] }),
  shot('bot-package-rendered-phone', 'An opened note on the Package tab on a phone, shown Rendered: the Rendered | Raw switch, the front matter as a small muted block, then the Markdown drawn (heading, table, list, link)', 'package', { ...opened('rendered'), size: [390, 1400] }),
  shot('bot-package-raw-phone', 'The same note on a phone, switched to Raw: the file text exactly as stored', 'package', { ...opened('raw'), size: [390, 1400] }),
  shot('bot-package-rendered-desktop', 'An opened note on the Package tab on a desktop, shown Rendered', 'package', { ...opened('rendered'), size: [1280, 2000] }),
  shot('bot-package-raw-desktop', 'The same note on a desktop, switched to Raw', 'package', { ...opened('raw'), size: [1280, 2000] }),
]
