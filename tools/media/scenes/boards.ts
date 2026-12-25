// The Boards overview (stages.ts `boards`): each board with its tasks to do, in progress and needing you, and its bots;
// one board's lanes; the phone's Menu with Boards at the top. And the New bot form's Board choice.

import { shot, until, type Scene } from '../scene-kit.ts'

const overview = `!!document.querySelector('[data-testid=boards-view]') && !!document.querySelector('[data-testid=board-default]') && !!document.querySelector('[data-testid=board-code]') && !!document.querySelector('[data-testid="board-bot:researchbot"]')`
const kanban = `!!document.querySelector('[data-testid=board-lanes]') && document.querySelectorAll('[data-task]').length >= 6`

export const scenes: Scene[] = [
  shot('boards-phone', 'The Boards overview on a phone: the shared board and the code board with prefixes, tasks to do, later (the code board has a Later column), in progress and needing you, and the agents on each, and researchbot (still on its own list) as a board of its own', 'boards', {
    path: '/boards', size: [390, 760], scale: 2, motion: 'reduce', clock: 'paused', maxChanged: 1000, ready: overview, trim: true,
  }),
  shot('board-warnings-phone', 'An agent\'s Board with a notice above the lanes naming the two card files it cannot show (one not a card, one over 256 KB) (phone)', 'boards', {
    path: '/bot/researchbot/board', size: [390, 760], scale: 2, motion: 'reduce', clock: 'paused', maxChanged: 1000,
    ready: `!!document.querySelector('[data-testid=board-warnings]') && !!document.querySelector('[data-testid=board-lanes]')`,
  }),
  shot('boards-desktop', 'One board on a wide screen: the shared board as lanes, its tasks with the tasks waiting on you marked, and Boards at the top of the side list', 'boards', {
    path: '/boards?board=default', size: [1280, 800], motion: 'reduce', clock: 'paused', maxChanged: 1000, ready: kanban,
  }),
  shot('boards-access-phone', 'Boards, Manage, on a phone: Who may use each board, the code board restricted to codebot with the other agents switched off, and the shared board open to every agent', 'boards', {
    path: '/boards', size: [390, 900], scale: 2, motion: 'reduce', clock: 'paused', maxChanged: 1000, ready: overview, clip: '[data-testid=access-code]',
    act: async page => {
      await page.getByRole('button', { name: 'Manage' }).click()
      await until(page, `!!document.querySelector('[data-testid=access-code-codebot]')`, false, 'the access cards')
    },
  }),
  shot('boards-menu-phone', "The phone's Menu with Boards among the places under the agents", 'boards', {
    path: '/', size: [390, 844], scale: 2, motion: 'reduce', clock: 'paused', maxChanged: 1000,
    ready: `!!document.querySelector('.menu-btn') && !/Loading|Inspecting|Looking…/.test(document.body.innerText)`,
    act: async page => {
      await page.locator('.menu-btn').click()
      await until(page, `document.querySelector('.menu-btn').getAttribute('aria-expanded') === 'true' && !!document.querySelector('[data-slot="sidebar"][data-mobile="true"] .menu-panel a[href="/boards"]') && document.getAnimations().every(a => a.playState !== 'running')`, false, 'the menu open')
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    },
  }),
  shot('new-bot-board-phone', 'The New agent form on a phone: the Its board choice, Shared (default) chosen', 'new-agent-signed-in', {
    path: '/new', size: [390, 1900], motion: 'reduce', ready: `!!document.querySelector('[role=radiogroup][aria-label="Its board"]')`, clip: '[role=radiogroup][aria-label="Its board"]',
  }),
]
