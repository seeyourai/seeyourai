// Live talk on a phone, on the example machine's Talk page: a call on the chat (muted, the bot
// speaking, in the Android app with its Speaker, and the pill's microphone switch), On the go
// (off, latched by a tap, held, and on a short phone), and the recording bar of a hold to talk
// (Telegram style): slide to cancel, slide up to lock.
//
// The holds are a real mouse on the real button (the stage's fake microphone is the mic), with the
// page's clock paused: the timer is the page's clock, so it reads the same every run. The clock
// does not run while the press is made, so the recording begins at one exact page time, and the
// picture is taken a fixed time later (shootAt): it reads 0:03. The microphone is the page's own
// silent stand-in (MIC_STANDIN): Chrome's fake capture device does not answer on some machines, and
// then the recorder never starts and the timer stays 0:00.

import type { Page } from 'playwright-core'
import { APP_BRIDGE, MIC_STANDIN, RECORDING, pair, shot, tapCall, until, type Scene } from '../scene-kit.ts'
import { LONG_CALL_REPLY } from '../lib/long-reply.ts'
import { speak } from './talk-chat.ts'

const BOT = 'helperbot'
const base = { motion: 'reduce', clock: 'paused', path: `/talk?bot=${BOT}`, size: [390, 844] as [number, number] } as const
const chatReady = `document.body.innerText.includes('pick up the parcel') && !!document.querySelector('.chat-composer .chat-mic:not([disabled])')`
/**
 * While a hold records, the buddy's eye rings follow the microphone in real time: two renders of the
 * same page differ by up to ~1,600 px (3 runs, 6 December 2026), and by 3,014 px on a machine under
 * heavy load (9 scenes at once with 6 busy processes, 7 December 2026), all inside the buddy's head.
 */
const HOLD_NOISE = 3_500
/** The buddy is driven by the live microphone in real time: renders differ by up to ~20,000 px (as talk-live). */
const LIVE_NOISE = 25_000
/** Page time the live scenes start at (talk-live starts the same way, so the buddy is at the same point of its motion). */
const START = 15_000
/** What the bot says in the speaking picture: its last line in the example thread, so the caption is what is heard. */
const ANSWER = 'Done. I will ping you at 4:00.'
/** Page time it is said at: Live has been listening a few seconds by then. */
const SAY_AT = START + 5_000
// (The call screen's timer counts page time from START and shootAt is fixed, so it reads the same in every run.)

/** Open mic has heard the microphone open and is listening, on the chat: not before, or the clock moves first. */
const LISTENING = `((document.querySelector('[data-testid="call-in-chat"]')?.textContent ?? '') + (document.querySelector('[data-testid="call-topbar"]')?.textContent ?? '')).includes('Listening')`

const startLive = async (page: Page) => {
  await page.clock.pauseAt((page as Page & { pausedAt: number }).pausedAt + START)
  await tapCall(page)
}

/** On the go chosen on this browser before the page loads (the call screen's switch, remembered). */
const GO_MODE = `localStorage.setItem('sya:talk-call-mic', 'go')`
const goReady = `!!document.querySelector('.call-screen .call-go-mic[aria-pressed="false"]') && document.querySelector('.call-screen')?.textContent.includes('Tap or hold to talk')`
/** The big mic, pressed with a real mouse: `up` lets go at once (the page's clock is paused, so it is a tap: latched). */
const pressMic = async (page: Page, up: boolean) => {
  const box = (await page.locator('.call-screen .call-go-mic').boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  if (up) await page.mouse.up()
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
  // The bar is there from the press, but its timer starts when the recorder runs, and on a busy machine
  // that is later: wait for the button to say it is recording (RECORDING), or the clock moves first.
  await until(page, RECORDING, false, 'the recorder running')
  await until(page, `!!document.querySelector('.psdk-recbar')`, false, 'the recording bar')
  return at
}
/** The picture is taken at START + 2.0 s, and the scene kit runs the clock 1.8 s more after that jump: the timer reads 0:03 (3.8 s). */
const HOLD_SHOOT_AT = START + 2_000

export const scenes: Scene[] = [
  // Muted, on the chat: the Mute circle filled and saying Unmute, "Muted" under the name and on the banner, the avatar ringed.
  shot('talk-live-muted', 'Live talk muted: nothing it hears counts, and it says so', 'bots', {
    ...base, ready: chatReady, init: MIC_STANDIN,
    act: async page => {
      await startLive(page)
      await until(page, LISTENING, true, 'the call listening')
      await until(page, `!!document.querySelector('.call-pill .psdk-mute')`, true, 'the mute button')
      await page.evaluate(() => (document.querySelector('.call-pill .psdk-mute') as HTMLElement).click())
    },
    then: `!!document.querySelector('.call-pill .psdk-mute[aria-pressed="true"]') && document.querySelector('[data-testid="call-status"]')?.textContent === 'Muted'`,
    maxChanged: LIVE_NOISE, shootAt: 40_000, final: `!!document.querySelector('.call-in-chat.is-muted')`,
  }),
  // The bot answering on the chat: "Speaking" under the name, its answer in the thread.
  shot('talk-call-speaking', 'A call on the chat while the bot speaks: its answer in the thread', 'bots', {
    ...base, ready: chatReady, init: MIC_STANDIN,
    act: async page => {
      await startLive(page)
      await until(page, LISTENING, true, 'the call listening')
      // Said at a fixed page time; the browser voice gives a line about 7 s (dom-base.ts's guard), so it is shot well inside that.
      await page.clock.pauseAt((page as Page & { pausedAt: number }).pausedAt + SAY_AT)
      await speak(page, ANSWER)
    },
    then: `((document.querySelector('[data-testid="call-in-chat"]')?.textContent ?? '') + (document.querySelector('[data-testid="call-topbar"]')?.textContent ?? '')).includes('Speaking') && document.body.innerText.includes(${JSON.stringify(ANSWER)})`,
    maxChanged: LIVE_NOISE, shootAt: SAY_AT + 3_000, final: `((document.querySelector('[data-testid="call-in-chat"]')?.textContent ?? '') + (document.querySelector('[data-testid="call-topbar"]')?.textContent ?? '')).includes('Speaking')`,
  }),
  // In the Android app (a stand-in bridge at call capability 4): Speaker in the pill, switched on.
  shot('talk-call-speaker', 'A call on the chat in the Android app: Mute, Speaker (on) and End call in the pill', 'bots', {
    ...base, ready: chatReady, init: `${MIC_STANDIN};${APP_BRIDGE}`,
    act: async page => {
      await startLive(page)
      await until(page, LISTENING, true, 'the call listening')
      await until(page, `!!document.querySelector('.call-pill .psdk-speaker')`, true, 'the speaker button')
      await page.evaluate(() => (document.querySelector('.call-pill .psdk-speaker') as HTMLElement).click())
    },
    then: `!!document.querySelector('.call-pill .psdk-speaker[aria-pressed="true"]')`,
    maxChanged: LIVE_NOISE, shootAt: 40_000, final: `!!document.querySelector('.call-pill .psdk-speaker[aria-pressed="true"]') && !!document.querySelector('.call-pill .psdk-mute') && !!document.querySelector('[data-testid="call-hangup"]')`,
  }),
  // Holding: the red dot, the running time, "Slide to cancel", and the lock above the button.
  shot('talk-hold-recording', 'Hold to talk: the recording bar with its timer, and the lock above the button', 'bots', {
    ...base, ready: chatReady, init: MIC_STANDIN, act: async page => { await holdStart(page) },
    then: `!!document.querySelector('.psdk-recbar .psdk-recbar-time') && !!document.querySelector('.psdk-lock')`,
    maxChanged: HOLD_NOISE, shootAt: HOLD_SHOOT_AT, final: `document.querySelector('.psdk-recbar-time')?.textContent === '0:03'`,
  }),
  // The finger slid away sideways past the line: "Release to cancel".
  shot('talk-hold-cancel-armed', 'Hold to talk, slid away to cancel: Release to cancel', 'bots', {
    ...base, ready: chatReady, init: MIC_STANDIN,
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
    ...base, ready: chatReady, init: MIC_STANDIN,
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
  // The pill's menu, Open mic chosen: the switch, and Mute in the pill.
  shot('talk-call-open-mic', 'A call on the chat, Open mic: the pill\'s menu has the microphone switch', 'bots', {
    ...base, ready: chatReady, init: MIC_STANDIN,
    act: async page => {
      await startLive(page)
      await until(page, LISTENING, true, 'the call listening')
      await page.locator('summary[aria-label="Call options"]').click()
    },
    then: `!!document.querySelector('.call-options[open] .call-mic [aria-checked="true"]') && !!document.querySelector('.call-pill .psdk-mute')`,
    maxChanged: LIVE_NOISE, shootAt: 40_000, final: `document.querySelector('.call-mic [aria-checked="true"]')?.textContent === 'Open mic'`,
  }),
  // On the go, mic off: no Mute, the very big mic calm and saying "Mic off · tap to talk", Speaker-less row of End call and Chat.
  shot('talk-call-go', 'The call screen, On the go: one very big mic button, tap or hold to talk, still on the call', 'bots', {
    ...base, ready: chatReady, init: `${MIC_STANDIN};${GO_MODE}`,
    act: async page => {
      await startLive(page)
      await until(page, goReady, true, 'the big mic')
    },
    then: `${goReady} && !document.querySelector('.call-row .psdk-mute') && !document.querySelector('.call-screen.is-muted')`,
    maxChanged: LIVE_NOISE, shootAt: 40_000, final: goReady,
  }),
  // A tap: a real mouse pressed and let go at once. The mic stays on: green, "Mic on · tap to send", "Listening… tap to send".
  shot('talk-call-go-latched', 'On the go, tapped: the mic stays on, green, until the next tap sends what you said', 'bots', {
    ...base, ready: chatReady, init: `${MIC_STANDIN};${GO_MODE}`,
    act: async page => {
      await startLive(page)
      await until(page, goReady, true, 'the big mic')
      await pressMic(page, true)
    },
    then: `!!document.querySelector('.call-go-mic[aria-pressed="true"]') && document.querySelector('.call-screen')?.textContent.includes('tap to send')`,
    maxChanged: LIVE_NOISE, shootAt: 40_000, final: `document.querySelector('.call-screen')?.textContent.includes('Listening… tap to send')`,
  }),
  // Held: a real mouse holding the big mic down: "Listening… let go to send", "Mic on · Let go to send".
  shot('talk-call-go-held', 'On the go, held: listening for as long as you hold, sent the moment you let go', 'bots', {
    ...base, ready: chatReady, init: `${MIC_STANDIN};${GO_MODE}`,
    act: async page => {
      await startLive(page)
      await until(page, goReady, true, 'the big mic')
      await pressMic(page, false)
    },
    then: `!!document.querySelector('.call-go-mic[aria-pressed="true"]')`,
    maxChanged: LIVE_NOISE, shootAt: 40_000, final: `document.querySelector('.call-screen')?.textContent.includes('Listening… let go to send')`,
  }),
  // A small phone (360 by 600), in the Android app (Speaker in the row), tapped on: everything fits, the avatar gives way first.
  shot('talk-call-go-small', 'On the go on a small phone, in the app: the big mic, Speaker, End call and Chat all fit without scrolling', 'bots', {
    ...base, size: [360, 600], ready: chatReady, init: `${MIC_STANDIN};${APP_BRIDGE};${GO_MODE}`,
    act: async page => {
      await startLive(page)
      // On the go the mic starts off ("Mic off"), so Live never says "Listening" until the mic is tapped: the big mic is the ready sign.
      await until(page, goReady, true, 'the big mic')
      await until(page, `!!document.querySelector('.call-row .psdk-speaker')`, true, 'the speaker button')
      await pressMic(page, true)
    },
    then: `!!document.querySelector('.call-go-mic[aria-pressed="true"]') && !!document.querySelector('.call-row .psdk-speaker')`,
    maxChanged: LIVE_NOISE, shootAt: 40_000,
    // Nothing below the screen's bottom edge, and nothing scrolls.
    final: `(() => { const s = document.querySelector('.call-screen'); const r = document.querySelector('.call-row')?.getBoundingClientRect(); return !!s && !!r && r.bottom <= innerHeight && s.scrollHeight <= s.clientHeight })()`,
  }),
  // Open mic, the whole reply in the thread: not cut to two lines. The newest words stay in the list,
  // End call stays on the screen, and the avatar is the circle. The reply is the thread's last line
  // (lib/long-reply.ts, written by the talk-caption stage), spoken so the page says Speaking.
  ...pair('talk-call-caption', 'Open mic on a call: the whole reply in the thread, not two lines', 'talk-caption', {
    motion: 'reduce', clock: 'paused', path: `/talk?bot=${BOT}`, ready: chatReady, init: MIC_STANDIN,
    maxChanged: LIVE_NOISE, shootAt: SAY_AT + 3_000,
    act: async page => {
      await startLive(page)
      await until(page, LISTENING, true, 'the call listening')
      await page.clock.pauseAt((page as Page & { pausedAt: number }).pausedAt + SAY_AT)
      await speak(page, LONG_CALL_REPLY)
    },
    then: `((document.querySelector('[data-testid="call-in-chat"]')?.textContent ?? '') + (document.querySelector('[data-testid="call-topbar"]')?.textContent ?? '')).includes('Speaking') && [...document.querySelectorAll('.chat-bubble')].some(e => (e.textContent || '').includes('finds a dry bed'))`,
    final: `(() => {
      const root = document.querySelector('[data-testid="call-in-chat"]')
      const cap = [...document.querySelectorAll('.chat-bubble')].find(e => (e.textContent || '').includes('finds a dry bed'))
      const end = document.querySelector('[data-testid="call-hangup"]')?.getBoundingClientRect()
      const box = document.querySelector('.chat-composer')?.getBoundingClientRect()
      const face = document.querySelector('.call-face')?.getBoundingClientRect()
      const sc = document.querySelector('.chat-scroll')?.getBoundingClientRect()
      if (!root || !cap || !end || !box || !face || !sc) return false
      const cr = cap.getBoundingClientRect()
      const text = cap.textContent || ''
      const inView = (b) => b.top >= -1 && b.bottom <= innerHeight + 1 && b.height > 0
      return root.dataset.layout === 'circle'
        && text.includes('The sample run on demo-host') && text.includes('finds a dry bed')
        && !String(cap.className).includes('line-clamp')
        && cr.bottom <= sc.bottom + 2 && cr.bottom > sc.top
        && inView(end) && inView(box) && inView(face)
        && face.width >= 32
    })()`,
  }),
]

// Run the real dashboard router while an example call is speaking. The probes
// record the browser's track and socket so a replacement cannot pass.
const CALL_PROBE = `${MIC_STANDIN};
(() => {
  const probe = window.callProbe = { tracks: [], sockets: [] }
  const devices = navigator.mediaDevices
  const get = devices.getUserMedia.bind(devices)
  devices.getUserMedia = async (...args) => {
    const stream = await get(...args)
    for (const track of stream.getTracks()) {
      const stop = track.stop.bind(track)
      const record = { track, stops: 0 }
      track.stop = () => { record.stops++; stop() }
      probe.tracks.push(record)
    }
    return stream
  }
  window.WebSocket = class extends WebSocket {
    closeCalls = 0
    constructor(...args) {
      super(...args)
      if (this.url.includes('/ws/chat/')) probe.sockets.push(this)
    }
    close(...args) { this.closeCalls++; return super.close(...args) }
  }
})()`
const speaking = `((document.querySelector('[data-testid="call-in-chat"]')?.textContent ?? '') + (document.querySelector('[data-testid="call-topbar"]')?.textContent ?? '')).includes('Speaking')`
const board = `location.pathname === '/bot/helperbot/board' && !document.querySelector('.call-screen')`

for (const [form, size] of [['phone', [390, 844]], ['desktop', [1280, 800]]] as const) {
  scenes.push(shot(`call-resumed-${form}`, 'An active call after visiting the agent’s Board', 'board', {
    ...base, size: [...size], ready: `!!document.querySelector('.talk-call-btn:not([disabled])')`,
    init: CALL_PROBE, maxChanged: LIVE_NOISE, shootAt: SAY_AT + 3_000,
    act: async page => {
      await tapCall(page)
      await until(page, LISTENING, true, 'the first call listening')
      const connected = `window.callProbe.sockets.at(-1)?.readyState === WebSocket.OPEN`
      await until(page, connected, true, 'the first call connection')
      await page.evaluate(`window.callProbe.first = {
        socket: window.callProbe.sockets.at(-1),
        track: window.callProbe.tracks.at(-1)
      }`)
      await page.getByTestId('call-hangup').click()
      await until(page, `(() => {
        const { socket, track } = window.callProbe.first
        return socket.readyState === WebSocket.CLOSED && socket.closeCalls === 1 && track.stops === 1
      })()`, true, 'End releasing the call connection and microphone once')
      await startLive(page)
      await until(page, LISTENING, true, 'the next call listening')
      await until(page, connected, true, 'the next call connection')
      await page.clock.pauseAt((page as Page & { pausedAt: number }).pausedAt + SAY_AT)
      await speak(page, ANSWER)
      await until(page, speaking, true, 'the agent speaking')
      await page.evaluate(`window.callProbe.current = {
        socket: window.callProbe.sockets.at(-1),
        track: window.callProbe.tracks.at(-1)
      }`)
      // To the agent's Board the way a link goes, while it speaks: the call goes on.
      await page.evaluate(() => { history.pushState({}, '', '/bot/helperbot/board'); dispatchEvent(new PopStateEvent('popstate')) })
      await until(page, board, true, 'Board while the call is open')
      // Back by the call float (a page's Call link gives way to it while a call is live).
      await page.getByTestId('call-float-open').click()
      await until(page, speaking, true, 'the same reply after returning to Talk')
      await until(page, `(() => {
        const { current, tracks } = window.callProbe
        return current.socket.readyState === WebSocket.OPEN && current.track.stops === 0 &&
          tracks.at(-1) === current.track
      })()`, true, 'the original call connection and microphone')
    },
    then: speaking,
    final: speaking,
  }))
}
