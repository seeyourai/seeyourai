// The bot list down the left of a wide screen (components/BotSidebar.tsx), on the board machine
// (stages.ts `board`): Everything with how many bots need you, then the bots by computer, a bot that
// needs you first (researchbot, open, and helperbot have cards for you, homebot can't hear Telegram),
// then those working (codebot on demo-mac), each with one line: the card it is on, else its last message.
// Open, on researchbot's page (its row is the current one), and folded to pictures only.
// The phone's Menu opening the same list is menu-open-phone (scenes/home.ts).

import { shot, type Scene } from '../scene-kit.ts'

const drawn = `!!document.querySelector('.app') && !/Loading|Inspecting|Looking…/.test(document.body.innerText)`
/** The list has every bot, its counts and lines, and the open bot's page has drawn. */
const listed = `${drawn} && document.querySelectorAll('[data-testid="sidebar-bot"]').length >= 4
  && !!document.querySelector('[data-testid="sidebar-need-count"]')
  && [...document.querySelectorAll('[data-testid="sidebar-bot"]')].some(r => r.textContent.includes('Working'))
  && !!document.querySelector('[data-testid="sidebar-bot"] a[aria-current="page"]')
  && !!document.querySelector('.bot-tab.on') && !!document.querySelector('[data-testid="bot-banner"] .bot-tag')`

export const scenes: Scene[] = [
  shot('bot-list-desktop', 'The bot list down the left of a wide screen: Everything with "3 need you", the bots that need you first, then those working, each with one line; the open bot marked', 'board', {
    path: '/bot/researchbot', size: [1280, 800], motion: 'reduce', clock: 'paused', maxChanged: 1000,
    ready: listed,
  }),
  shot('bot-list-folded-desktop', 'The bot list folded to pictures only: a dot on a bot that needs you, the status marks, the places at the foot', 'board', {
    path: '/bot/researchbot', size: [1280, 800], motion: 'reduce', clock: 'paused', maxChanged: 1000,
    ready: listed,
    act: `document.querySelector('[data-sidebar="trigger"]').click()`,
    then: `document.querySelector('[data-slot="sidebar"]')?.getAttribute('data-state') === 'collapsed'
      && Math.round(document.querySelector('[data-slot="sidebar-container"]').getBoundingClientRect().width) < 70`,
  }),
  shot('bot-list-hover-desktop', 'The bot list with the pointer over a row: the needs-you chip steps aside and the ⋯ button shows at the right edge', 'board', {
    path: '/bot/researchbot', size: [1280, 800], motion: 'reduce', clock: 'paused', maxChanged: 1000,
    ready: listed,
    act: async page => {
      await page.locator('[data-testid="sidebar-bot"]').filter({ hasText: 'needs you' }).first().hover()
      await page.waitForFunction(`getComputedStyle(document.querySelector('[data-testid="sidebar-bot"]:hover [data-testid="bot-row-more"]')).opacity === '1'`)
    },
  }),
]
