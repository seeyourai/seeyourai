// The Board tab (stages.ts `board`): a bot's lanes as the Queue (the order the work is done in, its
// first lane numbered), with the sort control and each card's dates; the same in Priority order; and
// a card's own page (the description rendered, criteria, the card's feed, the Status picker); and the
// Timeline: Activity's Tasks view (the page's default) on its Status changes, a status row opened to its
// details, one bot's on its Board tab, and a bot with nothing yet.

import { shot, text, type Scene } from '../scene-kit.ts'

const drawn = `!!document.querySelector('.app') && !/Loading|Inspecting|Looking…/.test(document.body.innerText)`
/** Home has drawn its two folded sections. */
/** Home's Board view has drawn its cards. */
const homeBoard = `${drawn} && !!document.querySelector('[data-testid="home-board"]') && document.querySelectorAll('[data-testid="card-bot"]').length >= 8 && document.body.innerText.includes('Choose the release date')`
const homeDrawn = `${drawn} && !!document.querySelector('[data-testid="waiting-on-you"] button') && !!document.querySelector('[data-testid="queued-fold"] button')`
/** The board has drawn its lanes and the control that orders them. */
const onBoard = `${drawn} && !!document.querySelector('[data-testid="board-sort"]') && document.body.innerText.includes('Pick the plumber')`

const timeline = `!!document.querySelector('[data-testid="timeline"] .tl-row')`
const selected = (label: string) => `document.querySelector('[role="tab"][aria-selected="true"]')?.textContent === ${JSON.stringify(label)}`
const fits = `document.documentElement.scrollWidth === document.documentElement.clientWidth &&
  [...document.querySelectorAll('[role="tablist"], .tl-row, [role="tabpanel"]:not([hidden])')].every(e => {
    const { left, right } = e.getBoundingClientRect()
    return left >= 0 && right <= document.documentElement.clientWidth
  })`
const agentOnly = `${timeline} && !document.querySelector('.tl-bot') &&
  [...document.querySelectorAll('.tl-row a')].every(a => a.pathname.startsWith('/bot/helperbot/task/'))`

export const scenes: Scene[] = [
  // The Queue, the default: To Do numbered in the order the work is done; each card has its priority
  // badge and its dates. On a phone the lanes swipe, so it shows the To Do lane; the whole page of a computer is taken, with
  // the Done lane scrolled to its end, where the 10th card is and "Show all 13" is.
  shot('board-phone', "An agent's Board as the Queue: the sort control, the first lane numbered in the order of the work, each card's priority badge and dates (phone)", 'board', {
    path: '/bot/helperbot/board', size: [390, 844], motion: 'reduce', ready: onBoard,
    final: `document.querySelector('[data-testid="board-sort"] b')?.textContent === 'Queue' && !!document.querySelector('[data-testid="card-position"]')`,
  }),
  shot('dim-board-phone', "An agent's Board in the Dim theme (phone)", 'board', {
    path: '/bot/helperbot/board', size: [390, 844], motion: 'reduce', storage: { 'sya:theme': 'dim' }, ready: onBoard,
    final: `document.querySelector('[data-testid="board-sort"] b')?.textContent === 'Queue' && !!document.querySelector('[data-testid="card-position"]')`,
  }),
  shot('light-board-phone', "An agent's Board in the light theme (phone)", 'board', {
    path: '/bot/helperbot/board', size: [390, 844], motion: 'reduce', storage: { 'sya:theme': 'light' }, ready: onBoard,
    final: `document.querySelector('[data-testid="board-sort"] b')?.textContent === 'Queue' && !!document.querySelector('[data-testid="card-position"]')`,
  }),
  shot('light-board-desktop', "An agent's Board in the light theme (desktop)", 'board', {
    path: '/bot/helperbot/board', size: [1280, 800], motion: 'reduce', storage: { 'sya:theme': 'light' }, ready: onBoard,
    final: `document.querySelector('[data-testid="board-sort"] b')?.textContent === 'Queue'`,
  }),
  // A card held by a finger: long-pressed, lifted (the copy under the finger, the place it would land marked by a line).
  // The touch is sent as a real one (Chrome's own input), and the scene ends with the finger still down.
  shot('board-touch-drag-phone', "The Board on a phone with a card lifted by a long press and dragged up the Queue: the card under the finger, the line where it would land (phone)", 'board', {
    path: '/bot/helperbot/board', size: [390, 844], motion: 'reduce', clock: 'running', ready: onBoard,
    act: async page => {
      await page.evaluate(() => { document.querySelector('[data-testid="board-lanes"]')!.scrollIntoView({ block: 'start' }) })
      const cards = page.locator('[data-lane="To Do"] [data-task]')
      const from = (await cards.nth(2).boundingBox())!
      const to = (await cards.nth(0).boundingBox())!
      const cdp = await page.context().newCDPSession(page)
      const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x: number, y: number) =>
        cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] })
      const x = from.x + 40, y = from.y + from.height - 12 // held by its lower edge
      await touch('touchStart', x, y)
      await page.waitForSelector('[data-testid="touch-ghost"]') // the long press lifted it
      for (let i = 1; i <= 8; i++) await touch('touchMove', x + 10, y + ((to.y + to.height + 6 - y) * i) / 8)
    },
    then: `!!document.querySelector('[data-testid="touch-ghost"]') && !!document.querySelector('[data-lane="To Do"] .bg-brand')`,
    final: `document.querySelectorAll('[data-testid="touch-ghost"]').length === 1 && document.querySelectorAll('[data-lane="To Do"] [data-task].opacity-40').length === 1`,
  }),
  // Ideas: noted by the bot, not accepted yet; each has an Accept button, and accepted it goes last in the queue.
  shot('board-ideas-phone', "The Board's Ideas: two noted ideas, each with an Accept button, under the lanes (phone)", 'board', {
    path: '/bot/helperbot/board', size: [390, 844], motion: 'reduce', clip: '[data-testid="board-ideas"]', ready: `${onBoard} && document.body.innerText.includes('Put a rain sensor')`,
    final: `document.querySelectorAll('[data-testid="board-ideas"] button[aria-label^="Accept"]').length === 2`,
  }),
  shot('board-desktop', "An agent's Board as the Queue, and a Done lane that shows its newest 10 (desktop)", 'board', {
    path: '/bot/helperbot/board', size: [1280, 800], motion: 'reduce', fullPage: true, ready: `${onBoard} && document.body.innerText.includes('Show all 13') && !!document.querySelector('[data-testid="work-queue-fold"]')`,
    act: `document.querySelector('[data-lane="Done"] [data-testid="lane-cards"]').scrollTop = 1e6`,
    then: `document.querySelector('[data-lane="Done"] [data-testid="lane-cards"]').scrollTop > 100`,
    final: `document.querySelector('[data-testid="board-sort"] b')?.textContent === 'Queue' && !!document.querySelector('[data-testid="card-position"]')`,
  }),
  // The same board with Priority chosen: what is for you first, then high to low; no numbers.
  shot('board-priority-phone', 'The Board with Priority chosen: the sort control and the cards for you first, then by priority (phone)', 'board', {
    path: '/bot/helperbot/board', size: [390, 844], motion: 'reduce', storage: { 'sya:board-sort': 'priority' },
    ready: onBoard,
    final: `document.querySelector('[data-testid="board-sort"] b')?.textContent === 'Priority' && !document.querySelector('[data-testid="card-position"]')`,
  }),
  // A card's own page: read first, the properties right under the title, the description rendered,
  // criteria to tick, the card's feed newest first, and a field to leave a note.
  shot('task-page-phone', "A card's page: title, the properties under it, the description rendered, acceptance criteria and the card's feed (phone)", 'board', {
    path: '/bot/helperbot/task/task-3', size: [390, 1560], motion: 'reduce',
    ready: `${drawn} && !!document.querySelector('[data-testid="task-page"]') && !!document.querySelector('[data-testid="task-feed"] .tl-row') && ${text('The second quote includes the new washer.')}`,
    final: `document.querySelectorAll('[data-testid="task-criteria"] input[type=checkbox]').length === 3 && !!document.querySelector('[data-testid="task-description"] strong')`,
  }),
  // The two ways to reach the bot from a card: Message (chat, not saved on the card) is the open one; after a message goes, the conversation about the card is under the box.
  shot('task-message-phone', "A card's page: the choice between Message the agent and Add a note, a message just sent, and the conversation about this card under the box with the way to the whole chat (phone)", 'board', {
    path: '/bot/researchbot/task/task-4', size: [390, 780], motion: 'reduce',
    ready: `${drawn} && !!document.querySelector('[data-testid="task-reach"] textarea')`,
    act: async page => {
      await page.getByRole('textbox', { name: 'Message researchbot about this' }).fill('Go with the fixed one, and tell me when it is booked.')
      await page.getByRole('button', { name: 'Send message' }).click()
      await page.waitForFunction(() => document.querySelectorAll('[data-testid="task-conversation"] li').length >= 3)
      // The tabs at the top of the picture, the whole conversation under them.
      await page.evaluate(() => { document.querySelector('[data-testid="task-reach"]')!.scrollIntoView({ block: 'start' }); window.scrollBy(0, -12) })
    },
    then: `document.querySelectorAll('[data-testid="task-conversation"] li').length >= 3`,
    final: `!!document.querySelector('[data-testid="task-conversation"] a') && ${text('Not saved on this task.')}`,
  }),
  // In the bot's Chat a message sent from a card's page is a chip (card id and title, linking to it) over the text.
  shot('task-chip-chat-phone', "An agent's Chat: a message sent from a card's page shows a chip with the card's id and title over its text, and the agent's answer below (phone)", 'board', {
    path: '/bot/researchbot/chat', size: [390, 1250], motion: 'reduce',
    ready: `${drawn} && !!document.querySelector('[data-testid="task-chip"]')`,
    act: `(() => { const s = document.querySelector('.chat-scroll'); s.scrollTop = s.scrollHeight; s.dispatchEvent(new Event('scroll')) })()`,
    final: `document.querySelector('[data-testid="task-chip"]')?.getAttribute('href') === '/bot/researchbot/task/task-4' && !document.body.innerText.includes('[about')`,
  }),
  // Links on a card: a pull request (named by its number, with its repository under it) and a plain page by its name, each opening in a new tab.
  shot('task-links-phone', "A card's page with two links: the Links box right under the description, a pull request and a page (phone)", 'board', {
    path: '/bot/helperbot/task/task-2', size: [390, 844], motion: 'reduce',
    ready: `${drawn} && !!document.querySelector('[data-testid="task-page"]') && !!document.querySelector('[data-testid="task-links-main"] [data-testid="task-link"]')`,
    final: `document.querySelectorAll('[data-testid="task-links-main"] a[data-testid="task-link"][rel="noopener noreferrer"]').length === 2 && ${text('Pull request #92')}`,
  }),
  shot('task-links-desktop', "A card's page with two links: the Links box under the properties on the right (desktop)", 'board', {
    path: '/bot/helperbot/task/task-2', size: [1280, 800], motion: 'reduce',
    ready: `${drawn} && !!document.querySelector('[data-testid="task-page"]') && !!document.querySelector('[data-testid="task-links-side"] [data-testid="task-link"]')`,
    final: `document.querySelectorAll('[data-testid="task-links-side"] a[data-testid="task-link"]').length === 2 && ${text('example-org/example-repo')}`,
  }),
  // The status picker open: each choice is a row, the card's own marked.
  shot('task-page-status-phone', "A card's page with the Status picker open: the lanes as rows, this card's marked (phone)", 'board', {
    path: '/bot/helperbot/task/task-3', size: [390, 844], motion: 'reduce',
    ready: `${drawn} && !!document.querySelector('[data-testid="task-page"] [data-prop="status"]')`,
    act: `document.querySelector('[data-prop="status"] button[aria-expanded]').click()`,
    then: `!!document.querySelector('[role="listbox"]')`,
    final: `document.querySelectorAll('[role="listbox"] [role="option"]').length === 3`,
  }),
  // Home folded: Waiting on you is one line with its count; each bot's block in Working on now ends with a closed Queued line.
  shot('home-folded-phone', 'Home with Waiting on you folded to one line and each agent\'s Queued folded as the last line of its block: the agent\'s mark and name, Call and Text, its cards, then Queued and its count (phone)', 'board', {
    path: '/', size: [390, 844], motion: 'reduce',
    ready: `${homeDrawn} && !!document.querySelector('[data-testid="work-summary"] a.wq-card') && !!document.querySelector('[data-testid="reach"]')`,
    final: `document.querySelectorAll('[data-testid="queued-fold"] button[aria-expanded="false"]').length >= 2 && document.querySelector('[data-testid="waiting-on-you"] button[aria-expanded="false"]') && !document.querySelector('[data-testid="waiting-bot"]') && !document.querySelector('.wq-numbered')`,
  }),
  // Home with each line a link to its card, and Call and Text beside each bot's name; one bot's Queued tapped open under its cards.
  shot('home-links-phone', 'Home: work in progress, and one agent\'s queue opened as the last line of its block, each line a link to its card, the agent name a link to its page, Call and Text beside it (phone)', 'board', {
    path: '/', size: [390, 1300], motion: 'reduce',
    ready: `${homeDrawn} && !!document.querySelector('[data-testid="work-summary"] a.wq-card') && !!document.querySelector('[data-testid="reach"]')`,
    act: `document.querySelector('[data-testid="queued-fold"] button').click()`,
    then: `!!document.querySelector('.wq-numbered')`,
    final: `document.querySelectorAll('[data-testid="work-summary"] a.wq-card').length >= 6 && document.querySelector('[data-testid="queued-fold"] button').getAttribute('aria-expanded') === 'true'`,
  }),
  // The same on a desktop: Waiting on you tapped open, as one block per bot, above Working on now; each Queued stays folded.
  shot('home-waiting-desktop', 'Home: waiting on you opened, one block per agent, the most urgent first, above what each agent is working on, each with its folded Queued line (desktop)', 'board', {
    path: '/', size: [1280, 800], motion: 'reduce', fullPage: true,
    ready: `${homeDrawn} && !!document.querySelector('[data-testid="work-summary"] a.wq-card')`,
    act: `document.querySelector('[data-testid="waiting-on-you"] button').click()`,
    then: `document.querySelectorAll('[data-testid="waiting-bot"]').length === 2`,
    final: `document.querySelectorAll('[data-testid="waiting-bot"]').length === 2 && !document.querySelector('.wq-numbered')`,
  }),
  // Home's Board view (the choice is remembered on the device): one board for every bot, Now, Queue and Done, a bot's picture and name on each card.
  shot('home-board-phone', 'Home as a board: the List and Board switch, the agent chips, and the Now lane first, each card with its agent and the ones waiting on you outlined; the other lanes swipe in beside it (phone)', 'board', {
    path: '/', size: [390, 844], motion: 'reduce', storage: { 'sya:home-view': 'board' },
    ready: homeBoard,
    final: `document.querySelectorAll('[data-testid="home-board"] [data-waiting="yes"]').length >= 3 && !document.querySelector('[data-testid="waiting-on-you"]') && !document.querySelector('[data-testid="work-summary"]')`,
  }),
  shot('home-board-desktop', 'Home as a board on a wide screen: Now, Queue and Done side by side across every agent, cards waiting on you first in their lanes, codebot on another computer marked as such, the Done lane cut with Show more (desktop)', 'board', {
    path: '/', size: [1280, 900], motion: 'reduce', storage: { 'sya:home-view': 'board' },
    ready: homeBoard,
    final: `document.querySelectorAll('[data-testid="home-board-lanes"] > section').length === 3 && !!document.body.innerText.match(/Show \\d+ more/) && document.body.innerText.includes('on demo-mac')`,
  }),
  shot('home-board-one-bot-phone', 'Home as a board narrowed to one agent with its chip: only its cards, the chip row still there to go back to All (phone)', 'board', {
    path: '/', size: [390, 844], motion: 'reduce', storage: { 'sya:home-view': 'board' },
    ready: homeBoard,
    act: `[...document.querySelectorAll('[data-testid="board-bots"] button')].find(b => b.getAttribute('aria-label').startsWith('Research')).click()`,
    then: `document.querySelectorAll('[data-testid="card-bot"]').length > 0`,
    final: `[...document.querySelectorAll('[data-testid="card-bot"] b')].every(b => b.textContent === 'Research') && document.querySelector('[data-testid="board-bots"] button[aria-pressed="true"]')?.getAttribute('aria-label').startsWith('Research')`,
  }),
  // Activity opens on Tasks and its Status changes: the lines that tell where things stand, newest first,
  // by day, the card's title a link, the reason under the line it was given for. A row that has more to show has a Details button.
  shot('board-timeline-phone', "Activity opens on Tasks, showing Status changes: every agent's card moves, newest first, a reason under the line it was given for (phone)", 'board', {
    path: '/activity', size: [390, 844], motion: 'reduce',
    ready: `${drawn} && !!document.querySelector('[data-testid="timeline"] .tl-row') && ${text('The soil sensors reported low batteries tonight.')}`,
    final: `${selected('Tasks')} && ${fits} && [...document.querySelectorAll('.tl-row')].every(r => r.dataset.kind === 'status' && r.querySelector('.tl-bot'))
      && new Set([...document.querySelectorAll('.tl-bot')].map(b => b.textContent)).size >= 2
      && !!document.querySelector('.tl-expand[aria-expanded="false"]') && !!document.querySelector('.tl-row time[datetime][title]')`,
  }),
  // Tapping Details on a status row shows the card's other lines since its last status change, in time order.
  shot('board-timeline-expanded-phone', 'A status row opened with Details: the note made on that card before it was started, in the smaller line (phone)', 'board', {
    path: '/activity', size: [390, 844], motion: 'reduce',
    ready: `${drawn} && !!document.querySelector('[data-testid="timeline"] .tl-expand') && ${text('The soil sensors reported low batteries tonight.')}`,
    act: `document.querySelector('.tl-expand').click()`,
    then: `!!document.querySelector('.tl-details .tl-row') && ${text('An 8 pack is cheaper than two singles.')}`,
    final: `document.querySelector('.tl-expand')?.getAttribute('aria-expanded') === 'true' && document.querySelectorAll('.tl-details .tl-row').length >= 1`,
  }),
  shot('agent-activity-tasks-phone', "An agent's Activity opens on Tasks, after visiting Messages and going back (phone)", 'board', {
    path: '/bot/helperbot/activity', size: [390, 844], motion: 'reduce',
    ready: `${agentOnly} && ${selected('Tasks')}`,
    act: async page => {
      await page.getByRole('tab', { name: 'Messages', exact: true }).click()
      await page.waitForURL('**/bot/helperbot/activity?view=messages')
      await page.waitForFunction(`${selected('Messages')} && ${fits} && !document.querySelector('[data-testid="timeline"]')`)
      await page.goBack()
      await page.evaluate(`document.activeElement?.blur()`)
    },
    then: agentOnly,
    final: `${selected('Tasks')} && ${agentOnly} && ${fits} && location.search === ''`,
  }),
  shot('board-timeline-bot-phone', "An agent's Board Timeline opened from its chat menu (phone)", 'board', {
    path: '/bot/helperbot', size: [390, 844], motion: 'reduce',
    ready: `${drawn} && !!document.querySelector('[data-testid="topbar-bot"] [data-testid="bot-menu-button"]')`,
    act: async page => {
      await page.getByTestId('topbar-bot').getByRole('button', { name: 'Agent menu' }).click()
      await page.getByRole('menuitem', { name: 'Timeline', exact: true }).click()
      await page.waitForURL('**/bot/helperbot/board?view=timeline')
    },
    then: `${agentOnly} && ${text('Water the tomatoes')}`,
    final: `${selected('Timeline')} && ${agentOnly} && ${fits} && !document.querySelector('[data-testid="board-lanes"]')`,
  }),
  shot('board-timeline-empty-phone', "An agent with no card changes yet: its Timeline says in one sentence what will show there (phone)", 'board', {
    path: '/bot/helperbot/board', size: [390, 844], motion: 'reduce',
    // helperbot has changes on this machine; a bot that has none is shown by answering its feed with none.
    answer: { '**/api/bot/helperbot/board/feed*': { bot: 'helperbot', events: [] } },
    ready: onBoard,
    act: async page => { await page.getByRole('tab', { name: 'Timeline', exact: true }).click() },
    then: `!!document.querySelector('[data-testid="timeline-empty"]')`,
    final: `!document.querySelector('.tl-row') && !document.querySelector('.tl-filter')`,
  }),
  shot('board-timeline-desktop', "Activity's Tasks view on a computer: the same list at a comfortable width (desktop)", 'board', {
    path: '/activity', size: [1280, 800], motion: 'reduce',
    ready: `${drawn} && !!document.querySelector('[data-testid="timeline"] .tl-row') && ${text('The soil sensors reported low batteries tonight.')}`,
    final: `document.querySelectorAll('.tl-row').length >= 5`,
  }),
  // What agents learned, among the cards: Activity's Tasks view with invented lines, card changes and learning lines in one
  // time order. Fed by an answer to the feed, so it does not depend on the example machine's own memory.
  ...(['phone', 'desktop'] as const).map(kind => shot(`tasks-learning-${kind}`, `Activity's Tasks view with what agents learned among the card changes: green "Learned:" and "Finished:" lines, a rule the agent saved on its own with its Why, one taken back, a held change with no text, and the nightly dream, each with its Why (${kind})`, 'board', {
    path: '/activity', size: kind === 'phone' ? [390, 844] : [1280, 800], motion: 'reduce',
    answer: { '**/api/board/feed*': { events: [
      { ts: '2026-12-02T14:40:00Z', bot: 'helperbot', id: 'learning-learned-1', title: 'Quote wedding cakes with a 20% deposit.', kind: 'learning', change: 'learned', from: 'owner:/learn', to: 'accepted', text: 'owner', by: 'unknown' },
      { ts: '2026-12-02T14:10:00Z', bot: 'helperbot', id: 'task-7', title: 'Order flour for the week', kind: 'status', from: 'In Progress', to: 'Done', why: 'The supplier confirmed Thursday delivery.', by: 'bot' },
      { ts: '2026-12-02T13:30:00Z', bot: 'researchbot', id: 'learning-auto-2', title: 'Check the oven calendar before confirming a custom cake.', kind: 'learning', change: 'auto', from: 'agent', to: 'accepted', text: 'agent:researchbot', why: 'Two cakes landed in the same oven slot this week.', by: 'unknown' },
      { ts: '2026-12-02T12:45:00Z', bot: 'researchbot', id: 'learning-held-1', title: '', kind: 'learning', change: 'held', by: 'unknown' },
      { ts: '2026-12-02T12:00:00Z', bot: 'helperbot', id: 'learning-auto-1', title: 'Saturday hours are now 7am-2pm.', kind: 'learning', change: 'auto', from: 'dream-owner', to: 'accepted', text: 'web:main#m-1 2026-12-02', by: 'unknown' },
      { ts: '2026-12-02T11:20:00Z', bot: 'helperbot', id: 'task-9', title: 'Print the holiday menu', kind: 'status', from: 'To Do', to: 'In Progress', by: 'bot' },
      { ts: '2026-12-02T10:05:00Z', bot: 'researchbot', id: 'learning-flagged-1', title: 'Closed every Monday in January.', kind: 'learning', change: 'flagged', by: 'unknown' },
      { ts: '2026-12-02T07:00:00Z', bot: 'helperbot', id: 'learning-dream-1', title: 'Read 12 items, kept 2 for review.', kind: 'learning', change: 'dream', by: 'unknown' },
    ] } },
    ready: `${drawn} && document.querySelectorAll('.tl-row[data-kind="learning"]').length === 6`,
    final: `document.querySelectorAll('.tl-row').length === 8 && ${text('Learned on its own:')}`,
  })),
]
