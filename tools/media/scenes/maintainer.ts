// This computer's Steward in the list and in its chat (stages.ts `maintainer`): shown as
// steward@demo-host, with no badge beside a name that already says it.

import { shot, until, type Scene } from '../scene-kit.ts'

const named = `!/Loading|Inspecting|Looking…/.test(document.body.innerText) && document.body.innerText.includes('steward@demo-host')`

export const scenes: Scene[] = [
  shot('maintainer-desktop', "The Steward's chat on a wide screen: steward@demo-host in the agent list and at the top of its chat", 'maintainer', {
    path: '/bot/steward', size: [1280, 800], motion: 'reduce', clock: 'paused', maxChanged: 1000, ready: named,
  }),
  shot('maintainer-menu-phone', "The phone's Menu with the Steward in the agent list, as steward@demo-host", 'maintainer', {
    path: '/', size: [390, 844], scale: 2, motion: 'reduce', clock: 'paused', maxChanged: 1000,
    ready: `${named} && !!document.querySelector('.menu-btn')`,
    act: async page => {
      await page.locator('.menu-btn').click()
      await until(page, `document.querySelector('.menu-btn').getAttribute('aria-expanded') === 'true'
        && document.querySelector('[data-slot="sidebar"][data-mobile="true"]')?.textContent.includes('steward@demo-host')
        && document.getAnimations().every(a => a.playState !== 'running')`, false, 'the menu open')
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    },
  }),
]
