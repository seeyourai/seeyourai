// The brain folder card on the Computers page (stages.ts `brain-folder`): set up (a path from config, Exists,
// a git repo and its remote, counts), not set with the default folder missing, and not set while helperbot
// and notesbot already live in ~/Development/example-brain.

import { pair, shot, type Scene } from '../scene-kit.ts'

const card = `!!document.querySelector('[data-testid="brain-path"]')`

export const scenes: Scene[] = [
  shot('brain-folder-phone', "The Brain folder card on a phone, set up: ~/demo-brain from config, Exists, a git repo with its remote, 2 agents, 1 board, 2 skills, the same folder under Your agents live in, and a Change button", 'brain-folder', {
    path: '/agent-settings', size: [390, 844], scale: 2, motion: 'reduce', clock: 'paused', maxChanged: 1000, ready: `${card} && document.body.innerText.includes('Your agents live in')`, clip: '[data-testid="brain-folder"]',
  }),
  shot('brain-folder-missing-phone', 'The Brain folder card on a phone with nothing set: the default folder, "default: not set", Missing, the warning that new agents would go into a folder that does not exist yet, and helperbot living in ~/bots, which is not a git repo', 'brain-folder-missing', {
    path: '/agent-settings', size: [390, 844], scale: 2, motion: 'reduce', clock: 'paused', maxChanged: 1000, ready: `${card} && !!document.querySelector('[data-testid="brain-warn-missing"]') && document.body.innerText.includes('Your agents live in')`, clip: '[data-testid="brain-folder"]',
  }),
  ...pair('brain-where', 'The Computers page Brain folder card with nothing set: new agents go to ~/.seeyourai/brain, which is not a git repo, while helperbot and notesbot live in ~/Development/example-brain, with a button to use that folder for new agents', 'brain-where', {
    path: '/agent-settings', scale: 2, motion: 'reduce', clock: 'paused', maxChanged: 1000,
    ready: `${card} && !!document.querySelector('[data-testid="brain-use"]') && !!document.querySelector('[data-testid="brain-warn-git"]') && document.body.innerText.includes('example-brain')`,
    clip: '[data-testid="brain-folder"]',
  }),
  shot('own-responsibility-phone', 'The Computers page on a phone: the switch "Agents answer for themselves in macOS warnings", turned on, with one line saying macOS will name Claude Code or Codex instead of seeyourai and that it applies at each agent\'s next start', 'own-responsibility', {
    path: '/machines/this-computer?section=settings', size: [390, 844], scale: 2, motion: 'reduce', clock: 'paused', maxChanged: 1000, ready: `!!document.querySelector('[data-testid="own-responsibility"][data-on="true"]')`, clip: '[data-testid="own-responsibility"]',
  }),
  shot('old-builds-phone', 'The Computers page on a phone: the Old builds row says 3 of 6 builds are not in use, with a Remove 3 old builds (15 MB) button; nothing is removed until it is confirmed', 'old-builds', {
    path: '/machines/this-computer?section=settings', size: [390, 844], scale: 2, motion: 'reduce', clock: 'paused', maxChanged: 1000, ready: `!!document.querySelector('[data-testid="old-builds"]') && document.body.innerText.includes('Remove 3 old builds')`, clip: '[data-testid="old-builds"]',
  }),
]
