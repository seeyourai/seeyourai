// Talk opens at once, and a bot's Chat timeline (stages/talk-open.ts). The first three picture
// the Talk page, and hold the page's bot list, so it is pictured still coming, as on a cold dashboard.

import { COMPOSER_NOISE, shot, type Scene, tabOpen } from '../scene-kit.ts'

const BOT = 'helperbot'
const base = { motion: 'reduce', clock: 'paused', maxChanged: COMPOSER_NOISE, path: `/talk?bot=${BOT}`, storage: { 'sya:talk-mode': 'chat' } } as const
const HOLD = ['**/api/bots', '**/api/bots?*']
/** The list scrolled to the folded run (the chat opens at its newest message). */
const toFold = `document.querySelector('.chat-fold').scrollIntoView({ block: 'start' }); document.querySelector('.chat-scroll').dispatchEvent(new Event('scroll'))`
const chatDrawn = `!!document.querySelector('.app') && ${tabOpen('Chat')}
  && document.body.innerText.includes('pick up the parcel') && !!document.querySelector('.chat-event') && !!document.querySelector('.chat-fold')`

export const scenes: Scene[] = [
  // Opened with ?bot= while the bot list is still coming: the card and the thread are there at
  // once; the picker's picture has no status mark until the list comes.
  shot('talk-open', 'Talk opened on an agent while the agent list is still coming', 'talk-open', {
    ...base, size: [390, 760], hold: HOLD,
    ready: `document.body.innerText.includes('pick up the parcel') && !document.querySelector('.talk-head-dot') && !!document.querySelector('.talk-head-face canvas, .talk-head-face [data-avatar="still"] img, .talk-head-face [data-avatar="still"], .talk-head-face .psdk-orb')`,
  }),
  // The same, with the picker opened: it says the list is loading.
  shot('talk-open-loading', 'The same, the picker opened: the list is loading', 'talk-open', {
    ...base, size: [390, 760], hold: HOLD,
    ready: `document.body.innerText.includes('pick up the parcel') && !document.querySelector('.talk-head-dot')`,
    act: `document.querySelector('.talk-picker-btn').click()`,
    then: `/Loading agents/.test(document.querySelector('.talk-picker-note')?.textContent ?? '')`,
  }),
  // Once the list has come: every bot, the one on the other computer too.
  shot('talk-open-picker', 'The picker once the list has come: every agent, on every computer', 'talk-open', {
    ...base, size: [390, 760],
    ready: `document.body.innerText.includes('pick up the parcel') && !!document.querySelector('.talk-head-dot[data-status=online]')`,
    act: `document.querySelector('.talk-picker-btn').click()`,
    then: `/buildbot/.test(document.querySelector('.talk-picker-list')?.textContent ?? '')`,
  }),
  // A bot's Chat: one timeline of everything it received and sent. The operator's messages, on the web
  // and on his own Telegram chat, are bubbles tagged with their channel; mail between bots, a schedule
  // and another person's Telegram are slim dimmed rows, a run of them folded into one.
  shot('chat-timeline-desktop', "An agent's Chat: the web and the operator's Telegram as bubbles, the rest as background rows (desktop)", 'talk-open', {
    motion: 'reduce', clock: 'paused', maxChanged: COMPOSER_NOISE, path: `/bot/${BOT}`, size: [1280, 1180], ready: chatDrawn,
  }),
  shot('chat-timeline-phone', "An agent's Chat: the web and the operator's Telegram as bubbles, the rest as background rows (phone)", 'talk-open', {
    motion: 'reduce', clock: 'paused', maxChanged: COMPOSER_NOISE, path: `/bot/${BOT}`, size: [390, 1100], ready: chatDrawn,
  }),
  // The same, with the fold and one background row opened by a tap.
  shot('chat-timeline-open', 'The same, a folded run and a background row opened', 'talk-open', {
    motion: 'reduce', clock: 'paused', maxChanged: COMPOSER_NOISE, path: `/bot/${BOT}`, size: [390, 844], ready: chatDrawn,
    act: async page => {
      await page.locator('.chat-fold-line').click()
      await page.locator('.chat-fold .chat-event-line').nth(1).click()
      await page.evaluate(toFold)
    },
    then: `!!document.querySelector('.chat-fold .chat-event-body')`,
  }),
  // A bot on another computer, opened through this dashboard: the same Chat, its web chat with its
  // Telegram, mail and schedules read from demo-mac, and only the tabs that can come from there.
  shot('chat-remote-bot-phone', "An agent on another computer: its Chat with Telegram, mail and schedules, read through this dashboard (phone)", 'talk-open', {
    motion: 'reduce', clock: 'paused', maxChanged: COMPOSER_NOISE, path: '/bot/buildbot%40demo-mac', size: [390, 844],
    ready: `location.pathname === '/bot/buildbot%40demo-mac' && !!document.querySelector('.chat-scroll') && document.body.innerText.includes('412 tests passed')
      && document.body.innerText.includes('ship the beta') && !!document.querySelector('[data-testid="bot-menu-button"]') && document.querySelectorAll('.chat-event').length >= 2`,
  }),
  // Just us, chosen from the filter at the right of the tab row: the same chat with everything in the background taken away.
  shot('chat-timeline-just-us', 'Just us, chosen in the filter: only the operator and the agent', 'talk-open', {
    motion: 'reduce', clock: 'paused', maxChanged: COMPOSER_NOISE, path: `/bot/${BOT}`, size: [390, 844], ready: chatDrawn,
    act: async page => {
      await page.locator('[data-testid="bot-menu-button"]:visible').first().click()
      await page.locator('[data-testid="chat-filter"]').click()
      await page.getByRole('menuitemradio', { name: 'Just us' }).click()
    },
    then: `!document.querySelector('.chat-event') && !document.querySelector('[role="menu"]')`,
  }),
  // The filter opened on a phone: what the chat can show, the chosen one ticked.
  shot('chat-filter-open', "The Chat filter, in the agent menu (⋯), opened on a phone: All, Just us, Telegram, Mail, Schedules", 'talk-open', {
    motion: 'reduce', clock: 'paused', maxChanged: COMPOSER_NOISE, path: `/bot/${BOT}`, size: [390, 844], ready: chatDrawn,
    act: async page => {
      await page.locator('[data-testid="bot-menu-button"]:visible').first().click()
      await page.getByRole('menuitem', { name: 'Terminal', exact: true }).waitFor()
      await page.locator('[data-testid="chat-filter"]').click()
    },
    then: `document.querySelectorAll('[role="menuitemradio"]').length === 5 && document.querySelector('[role="menuitemradio"][aria-checked="true"]')?.textContent === 'All' && document.querySelector('[data-slot="dropdown-menu-sub-content"]').getBoundingClientRect().left >= 0`,
  }),
]
