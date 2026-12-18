// One block per turn (stages/chat-turns.ts, src/ui/chat-turns.ts): the agent's answer carries its state
// and what it made. Working (a live dot, the clock, the latest action), Done (the answer, then "Made in
// this turn") and Stopped (the reason in the error colour), on a phone; Done on a desktop too. The
// earlier quick answer stays a plain bubble. The bot's busy word is the bot list's, answered here.

import { COMPOSER_NOISE, shot, type Scene, tabOpen } from '../scene-kit.ts'

const base = { motion: 'reduce', clock: 'fixed', maxChanged: COMPOSER_NOISE, path: '/bot/helperbot', size: [360, 800] as [number, number] } as const
const drawn = `${tabOpen('Chat')} && document.body.innerText.includes('planting plan for the two raised beds')`
const bot = (extra: object) => ({ bots: [{ bot: 'helperbot', channels: ['web'], channelStates: [{ name: 'web', health: 'connected' }], running: true, ...extra }] })
const block = (state: string) => `!!document.querySelector('[data-testid="chat-turn"][data-state="${state}"]')`
const pictures = `[...document.querySelectorAll('[data-testid="chat-turn"] img')].every(i => i.complete && i.naturalWidth > 0)`

export const scenes: Scene[] = [
  shot('chat-turn-working-phone', 'One block per turn, working: "Working for 3 min" with a live dot and the latest action (phone)', 'chat-turns-working', {
    ...base, ready: drawn,
    answer: { '**/api/bots': bot({ working: true }) },
    then: block('working'),
  }),
  shot('chat-turn-done-phone', 'One block per turn, done: "Done in 6 min", the answer, then a picture, a file and a pull request it made (phone)', 'chat-turns', {
    ...base, size: [360, 1000], ready: drawn,
    answer: { '**/api/bots': bot({}) },
    then: `${block('done')} && ${pictures}`,
  }),
  shot('chat-turn-stopped-phone', 'One block per turn, stopped: "Stopped after 4 min" and why, in the error colour (phone)', 'chat-turns-stopped', {
    ...base, ready: drawn,
    answer: { '**/api/bots': bot({}) },
    then: block('stopped'),
  }),
  shot('chat-turn-stopped-elsewhere-phone', 'One block per turn, stopped on another device: "Stopped by you after 4 min" from the computer\'s note, no press here (phone)', 'chat-turns-stopped-elsewhere', {
    ...base, ready: drawn,
    answer: { '**/api/bots': bot({}) },
    then: `${block('stopped')} && document.body.innerText.includes('Stopped by you')`,
  }),
  shot('chat-turn-lost-phone', 'One block per turn, the session ended mid-turn: "Stopped after 4 min" and why (phone)', 'chat-turns-lost', {
    ...base, ready: drawn,
    answer: { '**/api/bots': bot({}) },
    then: `${block('stopped')} && document.body.innerText.includes('Its session ended')`,
  }),
  shot('chat-turn-open-idle-phone', 'One block per turn, still running by the computer\'s note while the agent looks idle: "Last active 5 min ago", never Done (phone)', 'chat-turns-open', {
    ...base, ready: drawn,
    answer: { '**/api/bots': bot({}) },
    then: block('last-active'),
  }),
  shot('chat-turn-done-desktop', 'One block per turn, done, on a desktop', 'chat-turns', {
    ...base, size: [1280, 800], ready: drawn,
    answer: { '**/api/bots': bot({}) },
    then: `${block('done')} && ${pictures}`,
  }),
]
