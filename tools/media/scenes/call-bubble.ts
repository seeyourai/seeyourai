// The floating call bubble (call-bubble.ts, CallBubble.tsx): a Live call goes on while the owner is on
// another agent page; the bubble shows the agent's picture and how long the call has gone, and hangs up.
// Invented data only (helperbot, on the example machine).

import type { Page } from 'playwright-core'
import { MIC_STANDIN, pair, tapCall, until, type Scene } from '../scene-kit.ts'

const BOT = 'helperbot'
const START = 15_000
const LIVE_NOISE = 25_000
const chatReady = `document.body.innerText.includes('pick up the parcel') && !!document.querySelector('.chat-composer .chat-mic:not([disabled])')`
const LISTENING = `document.querySelector('[data-testid="call-in-chat"]')?.textContent.includes('Listening')`
const BUBBLE = `document.querySelector('[data-call-bubble]')`

/** Start the call on Talk, then move to the agent's own page without ending it. */
const callThenLeave = async (page: Page) => {
  await page.clock.pauseAt((page as Page & { pausedAt: number }).pausedAt + START)
  await tapCall(page)
  await until(page, LISTENING, true, 'the call listening')
  await page.evaluate(b => { history.pushState({}, '', `/bot/${b}`); dispatchEvent(new PopStateEvent('popstate')) }, BOT)
}

/** The bubble is on screen and clear of the composer. */
const clear = `(() => {
  const b = ${BUBBLE}?.getBoundingClientRect(), c = document.querySelector('.chat-composer')?.getBoundingClientRect()
  return !!b && b.width > 0 && b.right <= innerWidth && b.top >= 0 && (!c || b.bottom <= c.top)
})()`

export const scenes: Scene[] = pair('call-bubble', 'A call on while on the agent page: a floating bubble with its picture, the time, and hang up', 'bots', {
  motion: 'reduce', clock: 'paused', path: `/talk?bot=${BOT}`, ready: chatReady, init: MIC_STANDIN,
  act: callThenLeave,
  then: `!!${BUBBLE} && !!document.querySelector('.chat-composer') && !document.querySelector('[data-testid="call-in-chat"]')`,
  maxChanged: LIVE_NOISE, shootAt: 40_000,
  final: clear,
})
