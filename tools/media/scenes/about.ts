// An agent's About tab (stage `about`, helperbot): one-line description, ## Purpose,
// ## Personality, and the full AGENTS.md editor.

import { pair, type Scene } from '../scene-kit.ts'

const ready = `!!document.querySelector('[data-testid="bot-about"]') && !!document.querySelector('[data-testid="about-instructions-input"]') && !/Loading|Inspecting/.test(document.body.innerText)`

export const scenes: Scene[] = [
  ...pair('bot-about', "An agent's About tab: one-line description under its name, Purpose and Personality editors, and its full AGENTS.md", 'about', {
    path: '/bot/helperbot/about',
    motion: 'reduce',
    clock: 'paused',
    maxChanged: 1000,
    ready,
  }),
]
