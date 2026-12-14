// A Live call drawn on the chat (call-in-chat.tsx): the thread and the composer stay, the avatar is a
// circle at the top (or, expanded, a tile) with the time and what is going on under it, and one bar
// just above the composer holds the controls and the one End call. The header keeps only the name.
// Each state on a phone and a wide screen: listening, the agent speaking, you speaking, expanded.
// Then the call float (CallFloat.tsx): the call still live while another page is open. Invented
// data only (helperbot, on the example machine). The buddy moves with the live microphone, as
// talk-live does.

import type { Page } from 'playwright-core'
import { MIC_STANDIN, shot, tapCall, until, type Scene } from '../scene-kit.ts'
import { speak } from './talk-chat.ts'

const BOT = 'helperbot'
const LIVE_NOISE = 25_000
const START = 15_000
const chatReady = `document.body.innerText.includes('pick up the parcel') && !!document.querySelector('.chat-composer .chat-mic:not([disabled])')`
const IN_CALL = `((document.querySelector('[data-testid="call-in-chat"]')?.textContent ?? '') + (document.querySelector('[data-testid="call-topbar"]')?.textContent ?? ''))`
const LISTENING = `${IN_CALL}.includes('Listening')`
/** Expanded, remembered on this browser before the page loads. */
const TILE = `localStorage.setItem('sya:talk-call-layout', 'tile')`
const PHONE: [number, number] = [390, 844]
const DESK: [number, number] = [1440, 900]
/** What the agent says in the speaking pictures: its last line in the example thread. */
const ANSWER = 'Done. I will ping you at 4:00.'
const SAY_AT = START + 5_000

/**
 * A microphone that hears someone: the stand-in's tone, loud, rising and dipping like syllables. Open
 * mic hears it as speech and says "Hearing you"; it never pauses, so the turn stays open while the
 * picture is taken.
 */
const LOUD_MIC = `(() => {
  const md = navigator.mediaDevices
  if (!md) return
  md.getUserMedia = async () => {
    const ac = new AudioContext()
    const dest = ac.createMediaStreamDestination()
    const gain = ac.createGain()
    gain.gain.value = 0.32
    const tone = ac.createOscillator()
    tone.frequency.value = 220
    tone.type = 'sawtooth'
    // Syllables: the loudness rises and dips four times a second (a steady tone is the room, not a person).
    const beat = ac.createOscillator()
    beat.frequency.value = 4
    const depth = ac.createGain()
    depth.gain.value = 0.3
    beat.connect(depth)
    depth.connect(gain.gain)
    tone.connect(gain)
    gain.connect(dest)
    tone.start()
    beat.start()
    void ac.resume()
    return dest.stream
  }
})()`

const startLive = async (page: Page) => {
  await page.clock.pauseAt((page as Page & { pausedAt: number }).pausedAt + START)
  await tapCall(page)
}

/** The composer and End call are both on the screen, the bar just above the box, and the thread's message is still there. One End call, one avatar. */
const onTheChat = `(() => {
  const c = document.querySelector('.chat-composer')?.getBoundingClientRect()
  const e = document.querySelector('[data-testid="call-hangup"]')?.getBoundingClientRect()
  const inView = (b) => !!b && b.height > 0 && b.top >= -1 && b.bottom <= innerHeight + 1
  return inView(c) && inView(e) && e.bottom <= c.top + 1 && document.body.innerText.includes('pick up the parcel')
    && document.querySelectorAll('[aria-label="End call"]').length === 1 && !document.querySelector('.talk-head-face') && !document.querySelector('.talk-call-btn')
})()`

const states: { key: string; about: string; init?: string; layout: 'circle' | 'tile'; act?: (page: Page) => Promise<void>; then: string; shootAt: number }[] = [
  {
    key: '', about: 'A call on the chat: the avatar is a circle at the top with the time and "Listening" under it, the messages keep filling in, and the controls and the one End call sit in a bar just above the message box',
    layout: 'circle', then: LISTENING, shootAt: 40_000,
  },
  {
    key: '-speaking', about: 'A call on the chat while the agent speaks: "Speaking" under the avatar, and a small Stop in the call bar',
    layout: 'circle', shootAt: SAY_AT + 3_000,
    act: async page => {
      // Said at a fixed page time; the browser voice gives a line about 7 s (dom-base.ts's guard), so it is shot well inside that.
      await page.clock.pauseAt((page as Page & { pausedAt: number }).pausedAt + SAY_AT)
      await speak(page, ANSWER)
    },
    then: `${IN_CALL}.includes('Speaking') && !!document.querySelector('[data-testid="call-stop-speaking"]')`,
  },
  {
    key: '-hearing', about: 'A call on the chat while you talk: "Hearing you" under the avatar, its ring lit',
    init: LOUD_MIC, layout: 'circle', shootAt: START + 4_000, then: `${IN_CALL}.includes('Hearing you')`,
  },
  {
    key: '-expanded', about: 'The same call expanded: the avatar fills the top of a phone (beside the chat on a wide screen), and the thread and the call bar stay below it',
    layout: 'tile', shootAt: 40_000, then: `${LISTENING} && !!document.querySelector('[data-testid="call-stage"]')`,
  },
]

const callScenes: Scene[] = states.flatMap(s => ([['phone', PHONE], ['desktop', DESK]] as const).map(([form, size]) =>
  shot(`talk-call-chat${s.key}-${form}`, `${s.about} (${form === 'phone' ? 'phone' : 'wide screen'})`, 'bots', {
    motion: 'reduce', clock: 'paused', path: `/talk?bot=${BOT}`, size, ready: chatReady,
    init: [s.init ?? MIC_STANDIN, s.layout === 'tile' ? TILE : ''].filter(Boolean).join(';'),
    act: async page => {
      await startLive(page)
      await until(page, `${IN_CALL}.includes('Listening') || ${IN_CALL}.includes('Hearing you')`, true, 'the call listening')
      await s.act?.(page)
    },
    then: `${s.then} && document.querySelector('[data-testid="call-in-chat"]')?.dataset.layout === '${s.layout}'`,
    maxChanged: LIVE_NOISE, shootAt: s.shootAt,
    final: `document.querySelector('[data-testid="call-in-chat"]')?.dataset.layout === '${s.layout}' && ${onTheChat}`,
  })))

/** The on-screen keyboard open (AppLayout sets html.vv-keyboard from the visual viewport): the controls row goes compact. */
const KEYBOARD = `document.documentElement.classList.contains('vv-keyboard')`
const keyboardScene = shot('talk-call-chat-keyboard-phone', 'A call on a phone with the keyboard open: the controls row is compact (small buttons, no words under them) and End stays in the middle', 'bots', {
  motion: 'reduce', clock: 'paused', path: `/talk?bot=${BOT}`, size: PHONE, ready: chatReady, init: MIC_STANDIN,
  act: async page => {
    await startLive(page)
    await until(page, LISTENING, true, 'the call listening')
    // The keyboard takes the lower part of the screen: the page is what is left above it.
    await page.setViewportSize({ width: 390, height: 520 })
    // The page drops the class on a resize that is not a keyboard (the stand-in has no keyboard): keep it on.
    await page.evaluate(() => {
      const root = document.documentElement
      const keep = () => { if (!root.classList.contains('vv-keyboard')) root.classList.add('vv-keyboard') }
      new MutationObserver(keep).observe(root, { attributes: true, attributeFilter: ['class'] })
      keep()
    })
  },
  then: `${KEYBOARD} && ${LISTENING}`,
  maxChanged: LIVE_NOISE, shootAt: 40_000,
  final: `${KEYBOARD} && (() => {
    const c = document.querySelector('.chat-composer')?.getBoundingClientRect()
    const e = document.querySelector('[data-testid="call-hangup"]')?.getBoundingClientRect()
    const words = [...document.querySelectorAll('.call-pill .call-word')]
    return !!c && !!e && e.bottom <= c.top + 1 && c.bottom <= innerHeight + 1 && e.height <= 44 && words.length > 0 && words.every(w => getComputedStyle(w).display === 'none')
  })()`,
})

/** Full-screen Talk, remembered on this browser before the page loads. */
const FULL = `localStorage.setItem('sya:talk-full', '1')`
const fullOk = `(() => {
  const x = document.querySelector('[data-testid="talk-full-exit"]')
  const r = x?.getBoundingClientRect()
  const band = document.querySelector('[data-testid="call-band"]')?.getBoundingClientRect()
  const hit = r ? document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) : null
  return !!r && r.width > 0 && !!hit && x.contains(hit) && !!band && band.height > 0 && !!document.querySelector('.talk-full') && !document.querySelector('[data-testid="call-topbar"]')
})()`
const fullScene = shot('talk-call-chat-full-phone', 'Full-screen Talk during a call (phone): the call row (picture, name, time, state) is in the page with a way out of full screen, the controls and End call below', 'bots', {
  motion: 'reduce', clock: 'paused', path: `/talk?bot=${BOT}`, size: PHONE, ready: chatReady, init: [MIC_STANDIN, FULL].join(';'),
  act: async page => {
    await startLive(page)
    await until(page, `${LISTENING} || (document.querySelector('[data-testid="call-band"]')?.textContent ?? '').includes('Listening')`, true, 'the call listening')
  },
  then: `${fullOk} && (document.querySelector('[data-testid="call-band"]')?.textContent ?? '').includes('Listening')`,
  maxChanged: LIVE_NOISE, shootAt: 40_000, final: fullOk,
})

/** A short screen (the keyboard's), so the thread scrolls: the dots of what it hears stay in view at the foot. */
const hearingVisible = `(() => {
  const row = document.querySelector('[data-testid="call-hearing-row"]')?.getBoundingClientRect()
  const sc = document.querySelector('.chat-scroll')?.getBoundingClientRect()
  const el = document.querySelector('.chat-scroll')
  return !!row && !!sc && el.scrollHeight > el.clientHeight + 40 && row.top >= sc.top - 1 && row.bottom <= sc.bottom + 1
})()`
const hearingScrolled = shot('talk-call-chat-hearing-scrolled-phone', 'A call while you talk, in a thread long enough to scroll (phone): the dots of what it hears are in view at the foot of the thread, above the controls', 'bots', {
  motion: 'reduce', clock: 'paused', path: `/talk?bot=${BOT}`, size: [390, 560], ready: chatReady, init: LOUD_MIC,
  act: async page => {
    await startLive(page)
    await until(page, `${IN_CALL}.includes('Hearing you')`, true, 'the call hearing')
  },
  then: hearingVisible, maxChanged: LIVE_NOISE, shootAt: START + 4_000, final: hearingVisible,
})

/** Leave the call's page for another, the way a link does: the call goes on. */
const leaveFor = async (page: Page, path: string) => {
  await page.evaluate(path => {
    history.pushState({}, '', path)
    dispatchEvent(new PopStateEvent('popstate'))
  }, path)
}

/** The float is on the screen, entirely above the message box (its mic and send are never under it). */
const floatClear = `(() => {
  const f = document.querySelector('[data-testid="call-float"]')?.getBoundingClientRect()
  const c = [...document.querySelectorAll('.chat-composer')].map(e => e.getBoundingClientRect()).filter(b => b.height > 0).sort((a, b) => b.top - a.top)[0]
  return !!f && !!c && f.top >= 0 && f.bottom <= c.top && !document.querySelector('[data-testid="call-in-chat"]')
})()`

const floatScenes: Scene[] = ([['phone', PHONE], ['desktop', DESK]] as const).map(([form, size]) =>
  shot(`call-float-${form}`, `Another page while a call is live (${form === 'phone' ? 'phone' : 'wide screen'}): a small float above the message box, with the agent, the call's time and End call; a tap goes back to the call`, 'bots', {
    motion: 'reduce', clock: 'paused', path: `/talk?bot=${BOT}`, size, ready: chatReady, init: MIC_STANDIN,
    act: async page => {
      await startLive(page)
      await until(page, LISTENING, true, 'the call listening')
      await leaveFor(page, `/bot/${BOT}`)
      await until(page, `!!document.querySelector('[data-testid="call-float"]') && !!document.querySelector('.chat-composer')`, true, 'the call float')
    },
    then: floatClear,
    maxChanged: LIVE_NOISE, shootAt: 40_000, final: floatClear,
  }))

/** Home on a phone: no message box, so the float sits near the foot of the screen. */
const floatHome = `(() => {
  const f = document.querySelector('[data-testid="call-float"]')?.getBoundingClientRect()
  return !!f && f.bottom <= innerHeight - 8 && f.top > innerHeight / 2 && !document.querySelector('.chat-composer') && !document.querySelector('[data-testid="call-in-chat"]')
})()`
const floatHomeScene = shot('call-float-home-phone', 'Home on a phone while a call is live: the float near the foot of the screen, over the page', 'bots', {
  motion: 'reduce', clock: 'paused', path: `/talk?bot=${BOT}`, size: PHONE, ready: chatReady, init: MIC_STANDIN,
  act: async page => {
    await startLive(page)
    await until(page, LISTENING, true, 'the call listening')
    await leaveFor(page, '/')
    await until(page, `!!document.querySelector('[data-testid="call-float"]') && !document.querySelector('.chat-composer')`, true, 'the call float on Home')
  },
  then: floatHome, maxChanged: LIVE_NOISE, shootAt: 40_000, final: floatHome,
})

export const scenes: Scene[] = [...callScenes, keyboardScene, fullScene, hearingScrolled, ...floatScenes, floatHomeScene]
