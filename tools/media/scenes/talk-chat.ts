// The Talk page's chat view on a phone (components/talk-header.tsx, talk-chat.ts): one header row, the
// composer's one round button (the microphone while empty, Send once there is text), the ⋮ menu, and
// Stop speaking while a reply is read aloud. On the example machine's Talk page.
//
// The hold is a real mouse on the real button (the stage's fake microphone is the mic), with the
// page's clock paused, as talk-mute.ts: the timer is the page's clock, so it reads the same every run.

import type { Page } from 'playwright-core'
import { COMPOSER_NOISE, MIC_STANDIN, RECORDING, shot, until, type Scene } from '../scene-kit.ts'

const BOT = 'helperbot'
const base = { motion: 'reduce', clock: 'paused', path: `/talk?bot=${BOT}`, size: [390, 844] as [number, number] } as const
/** The thread is drawn, the header knows the bot, and the microphone is there to be held. */
const chatReady = `document.body.innerText.includes('pick up the parcel') && !!document.querySelector('.talk-head .talk-head-dot[data-status=online]')
  && !!document.querySelector('.chat-composer .chat-mic:not([disabled])')`
/** A hold records in real time (the buddy's eye rings follow the microphone), as talk-mute.ts. */
const HOLD_NOISE = 2_500
const START = 15_000
const HOLD_SHOOT_AT = START + 2_000

/** In a headless browser there is no voice: this speechSynthesis never finishes a line, so the reply stays "being spoken". Then the page's own SDK is asked to say a line. */
export const speak = async (page: Page, line = 'The parcel is on the porch, by the blue door. I will keep an eye on it.') => {
  await page.evaluate(line => {
    Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: { speak() { /* never ends */ }, cancel() { /* */ }, getVoices: () => [], speaking: false, pending: false, paused: false } })
    const face = document.querySelector('.talk-head, [data-testid="call-in-chat"]') as Element
    const key = Object.keys(face).find(k => k.startsWith('__reactFiber$'))!
    type Fiber = { memoizedProps?: { sdk?: { speak(t: string): Promise<unknown> } }; return: Fiber | null }
    for (let f = (face as unknown as Record<string, Fiber>)[key] ?? null; f; f = f.return) {
      const sdk = f.memoizedProps?.sdk
      if (sdk?.speak) { void sdk.speak(line); return }
    }
    throw new Error('the page has no SDK to speak with')
  }, line)
}

const RECORDING_HINT = `!!document.querySelector('.psdk-recbar-hint')`
const GRANTED_MIC = `${MIC_STANDIN}
;(() => {
  const p = navigator.permissions
  if (!p) return
  const orig = p.query.bind(p)
  p.query = (desc) => (desc && desc.name === 'microphone'
    ? Promise.resolve(Object.assign(new EventTarget(), { state: 'granted' }))
    : orig(desc))
})()`

export const scenes: Scene[] = [
  // Nothing typed: the microphone, one header row, the message box on one line.
  shot('talk-chat-empty', 'Talk, the chat view on a phone: one header row, the box on one line, the microphone', 'bots', {
    ...base, maxChanged: COMPOSER_NOISE, ready: chatReady,
  }),
  // Something typed: the microphone becomes Send, and the box grows to a second line.
  shot('talk-chat-typed', 'Talk, the chat view with a message typed: Send in place of the microphone', 'bots', {
    ...base, maxChanged: COMPOSER_NOISE, ready: chatReady,
    act: async page => { await page.locator('.chat-input').fill('Thanks. Could you also check the https://example.com/parcels page for a tracking update?') },
    then: `!!document.querySelector('.chat-composer .chat-send') && !document.querySelector('.chat-composer .chat-mic')`,
  }),
  // Held on the microphone: the recording bar with its timer, the lock above the button.
  shot('talk-chat-recording', 'Talk, holding the microphone: the recording bar and the lock', 'bots', {
    ...base, maxChanged: HOLD_NOISE, ready: chatReady, init: MIC_STANDIN,
    act: async page => {
      await page.clock.pauseAt((page as Page & { pausedAt: number }).pausedAt + START)
      const box = (await page.locator('.chat-composer .chat-mic').boundingBox())!
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
      await page.mouse.down()
      // The timer starts when the recorder runs, not at the press: wait for that before the clock moves.
      await until(page, RECORDING, false, 'the recorder running')
      await until(page, `!!document.querySelector('.psdk-recbar')`, false, 'the recording bar')
    },
    then: `!!document.querySelector('.psdk-recbar .psdk-recbar-time') && !!document.querySelector('.psdk-lock')`,
    shootAt: HOLD_SHOOT_AT, final: `document.querySelector('.psdk-recbar-time')?.textContent === '0:03'`,
  }),
  // The ⋮ menu open.
  shot('talk-chat-menu', 'Talk: the ⋮ menu, the way to the agent\'s settings and the page\'s switches', 'bots', {
    ...base, maxChanged: COMPOSER_NOISE, ready: chatReady,
    act: `document.querySelector('.talk-menu-btn').click()`,
    then: `!!document.querySelector('.talk-menu-list') && /Speak replies/.test(document.querySelector('.talk-menu-list').textContent)`,
  }),
  // A reply being read aloud: the header says so, and tapping the speaking indicator stops it.
  shot('talk-chat-speaking', 'Talk: a reply being spoken, with a tappable Speaking indicator in the header', 'bots', {
    ...base, maxChanged: COMPOSER_NOISE, ready: chatReady,
    // Said at a fixed page time, and shot soon after: the line is "spoken" for about ten seconds of page time.
    act: async page => {
      await page.clock.pauseAt((page as Page & { pausedAt: number }).pausedAt + START)
      await speak(page)
    },
    then: `!!document.querySelector('[data-testid="speaking-indicator"]') && /Speaking/.test(document.querySelector('[data-testid="speaking-indicator"]')?.textContent ?? '')`,
    shootAt: START + 2_000, final: `!!document.querySelector('[data-testid="speaking-indicator"]')`,
  }),
  // Keyboard shortcut (Ctrl+Space tap): desktop ~1280px showing the tap hint.
  shot('talk-chat-hotkey-desktop', 'Talk, Ctrl+Space tap-to-talk on desktop: recording bar with tap hint', 'bots', {
    ...base, size: [1280, 800], maxChanged: HOLD_NOISE, ready: chatReady, init: GRANTED_MIC,
    act: async page => {
      await page.clock.pauseAt((page as Page & { pausedAt: number }).pausedAt + START)
      await page.keyboard.down('Control')
      await page.keyboard.down('Space')
      await page.clock.runFor(100)
      await page.keyboard.up('Space')
      await page.keyboard.up('Control')
      await until(page, RECORDING, false, 'the recorder running')
      await until(page, RECORDING_HINT, false, 'the recording hint')
    },
    then: `document.querySelector('.psdk-recbar-hint')?.textContent === 'Ctrl+Space to send · Esc to cancel'`,
    shootAt: HOLD_SHOOT_AT, final: `document.querySelector('.psdk-recbar-time')?.textContent === '0:03'`,
  }),
  // Keyboard shortcut (Ctrl+Space hold): narrow ~390px showing the hold hint.
  shot('talk-chat-hotkey-narrow', 'Talk, Ctrl+Space hold-to-talk on a narrow screen: recording bar with hold hint', 'bots', {
    ...base, size: [390, 844], maxChanged: HOLD_NOISE, ready: chatReady, init: GRANTED_MIC,
    act: async page => {
      await page.clock.pauseAt((page as Page & { pausedAt: number }).pausedAt + START)
      await page.keyboard.down('Control')
      await page.keyboard.down('Space')
      await until(page, RECORDING, false, 'the recorder running')
      await until(page, RECORDING_HINT, false, 'the recording hint')
    },
    then: `document.querySelector('.psdk-recbar-hint')?.textContent === 'Release to send · Esc to cancel'`,
    shootAt: HOLD_SHOOT_AT, final: `document.querySelector('.psdk-recbar-time')?.textContent === '0:03'`,
  }),
  // Desktop (~1280px) chat with a voice message and a text reply, no speaking indicator.
  shot('talk-chat-voice-reply-desktop', 'Talk on desktop: a voice message and a text reply, with no speaking indicator', 'bots', {
    ...base, size: [1280, 800], maxChanged: COMPOSER_NOISE, ready: chatReady,
    then: `!document.querySelector('.talk-stop-speaking') && !/Speaking/.test(document.querySelector('.talk-picker-sub')?.textContent ?? '')`,
  }),
]
