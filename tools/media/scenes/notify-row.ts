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
  shot('notify-offer-phone', 'Home in the Android app: a slim "Get notified when a bot writes" row below the bots, with Turn on', 'home-channels', {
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
  shot('reply-sound-phone', 'Notifications on a phone: the "Play a sound when a bot replies" switch, turned on', 'home-channels', {
    ...base, path: '/notifications', fullPage: true, ready: `!!document.querySelector('[data-testid=notifications]')`, act: soundOn,
    then: `!!document.querySelector('[data-testid=reply-sound][data-on=true]')`,
  }),
)

// Which bots notify: one switch each on Notifications, one bot narrowed to urgent only, one off. The phone
// app's own message notifications row (above it) is the same page in the app.
scenes.push(
  shot('notify-per-bot-phone', 'Notifications on a phone: "Bots that notify you", a switch for each bot, gardenbot on for urgent only, notesbot off', 'home-channels', {
    ...base, path: '/notifications', fullPage: true, ready: `!!document.querySelector('[data-testid=notifications]')`, act: inApp(on),
    then: `document.querySelectorAll('[data-testid=bot-notify-item]').length === 3`,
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
  shot('push-offer-desktop', 'Home in the installed app on a computer: a slim "Get notified when a bot writes to you" row below the bots, with Turn on notifications', 'home-channels', {
    motion: 'reduce', size: [1100, 760], path: '/', ready: drawn, act: unasked(true),
    then: `${drawn} && !!document.querySelector('[data-testid=push-offer]')`,
  }),
  shot('push-switch-phone', 'Notifications on a phone: the "Notify me when a bot writes" switch below the reply sound, off', 'home-channels', {
    ...base, path: '/notifications', fullPage: true, ready: `!!document.querySelector('[data-testid=notifications]')`, act: unasked(false),
    then: `!!document.querySelector('[data-testid=push-row][data-support=ok]')`,
  }),
)
