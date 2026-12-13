// An agent's Rules tab (stage `rules`, helperbot): what it may do, asks first and never does, in three groups, each item
// with where it comes from (permission setting, access list, instructions). Invented rules. Not rendered yet.

import { pair, type Scene } from '../scene-kit.ts'

const ready = `!!document.querySelector('[data-testid="bot-rules"]') && document.querySelectorAll('[data-testid="rule"]').length >= 8 && !/Loading|Inspecting/.test(document.body.innerText)`

export const scenes: Scene[] = [
  ...pair('bot-rules', "An agent's Rules tab: May do, Asks first and Never, each rule with its source (Permission setting, Access list, Instructions); the permission and access ones have a button to change them, the instructions' link to the editor", 'rules', {
    path: '/bot/helperbot/rules',
    motion: 'reduce',
    clock: 'paused',
    maxChanged: 1000,
    ready,
  }),
]
