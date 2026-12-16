// The trimmed agent chat page: no tab row, right side panel hidden by default, and one menu
// button at the top right for Terminal, Timeline, Board, Activity, Schedules, Search, Shared, source filter, Settings,
// and Show/Hide side panel.

import { COMPOSER_NOISE, shot, type Scene } from '../scene-kit.ts'

const drawn = `!!document.querySelector('.app') && !/Loading|Inspecting|Looking…/.test(document.body.innerText)`
const PHONE: [number, number] = [390, 844]
const DESKTOP: [number, number] = [1280, 800]

export const scenes: Scene[] = [
  shot('chat-trimmed-phone', 'Agent chat on a phone: trimmed header with Call and menu button, no tab row, no side panel', 'board', {
    path: '/bot/helperbot', size: PHONE, motion: 'reduce', clock: 'fixed', maxChanged: COMPOSER_NOISE,
    ready: `${drawn} && !!document.querySelector('.chat-scroll') && !!document.querySelector('[data-testid="topbar-bot"] [data-testid="bot-menu-button"]')`,
    // A phone has no side panel at all (RightNowSplit draws it on a wide screen only).
    final: `!document.querySelector('[role="tablist"]') && !document.querySelector('[data-testid="right-now"]')`,
  }),
  shot('chat-trimmed-menu-phone', 'Agent menu open on a phone: Search, Shared, source filter, Terminal, Timeline, Board, Activity, Schedules, Memory & learning, About, Settings', 'board', {
    path: '/bot/helperbot', size: PHONE, motion: 'reduce', clock: 'fixed', maxChanged: COMPOSER_NOISE,
    ready: `${drawn} && !!document.querySelector('[data-testid="topbar-bot"] [data-testid="bot-menu-button"]')`,
    act: async page => {
      await page.getByTestId('topbar-bot').getByTestId('bot-menu-button').click()
      await page.getByRole('menuitem', { name: 'Terminal', exact: true }).waitFor()
    },
    final: `!!document.querySelector('[data-testid="bot-menu"] a[href="/terminal?bot=helperbot"]')`,
  }),
  shot('chat-trimmed-board-phone', 'Board opened from the agent menu on a phone, with Back to chat at the top', 'board', {
    path: '/bot/helperbot', size: PHONE, motion: 'reduce', clock: 'fixed',
    ready: `${drawn} && !!document.querySelector('[data-testid="topbar-bot"] [data-testid="bot-menu-button"]')`,
    act: async page => {
      await page.getByTestId('topbar-bot').getByTestId('bot-menu-button').click()
      await page.getByTestId('menu-tab-board').click()
      await page.getByTestId('back-to-chat').waitFor({ state: 'visible' })
    },
    final: `!!document.querySelector('[data-testid="back-to-chat"]') && location.pathname === '/bot/helperbot/board'`,
  }),
  shot('chat-trimmed-desktop', 'Agent chat on desktop: left agent list, trimmed header with Call and menu button, no tab row, right side panel folded to its button', 'board', {
    path: '/bot/helperbot', size: DESKTOP, motion: 'reduce', clock: 'fixed', maxChanged: COMPOSER_NOISE, storage: { 'sya:right-now': 'closed' },
    ready: `${drawn} && !!document.querySelector('.chat-scroll') && !!document.querySelector('[data-testid="bot-title"] [data-testid="bot-menu-button"]')`,
    final: `!document.querySelector('[role="tablist"]') && !document.querySelector('[data-testid="right-now"]')`,
  }),
  shot('chat-trimmed-menu-desktop', 'Agent menu open on desktop, including Terminal and Show side panel', 'board', {
    path: '/bot/helperbot', size: DESKTOP, motion: 'reduce', clock: 'fixed', maxChanged: COMPOSER_NOISE,
    ready: `${drawn} && !!document.querySelector('[data-testid="bot-title"] [data-testid="bot-menu-button"]')`,
    act: async page => {
      await page.getByTestId('bot-title').getByTestId('bot-menu-button').click()
      await page.getByRole('menuitem', { name: 'Terminal', exact: true }).waitFor()
    },
    final: `!!document.querySelector('[data-testid="bot-menu"]') && !!document.querySelector('[data-testid="toggle-side-panel"]')`,
  }),
  shot('chat-trimmed-board-desktop', 'Board opened from the agent menu on desktop, with Back to chat at the top', 'board', {
    path: '/bot/helperbot', size: DESKTOP, motion: 'reduce', clock: 'fixed',
    ready: `${drawn} && !!document.querySelector('[data-testid="bot-title"] [data-testid="bot-menu-button"]')`,
    act: async page => {
      await page.getByTestId('bot-title').getByTestId('bot-menu-button').click()
      await page.getByTestId('menu-tab-board').click()
      await page.getByTestId('back-to-chat').waitFor({ state: 'visible' })
    },
    final: `!!document.querySelector('[data-testid="back-to-chat"]') && location.pathname === '/bot/helperbot/board'`,
  }),
]
