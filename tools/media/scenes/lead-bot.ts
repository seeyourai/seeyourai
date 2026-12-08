// The lead bot (stages.ts `lead-bot`): gardenbot is the lead, helperbot is shown as "Garden helper" (its
// letters GH), tripbot is plain. The bot list pins the lead alone with a star and a divider; Home puts it
// first; its Settings has the "Lead bot" control; a bot with no picture wears its display name's letters.

import { shot, until, type Scene } from '../scene-kit.ts'

const drawn = `!!document.querySelector('.app') && !/Loading|Inspecting|Looking…/.test(document.body.innerText)`
const pinned = `${drawn} && !!document.querySelector('[data-testid="sidebar-lead"] [data-testid="lead-star"]')
  && !!document.querySelector('[data-testid="sidebar-lead-divider"]')
  && [...document.querySelectorAll('[data-testid="sidebar-name"]')].some(n => n.textContent === 'Garden helper')`

export const scenes: Scene[] = [
  shot('lead-bot-desktop', 'The bot list on a wide screen with a lead bot: gardenbot pinned alone at the top with a star on its picture and a divider under it, the others below (helperbot shown as "Garden helper", its letters GH)', 'lead-bot', {
    path: '/bot/tripbot', size: [1280, 800], motion: 'reduce', clock: 'paused', maxChanged: 1000, ready: pinned,
  }),
  shot('lead-bot-menu-phone', "The phone's Menu with a lead bot: gardenbot pinned alone with a star and a divider, then Garden helper (GH) and tripbot", 'lead-bot', {
    path: '/', size: [390, 844], scale: 2, motion: 'reduce', clock: 'paused', maxChanged: 1000,
    ready: `${drawn} && !!document.querySelector('.menu-btn')`,
    act: async page => {
      await page.locator('.menu-btn').click()
      await until(page, `document.querySelector('.menu-btn').getAttribute('aria-expanded') === 'true'
        && !!document.querySelector('[data-slot="sidebar"][data-mobile="true"] [data-testid="lead-star"]')
        && document.getAnimations().every(a => a.playState !== 'running')`, false, 'the menu open')
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    },
  }),
  shot('lead-bot-home-phone', 'Home on a phone with a lead bot: gardenbot first with its star, then Garden helper wearing the letters GH, then tripbot', 'lead-bot', {
    path: '/', size: [390, 844], scale: 2, motion: 'reduce', clock: 'paused', maxChanged: 1000,
    ready: `${drawn} && document.querySelectorAll('.botrow').length === 3 && !!document.querySelector('.botrow [data-testid="lead-star"]')`,
  }),
  shot('lead-bot-settings-phone', "A bot's Settings on a phone: the Lead bot control on the lead bot itself, \"This is your lead bot\" and Stop", 'lead-bot', {
    path: '/bot/gardenbot/settings', size: [390, 844], scale: 2, motion: 'reduce', clock: 'paused', maxChanged: 1000,
    ready: `${drawn} && !!document.querySelector('[data-testid="bot-lead-stop"]')`, clip: '[data-testid="bot-lead-field"]',
  }),
  shot('lead-bot-settings-other-phone', "A bot's Settings on a phone: the Lead bot control on another bot, naming the current lead and the one button", 'lead-bot', {
    path: '/bot/tripbot/settings', size: [390, 844], scale: 2, motion: 'reduce', clock: 'paused', maxChanged: 1000,
    ready: `${drawn} && !!document.querySelector('[data-testid="bot-lead-make"]')`, clip: '[data-testid="bot-lead-field"]',
  }),
]
