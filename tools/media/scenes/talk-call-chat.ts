// A Live call drawn on the chat (call-in-chat.tsx): the thread and the composer stay, the avatar is a
// circle at the top (or, expanded, a tile), and a pill at the top right hangs up. Invented data only
// (helperbot, on the example machine). The buddy moves with the live microphone, as talk-live does.

import type { Page } from 'playwright-core'
import { MIC_STANDIN, shot, tapCall, until, type Scene } from '../scene-kit.ts'

const BOT = 'helperbot'
const LIVE_NOISE = 25_000
const START = 15_000
const chatReady = `document.body.innerText.includes('pick up the parcel') && !!document.querySelector('.chat-composer .chat-mic:not([disabled])')`
const LISTENING = `document.querySelector('[data-testid="call-in-chat"]')?.textContent.includes('Listening')`
/** Expanded, remembered on this browser before the page loads. */
const TILE = `localStorage.setItem('sya:talk-call-layout', 'tile')`

const startLive = async (page: Page) => {
  await page.clock.pauseAt((page as Page & { pausedAt: number }).pausedAt + START)
  await tapCall(page)
}

/** The composer and End call are both on the screen, and the thread's message is still there. */
const onTheChat = `(() => {
  const c = document.querySelector('.chat-composer')?.getBoundingClientRect()
  const e = document.querySelector('[data-testid="call-hangup"]')?.getBoundingClientRect()
  const inView = (b) => !!b && b.height > 0 && b.top >= -1 && b.bottom <= innerHeight + 1
  return inView(c) && inView(e) && document.body.innerText.includes('pick up the parcel')
})()`

export const scenes: Scene[] = [
  shot('talk-call-chat-phone', 'A call on the chat (phone): the messages keep filling in, the avatar is a circle at the top, and hang up, mute and expand sit in a pill', 'bots', {
    motion: 'reduce', clock: 'paused', path: `/talk?bot=${BOT}`, size: [390, 844], ready: chatReady, init: MIC_STANDIN,
    act: async page => {
      await startLive(page)
      await until(page, LISTENING, true, 'the call listening')
    },
    then: `${LISTENING} && document.querySelector('[data-testid="call-in-chat"]')?.dataset.layout === 'circle' && !!document.querySelector('[data-testid="call-hangup"]') && !!document.querySelector('.chat-composer')`,
    maxChanged: LIVE_NOISE, shootAt: 40_000,
    final: `document.querySelector('[data-testid="call-in-chat"]')?.dataset.layout === 'circle' && ${onTheChat}`,
  }),
  shot('talk-call-chat-expanded-phone', 'The same call expanded (phone): the avatar fills the top of the screen and the thread continues below it', 'bots', {
    motion: 'reduce', clock: 'paused', path: `/talk?bot=${BOT}`, size: [390, 844], ready: chatReady, init: `${MIC_STANDIN};${TILE}`,
    act: async page => {
      await startLive(page)
      await until(page, LISTENING, true, 'the call listening')
    },
    then: `${LISTENING} && document.querySelector('[data-testid="call-in-chat"]')?.dataset.layout === 'tile' && !!document.querySelector('[data-testid="call-stage"]')`,
    maxChanged: LIVE_NOISE, shootAt: 40_000,
    final: `!!document.querySelector('[data-testid="call-stage"]') && ${onTheChat}`,
  }),
  shot('talk-call-chat-desktop', 'A call on a wide screen: the chat, with a larger avatar in a circle at the top', 'bots', {
    motion: 'reduce', clock: 'paused', path: `/talk?bot=${BOT}`, size: [1440, 900], ready: chatReady, init: MIC_STANDIN,
    act: async page => {
      await startLive(page)
      await until(page, LISTENING, true, 'the call listening')
    },
    then: `${LISTENING} && document.querySelector('[data-testid="call-in-chat"]')?.dataset.layout === 'circle' && !!document.querySelector('.chat-composer')`,
    maxChanged: LIVE_NOISE, shootAt: 40_000,
    final: `document.querySelector('[data-testid="call-in-chat"]')?.dataset.layout === 'circle' && ${onTheChat}`,
  }),
]
