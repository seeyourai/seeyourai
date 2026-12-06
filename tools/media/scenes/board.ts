// The Board tab (stages.ts `board`): a bot's lanes as the Queue (the order the work is done in, its
// first lane numbered), with the sort control and each card's dates; the same in Priority order; and
// a card opened from its link (what is asked, above its form, and where it stands in the queue); and the
// Timeline: Activity's Work view (the page's default) on its Status changes, a status row opened to its
// details, "All" chosen, one bot's on its Board tab, and a bot with nothing yet.

import { click, shot, text, type Scene } from '../scene-kit.ts'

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
  // Activity opens on the Work view and its Status changes: the lines that tell where things stand, newest first,
  // by day, the card's title a link, the reason under the line it was given for. A row that has more to show has a Details button.
  shot('board-timeline-phone', "Activity opens on Work, showing Status changes: every bot's card moves, newest first, a reason under the line it was given for (phone)", 'board', {
    path: '/activity', size: [390, 844], motion: 'reduce',
    ready: `${drawn} && !!document.querySelector('[data-testid="timeline"] .tl-row') && ${text('The soil sensors reported low batteries tonight.')}`,
    final: `document.querySelector('.tl-filter .tl-seg.on')?.textContent === 'Status changes' && [...document.querySelectorAll('.tl-row')].every(r => r.dataset.kind === 'status') && document.querySelectorAll('.tl-row.is-status').length >= 4 && !!document.querySelector('.tl-expand[aria-expanded="false"]') && !!document.querySelector('.tl-row time[datetime][title]')`,
  }),
  // Tapping Details on a status row shows the card's other lines since its last status change, in time order.
  shot('board-timeline-expanded-phone', 'A status row opened with Details: the note made on that card before it was started, in the smaller line (phone)', 'board', {
    path: '/activity', size: [390, 844], motion: 'reduce',
    ready: `${drawn} && !!document.querySelector('[data-testid="timeline"] .tl-expand') && ${text('The soil sensors reported low batteries tonight.')}`,
    act: `document.querySelector('.tl-expand').click()`,
    then: `!!document.querySelector('.tl-details .tl-row') && ${text('An 8 pack is cheaper than two singles.')}`,
    final: `document.querySelector('.tl-expand')?.getAttribute('aria-expanded') === 'true' && document.querySelectorAll('.tl-details .tl-row').length >= 1`,
  }),
  shot('board-timeline-all-phone', 'The Timeline with "All" chosen: notes, edits and queue moves between the status changes (phone)', 'board', {
    path: '/activity', size: [390, 844], motion: 'reduce',
    ready: `${drawn} && !!document.querySelector('[data-testid="timeline"] .tl-row') && ${text('All')}`,
    act: click('.tl-filter .tl-seg', 'All'),
    then: `[...document.querySelectorAll('.tl-row')].some(r => r.dataset.kind !== 'status')`,
    final: `document.querySelector('.tl-filter .tl-seg.on')?.textContent === 'All' && !document.querySelector('.tl-expand')`,
  }),
  shot('board-timeline-bot-phone', "A bot's Board tab, switched to its Timeline: only that bot's changes, so no bot name on each line (phone)", 'board', {
    path: '/bot/helperbot/board', size: [390, 844], motion: 'reduce',
    ready: onBoard,
    act: click('.tl-switch .tl-seg', 'Timeline'),
    then: `!!document.querySelector('[data-testid="timeline"] .tl-row') && ${text('Water the tomatoes')}`,
    final: `document.querySelector('.tl-switch .tl-seg.on')?.textContent === 'Timeline' && document.querySelector('.tl-filter .tl-seg.on')?.textContent === 'Status changes' && !document.querySelector('.tl-bot')`,
  }),
  shot('board-timeline-empty-phone', "A bot with no card changes yet: its Timeline says in one sentence what will show there (phone)", 'board', {
    path: '/bot/helperbot/board', size: [390, 844], motion: 'reduce',
    // helperbot has changes on this machine; a bot that has none is shown by answering its feed with none.
    answer: { '**/api/bot/helperbot/board/feed*': { bot: 'helperbot', events: [] } },
    ready: onBoard,
    act: click('.tl-switch .tl-seg', 'Timeline'),
    then: `!!document.querySelector('[data-testid="timeline-empty"]')`,
    final: `!document.querySelector('.tl-row') && !document.querySelector('.tl-filter')`,
  }),
  shot('board-timeline-desktop', "Activity's Work view on a computer: the same list at a comfortable width (desktop)", 'board', {
    path: '/activity', size: [1280, 800], motion: 'reduce',
    ready: `${drawn} && !!document.querySelector('[data-testid="timeline"] .tl-row') && ${text('The soil sensors reported low batteries tonight.')}`,
    final: `document.querySelectorAll('.tl-row').length >= 5`,
  }),
]
