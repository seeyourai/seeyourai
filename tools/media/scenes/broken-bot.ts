// A bot page's help banner, one bot per case, each on a desktop and on a phone
// (stages/broken-bot.ts). All bot pages open on Chat, with the talk orb: the clock is paused.

import { COMPOSER_NOISE, pair, type Scene } from '../scene-kit.ts'

const drawn = `!!document.querySelector('.app') && !/Loading|Inspecting|Looking…/.test(document.body.innerText)`
/** A bot page has drawn, with its help banner of that kind. */
const helps = (kind: string) => `${drawn} && !!document.querySelector('.bot-tab.on') && document.querySelector('[data-testid="bot-help"]')?.getAttribute('data-kind') === ${JSON.stringify(kind)}`
const page = { motion: 'reduce', clock: 'paused', maxChanged: COMPOSER_NOISE } as const

export const scenes: Scene[] = [
  ...pair('broken-bot-crash-loop', 'A bot that keeps crashing: what it last said, and what to do', 'broken-bot', { ...page, path: '/bot/loopbot', ready: helps('crash-loop') }),
  ...pair('broken-bot-not-signed-in', 'A bot not signed in to Claude', 'broken-bot', { ...page, path: '/bot/signinbot', ready: helps('login') }),
  ...pair('broken-bot-channel-down', "A bot whose Telegram isn't connected", 'broken-bot', { ...page, path: '/bot/homebot', ready: helps('channel') }),
  ...pair('broken-bot-stopped', 'A stopped bot', 'broken-bot', { ...page, path: '/bot/sleepbot', ready: helps('stopped') }),
  // Fine: one line above the tabs, no banner.
  ...pair('broken-bot-healthy', 'A healthy bot: no banner', 'broken-bot', {
    ...page, path: '/bot/helperbot',
    ready: `${drawn} && !!document.querySelector('[data-testid="bot-banner"] .bot-tag') && !document.querySelector('[data-testid="bot-help"]') && document.body.innerText.includes('pick up the parcel')`,
  }),
]
