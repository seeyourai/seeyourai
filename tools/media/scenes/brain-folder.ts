// The brain folder card on the Computers page (stages.ts `brain-folder`): set up (a path from config, Exists,
// a git repo and its remote, counts), and not set with the default folder missing (the two warnings' cousin:
// "New bots would go into a folder that does not exist yet").

import { shot, type Scene } from '../scene-kit.ts'

const card = `!!document.querySelector('[data-testid="brain-path"]')`

export const scenes: Scene[] = [
  shot('brain-folder-phone', "The Brain folder card on a phone, set up: ~/demo-brain from config, Exists, a git repo with its remote, 2 agents, 1 board, 2 skills, and a Change button", 'brain-folder', {
    path: '/machines', size: [390, 844], scale: 2, motion: 'reduce', clock: 'paused', maxChanged: 1000, ready: card, clip: '[data-testid="brain-folder"]',
  }),
  shot('brain-folder-missing-phone', 'The Brain folder card on a phone with nothing set: the default folder, "default: not set", Missing, and the warning that new agents would go into a folder that does not exist yet', 'brain-folder-missing', {
    path: '/machines', size: [390, 844], scale: 2, motion: 'reduce', clock: 'paused', maxChanged: 1000, ready: `${card} && !!document.querySelector('[data-testid="brain-warn-missing"]')`, clip: '[data-testid="brain-folder"]',
  }),
  shot('own-responsibility-phone', 'The Computers page on a phone: the switch "Agents answer for themselves in macOS warnings", turned on, with one line saying macOS will name Claude Code or Codex instead of seeyourai and that it applies at each agent\'s next start', 'own-responsibility', {
    path: '/machines', size: [390, 844], scale: 2, motion: 'reduce', clock: 'paused', maxChanged: 1000, ready: `!!document.querySelector('[data-testid="own-responsibility"][data-on="true"]')`, clip: '[data-testid="own-responsibility"]',
  }),
]
