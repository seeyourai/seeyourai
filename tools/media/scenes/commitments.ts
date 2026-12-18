// Commitments on the Board (docs/design/commitments-and-goals.md, part 1; stages.ts `commitments`): helperbot's cards
// for what the owner said they would do, and what helperbot promised, each with its due date in plain words. One is due
// Friday, one is three days overdue (in the warning tone), one helperbot owes; and a commitment's own page, with
// Done, Later and Drop. And Home's "You said you'd…" line (stage `commitments-home`).

import { pair, shot, type Scene } from '../scene-kit.ts'

const drawn = `!!document.querySelector('.app') && !/Loading|Inspecting|Looking…/.test(document.body.innerText)`
const onBoard = `${drawn} && !!document.querySelector('[data-testid="board-sort"]') && document.querySelectorAll('[data-testid="due-chip"]').length === 3`
const words = `['due Friday', '3 days overdue', 'due Monday'].every(w => [...document.querySelectorAll('[data-testid="due-chip"]')].some(c => c.textContent === w)) && document.querySelectorAll('[data-testid="due-chip"][data-overdue="yes"]').length === 1
  && !document.querySelector('[data-testid="needs-you-chip"]') && [...document.querySelectorAll('[data-who="human"]')].length === 2 && [...document.querySelectorAll('[data-who="human"]')].every(c => c.getAttribute('data-quiet') === 'yes' && c.textContent === 'you')`

const onHome = `${drawn} && !!document.querySelector('[data-testid="said-youd"]') && !!document.querySelector('[data-testid="waiting-on-you"]')`
const homeWords = `[...document.querySelectorAll('[data-testid="said-item"]')].length === 3 && document.querySelector('[data-testid="said-more"]')?.textContent === 'Show 2 more'
  && document.querySelectorAll('[data-testid="said-youd"] [data-testid="due-chip"][data-overdue="yes"]').length === 1 && document.querySelector('[data-testid="said-asked"]')?.textContent === 'asked Sunday'
  && document.querySelector('[data-testid="waiting-on-you"] [data-testid="disclosure-count"]')?.textContent === '1'`

export const scenes: Scene[] = [
  ...pair('commitments-home', "Home's \"You said you'd…\" line: the three soonest things the owner said they would do, the overdue renewal first (asked Sunday), due tomorrow and Friday, and a \"Show 2 more\" button; the one ordinary card for the owner stays under Waiting on you, which commitments never join", 'commitments-home', {
    path: '/', motion: 'reduce', storage: { 'sya:home-view': 'list' }, ready: onHome, final: homeWords,
  }),
  ...pair('commitments-board', "An agent's Board with three commitments: the owner's electrician booking due Friday, a renewal 3 days overdue (warning tone), each with a quiet \"you\" chip (never \"needs input\"), and a permit form the agent promised, due Monday", 'commitments', {
    path: '/bot/helperbot/board', motion: 'reduce', ready: onBoard, final: words,
  }),
  shot('commitment-card-phone', "A commitment's page: due Friday, the owner's words quoted with where they were said, and Done, Later and Drop (phone)", 'commitments', {
    path: '/bot/helperbot/task/HELP-1', size: [390, 844], motion: 'reduce',
    ready: `${drawn} && !!document.querySelector('[data-testid="commitment-actions"]')`,
    final: `document.querySelector('[data-testid="due-chip"]')?.textContent === 'due Friday' && ['Done', 'Later', 'Drop'].every(b => [...document.querySelectorAll('[data-testid="commitment-actions"] button')].some(x => x.textContent === b))`,
  }),
]
