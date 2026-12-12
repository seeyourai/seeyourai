// "Repos trusted to install" on the Computers page (stages.ts `local-jobs`), the owner signed in: the sentence about
// the risk, two example repos each with Remove, and the Add box. The brain-folder answer keeps the page's own paths out.

import type { Page } from 'playwright-core'
import { pair, type Scene } from '../scene-kit.ts'

const owner = "document.cookie = 'sya_session=example-media-owner; Path=/'"
const brain = { path: '~/demo', source: 'config', exists: true, isGitRepo: true, remote: null, contents: { bots: 2, boards: 1, skills: 2 }, homes: [{ path: '~/demo', count: 2, isGitRepo: true, agents: ['helperbot', 'gardenbot'] }], canChange: true }

export const scenes: Scene[] = [
  ...pair('trusted-repos', 'The Computers page, Repos trusted to install: the sentence about the risk, two repos (example-org/demo-app, example-org/demo-tools) each with a Remove button, and a box to add a repo with an Add button', 'local-jobs', {
    path: '/machines', scale: 2, motion: 'reduce', clock: 'paused', maxChanged: 1000, init: owner,
    answer: { '**/api/brain-folder': brain, '**/api/jobs/trusted-repos': { repos: ['https://github.com/example-org/demo-app', 'https://github.com/example-org/demo-tools'] } },
    ready: `!!document.querySelector('[data-testid="trusted-repo-https://github.com/example-org/demo-app"]') && !!document.querySelector('[data-testid="trusted-repo-input"]')`,
    clip: '[data-testid="trusted-repos"]', pad: [8, 8, 8] as [number, number, number],
    act: async (page: Page) => { await page.evaluate(() => document.querySelector('[data-testid="trusted-repos"]')!.scrollIntoView({ block: 'center' })) },
  }),
]
