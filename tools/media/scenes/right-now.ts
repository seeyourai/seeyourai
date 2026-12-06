// "Right now" on a bot's Chat tab (components/RightNow.tsx): on a phone, one line above the chat that
// leads to the Board; on a wide screen, a panel beside the chat (open, and folded to its rail); and with
// a canvas up, the canvas on the right and the line back above the chat. helperbot on the board machine
// (stages.ts `board`): two cards in progress, nine queued, one finished today.

import { COMPOSER_NOISE, shot, text, type Scene } from '../scene-kit.ts'

const drawn = `!!document.querySelector('.app') && !/Loading|Inspecting|Looking…/.test(document.body.innerText)`
const line = `!!document.querySelector('[data-testid="right-now-line"]') && !!document.querySelector('.chat-scroll')`
const panelOpen = `!!document.querySelector('[data-testid="right-now"][data-collapsed="false"]') && !!document.querySelector('[data-testid="right-now-next"]') && !!document.querySelector('.chat-scroll')`
/** The panel's sub-agent count is the fleet's (GET /api/fleet), which reads live sessions this machine does not have: answered here. */
const twoHelpers = { '**/api/fleet': { bots: [{ bot: 'helperbot', running: true, channels: [], activeAgents: 2 }], peers: [] } }
const WIDE: [number, number] = [1440, 900]

export const scenes: Scene[] = [
  shot('right-now-line-phone', "A bot's Chat on a phone: one line above the chat says what it is working on and how many are queued, and opens the Board", 'board', {
    path: '/bot/helperbot', size: [390, 844], motion: 'reduce', maxChanged: COMPOSER_NOISE,
    ready: `${drawn} && ${line} && ${text('9 queued')}`,
    final: `!document.querySelector('[data-testid="right-now"]') && !document.querySelector('[data-testid="work-summary"]') && document.querySelector('[data-testid="right-now-line"]').getAttribute('href') === '/bot/helperbot/board'`,
  }),
  // A long queue is still one line: the chat keeps the screen.
  shot('right-now-long-queue-phone', "A bot with a long queue on a phone: still one line above the chat, and the chat has the screen", 'long-queue', {
    path: '/bot/researchbot', size: [390, 844], motion: 'reduce', maxChanged: COMPOSER_NOISE,
    ready: `${drawn} && ${line} && ${text('18 queued')}`,
    final: `document.querySelector('.chat-scroll').getBoundingClientRect().height >= 844 * 0.6 - 1`,
  }),
  shot('right-now-desktop', "A bot's Chat on a wide screen with Right now beside it: the cards it is working on, helpers running, what it finished today and what is next", 'board', {
    path: '/bot/helperbot', size: WIDE, motion: 'reduce', maxChanged: COMPOSER_NOISE, answer: twoHelpers,
    ready: `${drawn} && ${panelOpen} && !!document.querySelector('[data-testid="right-now-running"]') && ${text('started 12 min ago')}`,
    final: `!document.querySelector('[data-testid="right-now-line"]') && document.querySelectorAll('[data-testid="right-now-working"] [data-testid="right-now-card"]').length === 2 && document.querySelectorAll('[data-testid="right-now-next"] [data-testid="right-now-card"]').length === 3`,
  }),
  shot('right-now-collapsed-desktop', 'Right now folded away: a thin rail with the button that opens it, and the chat takes the width', 'board', {
    path: '/bot/helperbot', size: WIDE, motion: 'reduce', maxChanged: COMPOSER_NOISE, storage: { 'sya:right-now': 'closed' },
    ready: `${drawn} && !!document.querySelector('[data-testid="right-now"][data-collapsed="true"]') && !!document.querySelector('.chat-scroll')`,
    final: `document.querySelector('[data-testid="right-now-toggle"]').getAttribute('aria-expanded') === 'false' && !document.querySelector('[data-testid="right-now-line"]')`,
  }),
  shot('right-now-canvas-desktop', 'With a canvas up, the canvas takes the right side and Right now goes back to its one line above the chat (wide screen)', 'canvas-view', {
    path: '/bot/helperbot', size: WIDE, motion: 'reduce', clock: 'paused', maxChanged: COMPOSER_NOISE,
    ready: `${drawn} && !!document.querySelector('.canvas-pane iframe') && ${line}`,
    final: `!document.querySelector('[data-testid="right-now"]')`,
  }),
]
