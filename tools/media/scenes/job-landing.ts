// "Jobs may merge their own reviewed work" on the Computers page (stages.ts `local-jobs`), the owner signed in: off
// (the sentence and the form), and on for two example agents, one of them still without its landing file.

import type { Page } from 'playwright-core'
import { pair, type Scene } from '../scene-kit.ts'

const owner = "document.cookie = 'sya_session=example-media-owner; Path=/'"
const base = { path: '/machines/this-computer?section=jobs', scale: 2, motion: 'reduce', clock: 'paused', maxChanged: 1000, init: owner, clip: '[data-testid="job-landing"]', pad: [8, 8, 8] as [number, number, number], act: async (page: Page) => { await page.evaluate(() => document.querySelector('[data-testid="job-landing"]')!.scrollIntoView({ block: 'center' })) } } as const

export const scenes: Scene[] = [
  ...pair('job-landing-off', 'The Computers page, Jobs may merge their own reviewed work, off: one sentence, a line saying it is off for every agent and repo, and a form with an agent picker, a repo field, a folder field and a Turn on button', 'local-jobs', {
    ...base,
    answer: { '**/api/jobs/landing': { landings: [] } },
    ready: `document.querySelector('[data-testid="job-landing"]')?.innerText.includes('off for every agent')`,
  }),
  ...pair('job-landing-on', 'The same section with it on for helperbot and demobot, each with its repo, the folder it merges through and a Turn off button; demobot says it has no landing file (config/land) yet and names the docs section', 'local-jobs', {
    ...base,
    answer: { '**/api/jobs/landing': { landings: [
      { agent: 'helperbot', repo: 'https://github.com/example-org/demo-app', into: '/srv/example/demo-app' },
      { agent: 'demobot', repo: 'https://github.com/example-org/demo-tools', into: '/srv/example/demo-tools', missing: "the landing file (config/land in the agent's folder) is not there" },
    ] } },
    ready: `!!document.querySelector('[data-testid="job-landing-demobot"]') && !!document.querySelector('[data-testid="job-landing-missing"]')`,
  }),
]
