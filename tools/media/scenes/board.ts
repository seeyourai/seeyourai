// The Board tab (stages.ts `board`): a bot's lanes as the Queue (the order the work is done in, its
// first lane numbered), with the sort control and each card's dates; the same in Priority order; and
// a card opened from its link (what is asked, above its form, and where it stands in the queue).

import { shot, type Scene } from '../scene-kit.ts'

const drawn = `!!document.querySelector('.app') && !/Loading|Inspecting|Looking…/.test(document.body.innerText)`
/** The board has drawn its lanes and the control that orders them. */
const onBoard = `${drawn} && !!document.querySelector('[data-testid="board-sort"]') && document.body.innerText.includes('Pick the plumber')`

export const scenes: Scene[] = [
  // The Queue, the default: To Do numbered in the order the work is done; each card has its priority edge,
  // its chip and its dates. On a phone the lanes swipe, so it shows the To Do lane; the whole page of a computer is taken, with
  // the Done lane scrolled to its end, where the 10th card is and "Show all 13" is.
  shot('board-phone', "A bot's Board as the Queue: the sort control, the first lane numbered in the order of the work, each card's edge and dates (phone)", 'board', {
    path: '/bot/helperbot/board', size: [390, 844], motion: 'reduce', ready: onBoard,
    final: `document.querySelector('[data-testid="board-sort"] b')?.textContent === 'Queue' && !!document.querySelector('[data-testid="card-position"]')`,
  }),
  // Ideas: noted by the bot, not accepted yet; each has an Accept button, and accepted it goes last in the queue.
  shot('board-ideas-phone', "The Board's Ideas: two noted ideas, each with an Accept button, above the Queue (phone)", 'board', {
    path: '/bot/helperbot/board', size: [390, 844], motion: 'reduce', ready: `${onBoard} && document.body.innerText.includes('Put a rain sensor')`,
    final: `document.querySelectorAll('[data-testid="board-ideas"] button.btn').length === 2`,
  }),
  shot('board-desktop', "A bot's Board as the Queue, and a Done lane that shows its newest 10 (desktop)", 'board', {
    path: '/bot/helperbot/board', size: [1280, 800], motion: 'reduce', fullPage: true, ready: `${onBoard} && document.body.innerText.includes('Show all 13')`,
    act: `document.querySelector('[data-lane="Done"] .bd-cards').scrollTop = 1e6`,
    then: `document.querySelector('[data-lane="Done"] .bd-cards').scrollTop > 100`,
    final: `document.querySelector('[data-testid="board-sort"] b')?.textContent === 'Queue' && !!document.querySelector('[data-testid="card-position"]')`,
  }),
  // The same board with Priority chosen: what is for you first, then high to low; no numbers.
  shot('board-priority-phone', 'The Board with Priority chosen: the sort control and the cards for you first, then by priority (phone)', 'board', {
    path: '/bot/helperbot/board', size: [390, 844], motion: 'reduce', storage: { 'sya:board-sort': 'priority' },
    ready: onBoard,
    final: `document.querySelector('[data-testid="board-sort"] b')?.textContent === 'Priority' && !document.querySelector('[data-testid="card-position"]')`,
  }),
  // Home: what each bot is working on now and what is queued, across the bots, the other computer's too.
  shot('home-work-queue-phone', "Home's \"Working on now\" and \"Queue\": each bot's titles, the queue numbered, another computer's bot named with its computer (phone)", 'board', {
    path: '/', size: [390, 844], motion: 'reduce', fullPage: true,
    ready: `${drawn} && !!document.querySelector('[data-testid="work-queue"] ol') && document.body.innerText.includes('Write the release notes')`,
    final: `document.querySelectorAll('[data-testid="work-queue"] ol li').length >= 6`,
  }),
  shot('board-card-phone', "A task for you, opened from Home's \"Waiting on you\": what is asked, above its form (phone)", 'board', {
    path: '/bot/helperbot/board?task=task-3', size: [390, 844], motion: 'reduce',
    ready: `${drawn} && !!document.querySelector('[data-testid="board-sheet"] [data-testid="board-ask"]') && document.body.innerText.includes('Which one should I book?')`,
    final: `new URLSearchParams(location.search).get('task') === 'task-3'`,
  }),
]
