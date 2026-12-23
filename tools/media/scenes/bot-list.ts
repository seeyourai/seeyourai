// The bot list down the left of a wide screen (components/BotSidebar.tsx), on the board machine
// (stages.ts `board`): Home with how many bots need you, then this computer's bots, a bot that
// needs you first (researchbot, open, and helperbot have cards for you, homebot can't hear Telegram),
// then those working, then each other computer's under its name, each with one line: the card it is on, else its last message.
// Open, on researchbot's page (its row is the current one), and folded to pictures only.
// The phone's Menu opening the same list is menu-open-phone (scenes/home.ts).

import { shot, type Scene, tabOpen } from '../scene-kit.ts'

const drawn = `!!document.querySelector('.app') && !/Loading|Inspecting|Looking…/.test(document.body.innerText)`
/** The list has every bot, its counts and lines, and the open bot's page has drawn. */
const listed = `${drawn} && document.querySelectorAll('[data-testid="sidebar-bot"]').length >= 4
  && !!document.querySelector('[data-testid="sidebar-need-count"]')
  && !!document.querySelector('[data-testid="sidebar-bot"] a[aria-current="page"]')
  && ${tabOpen()} && !!document.querySelector('[data-testid="bot-title"] [data-testid="bot-picture-status"]')`

/** Another computer that answers is open under its name; one that is offline says so in its heading. */
const grouped = `${drawn} && document.querySelectorAll('[data-testid="sidebar-computer"]').length === 2
  && !!document.querySelector('[data-testid="sidebar-computer"] [data-testid="sidebar-bot"]')
  && document.querySelector('[data-testid="sidebar-computer-trouble"]')?.textContent === 'offline'`

export const scenes: Scene[] = [
  shot('sidebar-brand-default-desktop', 'The sidebar header with the default name, See Your AI: the mark and name at their usual size', 'bots', {
    path: '/', size: [1280, 800], motion: 'reduce', clock: 'paused', maxChanged: 1000,
    ready: `${drawn} && !!document.querySelector('.sidebar-wordmark')`,
    clip: '[data-sidebar="header"]',
  }),
  shot('sidebar-brand-short-desktop', 'The sidebar header under a brand pack with a short name (Helperbox): a larger mark and a bolder, larger name', 'brand-short', {
    path: '/', size: [1280, 800], motion: 'reduce', clock: 'paused', maxChanged: 1000,
    ready: `${drawn} && !!document.querySelector('.sidebar-wordmark.wordmark-short')`,
    clip: '[data-sidebar="header"]',
  }),
  shot('bot-list-sleeping-desktop', 'The Sleeping section of the agent list opened: a plain header like OTHER, its rows dimmed: agents nobody has talked to lately, or put to sleep. Stopped agents are in their own folded section below', 'worker-busy', {
    path: '/machines', size: [1280, 900], motion: 'reduce', init: "document.cookie = 'sya_session=example-media-owner; Path=/'",
    ready: `!!document.querySelector('[data-testid="sidebar-sleeping-toggle"]')`,
    act: `document.querySelector('[data-testid="sidebar-sleeping-toggle"]').click()`,
    then: `!!document.querySelector('[data-testid="sidebar-sleeping-list"]')`,
    clip: '[data-sidebar="sidebar"]',
  }),
  shot('bot-row-menu-sleep-desktop', 'An agent\'s row menu with Put to sleep (a message wakes it; Stop keeps it off), above Restart', 'board', {
    path: '/bot/researchbot', size: [1280, 800], motion: 'reduce', clock: 'paused', maxChanged: 1000,
    ready: listed,
    act: async page => { await page.locator('[data-testid="sidebar-bot"]').first().click({ button: 'right' }) },
    then: `!!document.querySelector('[data-testid="menu-sleep"]')`,
  }),
  shot('bot-list-desktop', 'The agent list down the left of a wide screen: Home with "3 need you", the agents that need you first, then those working, each with one line; the open agent marked', 'board', {
    path: '/bot/researchbot', size: [1280, 800], motion: 'reduce', clock: 'paused', maxChanged: 1000,
    ready: listed,
  }),
  shot('bot-list-folded-desktop', 'The agent list folded to pictures only: a dot on an agent that needs you, the status marks, the places at the foot', 'board', {
    path: '/bot/researchbot', size: [1280, 800], motion: 'reduce', clock: 'paused', maxChanged: 1000,
    ready: listed,
    act: `document.querySelector('[data-sidebar="trigger"]').click()`,
    then: `document.querySelector('[data-slot="sidebar"]')?.getAttribute('data-state') === 'collapsed'
      && Math.round(document.querySelector('[data-slot="sidebar-container"]').getBoundingClientRect().width) < 70`,
  }),
  shot('bot-list-hover-desktop', 'The agent list with the pointer over a row: the needs-you chip steps aside and the ⋯ button shows at the right edge', 'board', {
    path: '/bot/researchbot', size: [1280, 800], motion: 'reduce', clock: 'paused', maxChanged: 1000,
    ready: listed,
    act: async page => {
      await page.locator('[data-testid="sidebar-bot"]').filter({ hasText: 'needs you' }).first().hover()
      await page.waitForFunction(`getComputedStyle(document.querySelector('[data-testid="sidebar-bot"]:hover [data-testid="bot-row-more"]')).opacity === '1'`)
    },
  }),
  // demo-mac's codebot answers, so its group is open; demo-linux is offline: said in its heading, and opened here so the dimmed row shows.
  shot('bot-list-one-desktop', "The agent list on a wide screen with other computers: this computer's agents first, then demo-mac's under its name, then demo-linux, whose heading says it is offline, opened to show its dimmed agent", 'bots', {
    path: '/', size: [1280, 800], motion: 'reduce', clock: 'paused', maxChanged: 1000,
    ready: grouped,
    act: `document.querySelector('[data-testid="sidebar-computer"][data-host="demo-linux"] button').click()`,
    then: `!!document.querySelector('[data-host="demo-linux"] [data-testid="sidebar-bot"]')`,
  }),
  shot('bot-list-one-phone', "The phone's Menu open: the same list, each other computer's agents under its name", 'bots', {
    path: '/', size: [390, 844], motion: 'reduce', clock: 'paused', maxChanged: 1000,
    ready: `${drawn} && !!document.querySelector('.menu-btn')`,
    act: async page => {
      await page.locator('.menu-btn').click()
      await page.waitForFunction(`${grouped} && document.getAnimations().every(a => a.playState !== 'running')`)
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    },
  }),
]
