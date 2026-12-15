// A bot page's help banner, one bot per case, each on a desktop and on a phone
// (stages/broken-bot.ts). All bot pages open on Chat, with the talk orb: the clock is paused.

import { COMPOSER_NOISE, pair, type Scene, tabOpen } from '../scene-kit.ts'

const drawn = `!!document.querySelector('.app') && !/Loading|Inspecting|Looking…/.test(document.body.innerText)`
/** A bot page has drawn, with its help banner of that kind. */
const helps = (kind: string) => `${drawn} && ${tabOpen()} && document.querySelector('[data-testid="bot-help"]')?.getAttribute('data-kind') === ${JSON.stringify(kind)}`
const page = { motion: 'reduce', clock: 'paused', maxChanged: COMPOSER_NOISE } as const

export const scenes: Scene[] = [
  ...pair('broken-bot-crash-loop', 'An agent that keeps crashing: what it last said, and what to do', 'broken-bot', { ...page, path: '/bot/loopbot', ready: helps('crash-loop') }),
  ...pair('broken-bot-not-signed-in', 'An agent not signed in to Claude', 'broken-bot', { ...page, path: '/bot/signinbot', ready: helps('login') }),
  ...pair('broken-bot-channel-down', "An agent whose Telegram isn't connected", 'broken-bot', { ...page, path: '/bot/homebot', ready: helps('channel') }),
  // Out of its plan: a warning, not an error. It clears by itself at the reset; the button goes to Usage.
  ...pair('broken-bot-plan-limit', 'An agent out of its Claude plan until the reset: a "plan limit" banner that clears on its own, with a link to Usage', 'broken-bot', {
    ...page, path: '/bot/helperbot', ready: `${drawn} && ${tabOpen()} && document.body.innerText.includes('Out of its Claude plan until 3:00 PM')`,
    answer: { '**/api/bot/helperbot/state': { bot: 'helperbot', state: 'stuck', stuck: 'usage-limit', detail: 'Out of its Claude plan until 3:00 PM. Messages and schedules may fail until then.', fix: { text: 'This clears on its own. See Usage for plan limits.' }, channels: [{ name: 'web', health: 'connected' }] } },
  }),
  ...pair('broken-bot-stopped', 'A stopped agent', 'broken-bot', { ...page, path: '/bot/sleepbot', ready: helps('stopped') }),
  // Disabled on purpose: declared and kept, nothing starts it. Its own banner, with Enable (not Start).
  ...pair('broken-bot-disabled', 'A disabled agent: a Disabled banner saying nothing starts it, with an Enable button', 'broken-bot', {
    ...page, path: '/bot/sleepbot', ready: `${drawn} && ${tabOpen()} && !!document.querySelector('[data-testid="bot-disabled"]') && !!document.querySelector('[data-testid="enable-bot"]')`,
    answer: { '**/api/bot/sleepbot/state': { bot: 'sleepbot', state: 'stopped', disabled: true, detail: 'Disabled: nothing starts it, not a message, mail or a schedule. Enable it to use it again.', channels: [] } },
  }),
  // Fine: one line above the tabs, no banner.
  ...pair('broken-bot-healthy', 'A healthy agent: no banner', 'broken-bot', {
    ...page, path: '/bot/helperbot',
    ready: `${drawn} && !!document.querySelector('[data-testid="bot-title"] [data-testid="bot-picture-status"]') && !document.querySelector('[data-testid="bot-help"]') && document.body.innerText.includes('pick up the parcel')`,
  }),
]
