// An approved phone at the default level (No Terminal, lib/access/scope-policy): Home and the Menu offer only what it may
// do. The scene answers GET /api/access as that phone; the agents, folders and the notice are the stages' invented data.

import { shot, until, type Scene } from '../scene-kit.ts'

/** This browser is an approved phone, signed in at No Terminal, not the owner. */
const phone = {
  profile: 'locked', signIn: 'on', terminal: true, configured: true, pin: true, password: false, passkeys: 1,
  remoteSignIn: { pin: false, password: false }, scope: 'no-terminal', owner: false, session: true, signedInWith: 'device', widened: [], ignored: [],
}
const at = (h: number, m: number): number => { const d = new Date(); d.setUTCHours(h, m, 0, 0); return d.getTime() }
const gap = {
  id: at(1, 10), from: at(1, 10), to: at(5, 25), cause: 'off',
  skipped: [{ agent: 'helperbot', name: 'morning-brief', count: 1, first: at(3, 0) }, { agent: 'helperbot', name: 'hourly-check', count: 4, first: at(2, 0) }],
  skippedRuns: 5, skippedNames: 2, late: 1, missed: 1,
}
const drawn = `!!document.querySelector('.app') && !/Loading|Inspecting|Looking…/.test(document.body.innerText)`

export const scenes: Scene[] = [
  shot('phone-access-home-phone', 'Home on an approved phone at the default level (No Terminal): the "this computer was off" line, and the Feed tab saying once that the feed is for an Owner device, with the agents below; no error, no retry', 'home-channels', {
    path: '/', size: [390, 844], motion: 'reduce', storage: { 'sya:home-view': 'feed' },
    answer: { '**/api/access': phone, '**/api/gap-notice': { notice: gap }, '**/api/background': { running: true, message: null, command: '' } },
    ready: `${drawn} && !!document.querySelector('[data-testid=feed-owner-only]') && !!document.querySelector('[data-testid=gap-notice]')`,
  }),
  shot('phone-access-menu-phone', "The phone's Menu on the same phone: the folders with no New group, an agent's row menu with its tabs, Notifications and Restart, and no Start a clone, Move, Put to sleep or Disable; no \"Couldn't load clones\" line", 'bot-groups', {
    path: '/', size: [390, 844], scale: 2, motion: 'reduce', clock: 'paused', maxChanged: 1000,
    answer: { '**/api/access': phone },
    ready: `${drawn} && !!document.querySelector('.menu-btn')`,
    act: async page => {
      await page.locator('.menu-btn').click()
      await until(page, `document.querySelector('.menu-btn').getAttribute('aria-expanded') === 'true'
        && document.querySelectorAll('[data-slot="sidebar"][data-mobile="true"] [data-testid="group-label"]').length === 3
        && document.getAnimations().every(a => a.playState !== 'running')`, false, 'the menu open')
      await page.locator('[data-slot="sidebar"][data-mobile="true"] [data-testid="bot-row-more"]').first().click()
    },
    then: `!!document.querySelector('[data-testid="bot-row-menu"]') && !document.querySelector('[data-testid="menu-start-clone"]') && !document.querySelector('[data-testid="clones-error"]')`,
  }),
]
