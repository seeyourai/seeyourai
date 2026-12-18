// The Buzz box on this computer's Settings: one agent switched on, the plugin not connected yet.
// On a release, the one step left is the "Add Buzz Plugin" button (a buzz://plugin-install link to the
// release tag), with the folder by hand folded away; on a test build (+prN) there is no tag to link
// to, so only the by-hand folder shows.

import { shot, type Scene, type Shot } from '../scene-kit.ts'
import { buzzInstallLink } from '../../../src/lib/buzz/install-link.ts'

const agent = (name: string, on: boolean) => ({
  agent: name, refusal: null, wanted: on, readOthers: false, on, partly: false,
  steps: { token: on, mcp: on ? 'ours' : 'none', flag: on }, listening: false, restartNeeded: false, restart: null,
})

const state = (addLink: string | null) => ({
  config: { agents: ['helperbot'] },
  listener: false,
  token: true,
  plugin: { dir: '/home/demo/.seeyourai/buzz/plugin', shown: '~/.seeyourai/buzz/plugin' },
  addLink,
  agents: [agent('helperbot', true), agent('gardenbot', false)],
})

const box = (addLink: string | null, ready: string): Omit<Shot, 'size'> => ({
  path: '/machines/this-computer?section=settings', motion: 'reduce',
  init: "document.cookie = 'sya_session=example-media-owner; Path=/'",
  answer: { '**/api/buzz': state(addLink) },
  ready,
  clip: { js: `document.querySelector('[data-testid="buzz-plugin-step"]').closest('[data-slot=card]')` },
  pad: [34, 0, 16],
})

// helperbot's Settings page: the Buzz row with its "read what others wrote" switch (off, the default).
const rowShot = shot('buzz-read-others-row', "An agent's Settings, the Buzz row: Buzz on, and a switch (off) to read what others wrote, with the line that other people's words can influence what it does when you call it", 'local-jobs', {
  path: '/bot/helperbot/settings', motion: 'reduce', clock: 'fixed',
  init: "document.cookie = 'sya_session=example-media-owner; Path=/'",
  answer: { '**/api/buzz': state(null), '**/api/workers': { isOwner: true, workers: [] } },
  ready: `!!document.querySelector('[data-testid="buzz-read-others-switch"]')`,
  clip: '[data-testid="settings-buzz"]', pad: [8, 12, 8], size: [900, 4200],
})

export const scenes: Scene[] = [
  rowShot,
  shot('buzz-box-release', 'The Buzz box on a release: one agent on, the Add Buzz Plugin button, the folder by hand folded away', 'local-jobs', {
    ...box(buzzInstallLink('2026.12.40'), `!!document.querySelector('[data-testid="buzz-add"]')`), size: [900, 2000],
  }),
  shot('buzz-box-test-build', 'The Buzz box on a test build (+prN): no one-click link, only the folder to add by hand', 'local-jobs', {
    ...box(buzzInstallLink('2026.12.40+pr123'), `!!document.querySelector('[data-testid="buzz-by-hand-only"]') && !document.querySelector('[data-testid="buzz-add"]')`), size: [900, 2000],
  }),
]
