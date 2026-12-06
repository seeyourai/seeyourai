// The call screen of Live talk (muted, the bot speaking, in the Android app with its Speaker, and
// its microphone switch: Open mic, and Hold to talk at rest and held),
// and the recording bar of a hold to talk (Telegram style): slide to cancel, slide up to lock. All
// on a phone, on the example machine's Talk page.
//
// The holds are a real mouse on the real button (the stage's fake microphone is the mic), with the
// page's clock paused: the timer is the page's clock, so it reads the same every run. The clock
// does not run while the press is made, so the recording begins at one exact page time, and the
// picture is taken a fixed time later (shootAt): it reads 0:03.

import type { Page } from 'playwright-core'
import { APP_BRIDGE, MIC_STANDIN, shot, tapCall, until, type Scene } from '../scene-kit.ts'
import { speak } from './talk-chat.ts'

const BOT = 'helperbot'
const base = { motion: 'reduce', clock: 'paused', path: `/talk?bot=${BOT}`, size: [390, 844] as [number, number] } as const
const chatReady = `document.body.innerText.includes('pick up the parcel') && !!document.querySelector('.chat-composer .psdk-mini:not([disabled])')`
/**
 * While a hold records, the buddy's eye rings follow the microphone in real time: two renders of the
 * same page differ by up to ~1,600 px (3 runs, 6 December 2026), all inside the buddy's head.
 */
const HOLD_NOISE = 2_500
/** The buddy is driven by the live microphone in real time: renders differ by up to ~20,000 px (as talk-live). */
const LIVE_NOISE = 25_000
/** Page time the live scenes start at (talk-live starts the same way, so the buddy is at the same point of its motion). */
const START = 15_000
/** What the bot says in the speaking picture: its last line in the example thread, so the caption is what is heard. */
const ANSWER = 'Done. I will ping you at 4:00.'
/** Page time it is said at: Live has been listening a few seconds by then. */
const SAY_AT = START + 5_000
// (The call screen's timer counts page time from START and shootAt is fixed, so it reads the same in every run.)

const startLive = async (page: Page) => {
  await page.clock.pauseAt((page as Page & { pausedAt: number }).pausedAt + START)
  await tapCall(page)
}

/** Hold to talk chosen on this browser before the page loads (the call screen's switch, remembered). */
const HOLD_MODE = `localStorage.setItem('sya:talk-call-mic', 'hold')`
const holdReady = `!!document.querySelector('.call-screen .call-hold') && document.querySelector('.call-screen')?.textContent.includes('Hold to talk')`

/** The big hold button of the card, open the buddy first. The clock stays put while waiting. */
const holdStart = async (page: Page) => {
  await page.evaluate(() => (document.querySelector('.talk-head-face') as HTMLElement).click())
  await until(page, `!!document.querySelector('.talk-card-bar .psdk-hold:not([disabled])')`, true, 'the big hold button')
  await page.clock.pauseAt((page as Page & { pausedAt: number }).pausedAt + START)
  const box = (await page.locator('.talk-card-bar .psdk-hold').boundingBox())!
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  await page.mouse.move(at.x, at.y)
  await page.mouse.down()
  // The recorder opens the mic in real time; page time stands still meanwhile, so the timer starts at START.
  await until(page, `!!document.querySelector('.psdk-recbar')`, false, 'the recording bar')
  return at
}
/** The picture is taken at START + 2.0 s, and the scene kit runs the clock 1.8 s more after that jump: the timer reads 0:03 (3.8 s). */
const HOLD_SHOOT_AT = START + 2_000

export const scenes: Scene[] = [
  // Muted, on the call screen: the Mute circle filled and saying Unmute, "Muted" under the name and on the banner, the avatar ringed.
  shot('talk-live-muted', 'Live talk muted: nothing it hears counts, and it says so', 'bots', {
    ...base, ready: chatReady, init: MIC_STANDIN,
    act: async page => {
      await startLive(page)
      await until(page, `!!document.querySelector('.call-row .psdk-mute')`, true, 'the mute button')
      await page.evaluate(() => (document.querySelector('.call-row .psdk-mute') as HTMLElement).click())
    },
    then: `!!document.querySelector('.call-row .psdk-mute[aria-pressed="true"]') && !!document.querySelector('.call-screen .psdk-muted-banner')`,
    maxChanged: LIVE_NOISE, shootAt: 40_000, final: `!!document.querySelector('.call-screen.is-muted')`,
  }),
  // The bot answering on the call screen: "Speaking" under the name, its answer as the caption.
  shot('talk-call-speaking', 'The call screen while the bot speaks: its answer as one quiet caption', 'bots', {
    ...base, ready: chatReady, init: MIC_STANDIN,
    act: async page => {
      await startLive(page)
      await until(page, `document.querySelector('.call-screen')?.textContent.includes('Listening')`, true, 'the call listening')
      // Said at a fixed page time; the browser voice gives a line about 7 s (dom-base.ts's guard), so it is shot well inside that.
      await page.clock.pauseAt((page as Page & { pausedAt: number }).pausedAt + SAY_AT)
      await speak(page, ANSWER)
    },
    then: `document.querySelector('.call-screen')?.textContent.includes('Speaking')`,
    maxChanged: LIVE_NOISE, shootAt: SAY_AT + 3_000, final: `document.querySelector('.call-screen')?.textContent.includes('Speaking')`,
  }),
  // In the Android app (a stand-in bridge at call capability 4): Speaker between Mute and Chat, switched on.
  shot('talk-call-speaker', 'The call screen in the Android app: Mute, Speaker (on) and Chat', 'bots', {
    ...base, ready: chatReady, init: `${MIC_STANDIN};${APP_BRIDGE}`,
    act: async page => {
      await startLive(page)
      await until(page, `!!document.querySelector('.call-row .psdk-speaker')`, true, 'the speaker button')
      await page.evaluate(() => (document.querySelector('.call-row .psdk-speaker') as HTMLElement).click())
    },
    then: `!!document.querySelector('.call-row .psdk-speaker[aria-pressed="true"]')`,
    maxChanged: LIVE_NOISE, shootAt: 40_000, final: `document.querySelectorAll('.call-row button').length === 3`,
  }),
  // Holding: the red dot, the running time, "Slide to cancel", and the lock above the button.
  shot('talk-hold-recording', 'Hold to talk: the recording bar with its timer, and the lock above the button', 'bots', {
    ...base, ready: chatReady, act: async page => { await holdStart(page) },
    then: `!!document.querySelector('.psdk-recbar .psdk-recbar-time') && !!document.querySelector('.psdk-lock')`,
    maxChanged: HOLD_NOISE, shootAt: HOLD_SHOOT_AT, final: `document.querySelector('.psdk-recbar-time')?.textContent === '0:03'`,
  }),
  // The finger slid away sideways past the line: "Release to cancel".
  shot('talk-hold-cancel-armed', 'Hold to talk, slid away to cancel: Release to cancel', 'bots', {
    ...base, ready: chatReady,
    act: async page => {
      const at = await holdStart(page)
      await page.mouse.move(at.x - 60, at.y, { steps: 4 })
      await page.mouse.move(at.x - 110, at.y + 4, { steps: 4 })
    },
    then: `!!document.querySelector('.psdk-recbar.armed')`,
    maxChanged: HOLD_NOISE, shootAt: HOLD_SHOOT_AT, final: `document.querySelector('.psdk-recbar-time')?.textContent === '0:03'`,
  }),
  // Slid up to the lock and let go: it goes on, with Cancel and Send.
  shot('talk-hold-locked', 'Hold to talk, locked: it records with the finger lifted, Cancel and Send', 'bots', {
    ...base, ready: chatReady,
    act: async page => {
      const at = await holdStart(page)
      await page.mouse.move(at.x, at.y - 50, { steps: 4 })
      await page.mouse.move(at.x, at.y - 110, { steps: 4 })
      await until(page, `!!document.querySelector('.psdk-recbar.locked')`, false, 'the lock')
      await page.mouse.up()
    },
    then: `!!document.querySelector('.psdk-recbar.locked .psdk-recbar-btn.send')`,
    maxChanged: HOLD_NOISE, shootAt: HOLD_SHOOT_AT, final: `document.querySelector('.psdk-recbar-time')?.textContent === '0:03'`,
  }),
  // The call screen's microphone switch, Open mic chosen: the round Mute as before.
  shot('talk-call-open-mic', 'The call screen, Open mic: the microphone switch above Mute, Chat and End call', 'bots', {
    ...base, ready: chatReady, init: MIC_STANDIN,
    act: async page => {
      await startLive(page)
      await until(page, `document.querySelector('.call-screen')?.textContent.includes('Listening')`, true, 'the call listening')
    },
    then: `!!document.querySelector('.call-mic [aria-checked="true"]') && !!document.querySelector('.call-row .psdk-mute')`,
    maxChanged: LIVE_NOISE, shootAt: 40_000, final: `document.querySelector('.call-mic [aria-checked="true"]')?.textContent === 'Open mic'`,
  }),
  // Hold to talk at rest: the mic muted by design (no Muted look), the big Hold to talk button over End call, no Mute.
  shot('talk-call-hold', 'The call screen, Hold to talk: one big button to hold while you speak, still on the call', 'bots', {
    ...base, ready: chatReady, init: `${MIC_STANDIN};${HOLD_MODE}`,
    act: async page => {
      await startLive(page)
      await until(page, holdReady, true, 'the hold button')
    },
    then: `${holdReady} && !document.querySelector('.call-row .psdk-mute') && !document.querySelector('.call-screen.is-muted')`,
    maxChanged: LIVE_NOISE, shootAt: 40_000, final: holdReady,
  }),
  // Held: a real mouse holding the button down: "Listening… let go to send", the button green, the avatar ringed.
  shot('talk-call-held', 'Hold to talk, held: listening for as long as you hold, sent the moment you let go', 'bots', {
    ...base, ready: chatReady, init: `${MIC_STANDIN};${HOLD_MODE}`,
    act: async page => {
      await startLive(page)
      await until(page, holdReady, true, 'the hold button')
      const box = (await page.locator('.call-screen .call-hold').boundingBox())!
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
      await page.mouse.down()
    },
    then: `!!document.querySelector('.call-hold[aria-pressed="true"]')`,
    maxChanged: LIVE_NOISE, shootAt: 40_000, final: `document.querySelector('.call-screen')?.textContent.includes('Listening… let go to send')`,
  }),
]
