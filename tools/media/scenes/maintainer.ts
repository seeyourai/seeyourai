// This computer's Maintainer in the list and in its chat (stages.ts `maintainer`): shown as
// maintainer@demo-host, with no badge beside a name that already says it.

import { shot, until, type Scene } from '../scene-kit.ts'

const named = `!/Loading|Inspecting|Looking…/.test(document.body.innerText) && document.body.innerText.includes('maintainer@demo-host')`

export const scenes: Scene[] = [
  shot('maintainer-desktop', "The Maintainer's chat on a wide screen: maintainer@demo-host in the agent list and at the top of its chat", 'maintainer', {
    path: '/bot/maintainer', size: [1280, 800], motion: 'reduce', clock: 'paused', maxChanged: 1000, ready: named,
  }),
  shot('maintainer-menu-phone', "The phone's Menu with the Maintainer in the agent list, as maintainer@demo-host", 'maintainer', {
    path: '/', size: [390, 844], scale: 2, motion: 'reduce', clock: 'paused', maxChanged: 1000,
    ready: `${named} && !!document.querySelector('.menu-btn')`,
    act: async page => {
      await page.locator('.menu-btn').click()
      await until(page, `document.querySelector('.menu-btn').getAttribute('aria-expanded') === 'true'
        && document.querySelector('[data-slot="sidebar"][data-mobile="true"]')?.textContent.includes('maintainer@demo-host')
        && document.getAnimations().every(a => a.playState !== 'running')`, false, 'the menu open')
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    },
  }),
]
