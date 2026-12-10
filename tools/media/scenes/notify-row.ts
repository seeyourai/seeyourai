// "Get notified when a bot writes": the Android app's message notifications, offered on Home and
// shown on Notifications once on. The scene fakes what the app gives the page (window.seeyourai with the
// `notify` capability, answering notify.status) before the page loads, on a reload. The Android
// notification itself is drawn by Android, not the page, so it is not pictured here.

import type { Page } from 'playwright-core'
import { shot, type Scene } from '../scene-kit.ts'

const drawn = `!!document.querySelector('.app') && !/Loading|Inspecting|Looking…/.test(document.body.innerText)`

/** A page in the app (0.5.0) whose notifications are `status`. */
const inApp = (status: object) => async (page: Page) => {
  await page.addInitScript(s => {
    (window as unknown as { seeyourai: unknown }).seeyourai = {
      shellVersion: '0.5.0', bridgeVersion: 1, platform: 'android', capabilities: { call: 4, update: 2, notify: 1 },
      call: async (name: string) => (name.startsWith('notify.') ? s : { available: false }), on: () => () => {},
    }
  }, status)
  await page.reload()
}

const base = { motion: 'reduce', size: [390, 844] as [number, number] } as const
const off = { enabled: false, permission: 'off', state: 'off', computer: 'demo-host', batteryLimited: true }
const on = { enabled: true, permission: 'granted', state: 'connected', computer: 'demo-host', batteryLimited: true }

export const scenes: Scene[] = [
  shot('notify-offer-phone', 'Home in the Android app: a slim "Get notified when an agent writes" row below the agents, with Turn on', 'home-channels', {
    ...base, path: '/', ready: drawn, act: inApp(off),
    then: `${drawn} && !!document.querySelector('[data-testid=notify-row][data-kind=offer]')`,
  }),
  shot('notify-on-phone', 'Notifications in the Android app: "Message notifications · On, connected to demo-host" with Turn off, and the battery line', 'home-channels', {
    ...base, path: '/notifications', fullPage: true, ready: `!!document.querySelector('[data-testid=notifications]')`, act: inApp(on),
    then: `!!document.querySelector('[data-testid=notify-row][data-kind=on]')`,
  }),
]

// The Notifications page's sound switch (a device choice, kept in this browser): turned on before the page loads.
const soundOn = async (page: Page) => {
  await page.addInitScript(() => localStorage.setItem('sya:reply-sound', '1'))
  await page.reload()
}

scenes.push(
  shot('reply-sound-phone', 'Notifications on a phone: the "Play a sound when an agent replies" switch, turned on', 'home-channels', {
    ...base, path: '/notifications', fullPage: true, ready: `!!document.querySelector('[data-testid=notifications]')`, act: soundOn,
    then: `!!document.querySelector('[data-testid=reply-sound][data-on=true]')`,
  }),
)

// Which bots notify: one choice each on Notifications: All messages, Urgent only, Off. The phone
// app's own message notifications row (above it) is the same page in the app.
scenes.push(
  shot('notify-per-bot-phone', 'Notifications on a phone: "Agents that notify you", one choice for each agent: helperbot All messages, gardenbot Urgent only, notesbot Off', 'home-channels', {
    ...base, path: '/notifications', fullPage: true, ready: `!!document.querySelector('[data-testid=notifications]')`, act: inApp(on),
    then: `document.querySelectorAll('[data-testid=bot-notify-item]').length === 3`,
  }),
  shot('notify-per-bot-desktop', 'Notifications on a computer: one choice for each agent, helperbot All messages, gardenbot Urgent only, notesbot Off', 'home-channels', {
    motion: 'reduce', size: [1100, 760], path: '/notifications', ready: `!!document.querySelector('[data-testid=notifications]')`,
    then: `document.querySelectorAll('[data-testid=bot-notify-item]').length === 3`,
  }),
  shot('notify-per-bot-open-phone', 'Notifications on a phone: the three choices open for gardenbot, Urgent only ticked', 'home-channels', {
    ...base, path: '/notifications', ready: `!!document.querySelector('[data-testid=notifications]')`,
    act: async page => {
      await inApp(on)(page)
      // The scene kit re-measures with a resize event, which closes a select: keep it from reaching the page.
      await page.evaluate(() => window.addEventListener('resize', e => e.stopImmediatePropagation(), true))
      await page.locator('[data-testid=bot-notify-choice]').first().scrollIntoViewIfNeeded()
      await page.locator('[data-testid=bot-notify-choice]').first().click()
    },
    then: `[...document.querySelectorAll('[role=option]')].map(o => o.textContent).join('|') === 'All messages|Urgent only|Off' && document.getAnimations().every(a => a.playState !== 'running')`,
  }),
)

// Web push. The headless browser has notifications blocked, so the page is told it has not been
// asked yet, as a person's browser would be; `installed` also tells it it runs as an installed app
// (display-mode: standalone), which is the only place Home offers it.
const unasked = (installed: boolean) => async (page: Page) => {
  await page.addInitScript(inst => {
    Object.defineProperty(Notification, 'permission', { get: () => 'default' })
    if (!inst) return
    const real = window.matchMedia.bind(window)
    window.matchMedia = (q: string) => (q === '(display-mode: standalone)' ? { ...real(q), matches: true, media: q, addEventListener() {}, removeEventListener() {} } as MediaQueryList : real(q))
  }, installed)
  await page.reload()
}
scenes.push(
  shot('push-offer-desktop', 'Home in the installed app on a computer: a slim "Get notified when an agent writes to you" row below the agents, with Turn on notifications', 'home-channels', {
    motion: 'reduce', size: [1100, 760], path: '/', ready: drawn, act: unasked(true),
    then: `${drawn} && !!document.querySelector('[data-testid=push-offer]')`,
  }),
  shot('push-switch-phone', 'Notifications on a phone: the "Notify me when an agent writes" switch below the reply sound, off', 'home-channels', {
    ...base, path: '/notifications', fullPage: true, ready: `!!document.querySelector('[data-testid=notifications]')`, act: unasked(false),
    then: `!!document.querySelector('[data-testid=push-row][data-support=ok]')`,
  }),
)
