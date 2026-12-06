// Live talk with the microphone muted, and the recording bar of a hold to talk (Telegram style):
// slide to cancel, slide up to lock. All on a phone, on the example machine's Talk page.
//
// The holds are a real mouse on the real button (the stage's fake microphone is the mic), with the
// page's clock paused: the timer is the page's clock, so it reads the same every run. The clock
// does not run while the press is made, so the recording begins at one exact page time, and the
// picture is taken a fixed time later (shootAt): it reads 0:03.

import type { Page } from 'playwright-core'
import { shot, tapCall, until, type Scene } from '../scene-kit.ts'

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
// (The header's call timer counts page time from START and shootAt is fixed, so it reads the same in every run.)

const startLive = async (page: Page) => {
  await page.clock.pauseAt((page as Page & { pausedAt: number }).pausedAt + START)
  await tapCall(page)
}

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
  // Live on: the mute button under the hold bar.
  shot('talk-live-mute-button', 'Live talk on a phone: the mute microphone button', 'bots', {
    ...base, ready: chatReady, act: startLive,
    then: `!!document.querySelector('.is-expanded .talk-card') && !!document.querySelector('.talk-card-bar .psdk-mute[aria-pressed="false"]')`,
    maxChanged: LIVE_NOISE, shootAt: 40_000, final: `!!document.querySelector('.psdk-sign.listening')`,
  }),
  // Muted: the card ringed, "Muted" on it, the button says Unmute; the bot may still speak, Live stays on.
  shot('talk-live-muted', 'Live talk muted: nothing it hears counts, and it says so', 'bots', {
    ...base, ready: chatReady,
    act: async page => {
      await startLive(page)
      await until(page, `!!document.querySelector('.talk-card-bar .psdk-mute')`, true, 'the mute button')
      await page.evaluate(() => (document.querySelector('.talk-card-bar .psdk-mute') as HTMLElement).click())
    },
    then: `!!document.querySelector('.talk-card-bar .psdk-mute[aria-pressed="true"]') && !!document.querySelector('.psdk-muted-banner')`,
    maxChanged: LIVE_NOISE, shootAt: 40_000, final: `!!document.querySelector('.psdk-sign.muted')`,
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
]
