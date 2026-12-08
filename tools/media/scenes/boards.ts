// The Boards page (stages.ts `boards`): the shared board and a board of its own, with prefix, card counts and bots;
// the New board form; which board each bot works on. And the New bot form's Board choice.

import { shot, type Scene } from '../scene-kit.ts'

const drawn = `!!document.querySelector('[data-testid=boards-view]') && !!document.querySelector('[data-testid=board-garden]') && !!document.querySelector('[data-testid=choice-gardenbot]')`

export const scenes: Scene[] = [
  shot('boards-phone', 'The Boards page on a phone: the shared board and the garden board with prefixes, card counts and bots, the New board form, and which board each bot works on', 'boards', {
    path: '/boards', size: [390, 1300], scale: 2, motion: 'reduce', clock: 'paused', maxChanged: 1000, ready: drawn, trim: true,
  }),
  shot('boards-desktop', 'The Boards page on a wide screen', 'boards', {
    path: '/boards', size: [1280, 900], motion: 'reduce', clock: 'paused', maxChanged: 1000, ready: drawn, trim: true,
  }),
  shot('new-bot-board-phone', 'The New bot form on a phone: the Its board choice, Shared (default) chosen', 'new-bot-signed-in', {
    path: '/new', size: [390, 1900], motion: 'reduce', ready: `!!document.querySelector('[role=radiogroup][aria-label="Its board"]')`, clip: '[role=radiogroup][aria-label="Its board"]',
  }),
]
