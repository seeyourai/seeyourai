// The bot list down the left of a wide screen (components/BotSidebar.tsx), on the board machine
// (stages.ts `board`): Home with how many bots need you, then the bots by computer, a bot that
// needs you first (researchbot, open, and helperbot have cards for you, homebot can't hear Telegram),
// then those working (codebot on demo-mac), each with one line: the card it is on, else its last message.
// Open, on researchbot's page (its row is the current one), and folded to pictures only.
// The phone's Menu opening the same list is menu-open-phone (scenes/home.ts).

import { shot, type Scene, tabOpen } from '../scene-kit.ts'

const drawn = `!!document.querySelector('.app') && !/Loading|Inspecting|Looking…/.test(document.body.innerText)`
/** The list has every bot, its counts and lines, and the open bot's page has drawn. */
const listed = `${drawn} && document.querySelectorAll('[data-testid="sidebar-bot"]').length >= 4
  && !!document.querySelector('[data-testid="sidebar-need-count"]')
  && !!document.querySelector('[data-testid="sidebar-bot"] a[aria-current="page"]')
  && ${tabOpen()} && !!document.querySelector('[data-testid="bot-title"] [data-testid="bot-picture-status"]')`

/** The list holds bots from other computers, each tagged, and no per-computer heading. */
const oneListed = `${drawn} && document.querySelectorAll('[data-testid="sidebar-host"]').length >= 2
  && !document.querySelector('[data-testid="sidebar-section"]')?.textContent.includes('Agents ·')
  && [...document.querySelectorAll('[data-testid="sidebar-host"]')].some(e => e.textContent.includes('offline'))`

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
  // ONE list for every computer: demo-mac's codebot answers, demo-linux's buildbot is offline (dimmed, below); no heading per computer, a muted tag after the name of a bot elsewhere.
  shot('bot-list-one-desktop', 'The one agent list on a wide screen: this computer\'s agents and those on other computers together, no heading per computer, a small muted tag (demo-mac) after the name of an agent elsewhere, and the one on the offline computer dimmed (demo-linux (offline))', 'bots', {
    path: '/', size: [1280, 800], motion: 'reduce', clock: 'paused', maxChanged: 1000,
    // The offline computer's agent sits in the Stopped section (closed by default): open it so the dimmed row shows.
    ready: `${drawn} && !!document.querySelector('[data-testid="sidebar-stopped-toggle"]')`,
    act: `document.querySelector('[data-testid="sidebar-stopped-toggle"]').click()`,
    then: oneListed,
  }),
  shot('bot-list-one-phone', "The phone's Menu open: the same one agent list, tags after the names of agents on other computers, the offline one dimmed", 'bots', {
    path: '/', size: [390, 844], motion: 'reduce', clock: 'paused', maxChanged: 1000,
    ready: `${drawn} && !!document.querySelector('.menu-btn')`,
    act: async page => {
      await page.locator('.menu-btn').click()
      await page.waitForFunction(`!!document.querySelector('[data-slot="sidebar"][data-mobile="true"] [data-testid="sidebar-stopped-toggle"]')`)
      await page.locator('[data-testid="sidebar-stopped-toggle"]').click()
      await page.waitForFunction(`[...document.querySelectorAll('[data-slot="sidebar"][data-mobile="true"] [data-testid="sidebar-host"]')].some(e => e.textContent.includes('demo-linux')) && document.getAnimations().every(a => a.playState !== 'running')`)
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    },
  }),
]
