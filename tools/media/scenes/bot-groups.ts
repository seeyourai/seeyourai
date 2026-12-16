// Bot groups (stages.ts `bot-groups`): gardenbot is the lead and is listed like any other agent, which the owner put in its own "Lead agent" group at the top, then the
// owner's groups "Home" (helperbot) and "Projects" (tripbot) hold their bots, and kitebot is in none, so it
// is under "Other bots". The phone shows the same groups in its Menu.

import { shot, until, type Scene } from '../scene-kit.ts'

const drawn = `!!document.querySelector('.app') && !/Loading|Inspecting|Looking…/.test(document.body.innerText)`
const grouped = `${drawn} && document.querySelectorAll('[data-testid="group-label"]').length === 3
  && !!document.querySelector('[data-testid="sidebar-bot"] [data-testid="lead-star"]')
  && !!document.querySelector('[data-testid="sidebar-ungrouped"]')
  && document.querySelectorAll('[data-testid="sidebar-bot"]').length === 4`

export const scenes: Scene[] = [
  shot('bot-groups-desktop', 'The agent list on a wide screen with three groups: "Lead agent" holding gardenbot (with its star), then "Home" with helperbot, "Projects" with tripbot, and "Other agents" with kitebot', 'bot-groups', {
    path: '/bot/tripbot', size: [1280, 800], motion: 'reduce', clock: 'paused', maxChanged: 1000, ready: grouped,
  }),
  shot('bot-groups-menu-phone', "The phone's Menu with the same groups: a Lead-agent group with the starred lead, then Home, Projects and Other agents", 'bot-groups', {
    path: '/', size: [390, 844], scale: 2, motion: 'reduce', clock: 'paused', maxChanged: 1000,
    ready: `${drawn} && !!document.querySelector('.menu-btn')`,
    act: async page => {
      await page.locator('.menu-btn').click()
      await until(page, `document.querySelector('.menu-btn').getAttribute('aria-expanded') === 'true'
        && document.querySelectorAll('[data-slot="sidebar"][data-mobile="true"] [data-testid="group-label"]').length === 3
        && document.getAnimations().every(a => a.playState !== 'running')`, false, 'the menu open')
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    },
  }),
  shot('bot-groups-move-phone', 'The "Move to group" choices in an agent\'s row menu in the phone Menu (inline, no sub-menu): one per group, and Other agents', 'bot-groups', {
    path: '/', size: [390, 844], scale: 2, motion: 'reduce', clock: 'paused', maxChanged: 1000,
    ready: `${drawn} && !!document.querySelector('.menu-btn')`,
    act: async page => {
      await page.locator('.menu-btn').click()
      await until(page, `document.querySelectorAll('[data-slot="sidebar"][data-mobile="true"] [data-testid="bot-row-more"]').length > 0 && document.getAnimations().every(a => a.playState !== 'running')`, false, 'the menu open')
      await page.locator('[data-slot="sidebar"][data-mobile="true"] [data-bot="helperbot"] [data-testid="bot-row-more"]').click()
      await until(page, `!!document.querySelector('[data-testid="bot-row-menu"]') && document.getAnimations().every(a => a.playState !== 'running')`, false, 'the row menu open')
    },
  }),
  shot('bot-menu-desktop', 'The menu on an agent in the sidebar, opened with a right-click on helperbot: make lead, open in new tab, copy name, Board, Memory & learning, Settings, Notifications, Move to group, Restart', 'bot-groups', {
    path: '/bot/tripbot', size: [1280, 800], motion: 'reduce', clock: 'paused', maxChanged: 1000, ready: grouped,
    act: async page => {
      await page.locator('[data-testid="sidebar-bot"][data-bot="helperbot"] a').click({ button: 'right' })
      await until(page, `!!document.querySelector('[data-testid="bot-row-menu"]') && document.getAnimations().every(a => a.playState !== 'running')`, true, 'the row menu open')
    },
  }),
  shot('bot-menu-phone', "The same menu on a phone, opened by a long press on an agent's row in the Menu (the ⋯ button opens it too)", 'bot-groups', {
    path: '/', size: [390, 844], scale: 2, motion: 'reduce', clock: 'fixed', maxChanged: 1000,
    ready: `${drawn} && !!document.querySelector('.menu-btn')`,
    act: async page => {
      await page.locator('.menu-btn').click()
      await until(page, `document.querySelectorAll('[data-slot="sidebar"][data-mobile="true"] [data-testid="bot-row-more"]').length > 0 && document.getAnimations().every(a => a.playState !== 'running')`, false, 'the menu open')
      const box = await page.locator('[data-slot="sidebar"][data-mobile="true"] [data-bot="helperbot"] a').boundingBox()
      if (!box) throw new Error('no row to press')
      const cdp = await page.context().newCDPSession(page)
      const at = [{ x: box.x + 90, y: box.y + box.height / 2 }]
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at })
      await until(page, `!!document.querySelector('[data-testid="bot-row-menu"]') && document.getAnimations().every(a => a.playState !== 'running')`, false, 'the row menu open after a long press')
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    },
  }),
]
