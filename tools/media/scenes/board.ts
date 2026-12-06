// A card opened from its link (stages.ts `board`): a task the bot needs the person for opens on
// its own page address, with what is asked on top of the form.

import { shot, type Scene } from '../scene-kit.ts'

const drawn = `!!document.querySelector('.app') && !/Loading|Inspecting|Looking…/.test(document.body.innerText)`

export const scenes: Scene[] = [
  shot('board-card-phone', "A task for you, opened from Home's \"Waiting on you\": what is asked, above its form (phone)", 'board', {
    path: '/bot/helperbot/board?task=task-3', size: [390, 844], motion: 'reduce',
    ready: `${drawn} && !!document.querySelector('[data-testid="board-sheet"] [data-testid="board-ask"]') && document.body.innerText.includes('Which one should I book?')`,
    final: `new URLSearchParams(location.search).get('task') === 'task-3'`,
  }),
]
