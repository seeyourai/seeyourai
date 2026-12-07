// The quiet app notice: Home's one slim row (an update in the Android app, or "Get the Android app" in
// an Android browser) and the Notifications page's "up to date" line. The stage serves no Android build, so the scene
// answers GET /api/android/latest itself, and fakes what an app or an Android browser would give the
// page (window.seeyourai, the user agent) before the page loads, on a reload.

import type { Page } from 'playwright-core'
import { shot, type Scene } from '../scene-kit.ts'

const LATEST = { versionCode: 26121799, versionName: '2026.12.17', sha256: 'a'.repeat(64), size: 1000, file: 'seeyourai-android.apk' }
const answer = { '**/api/android/latest': LATEST }
const drawn = `!!document.querySelector('.app') && !/Loading|Inspecting|Looking…/.test(document.body.innerText)`

/** A page that is in the app: `window.seeyourai` as the app gives it, answering app.checkUpdate with `update`. */
const inApp = (update: object, updateCap = 1) => async (page: Page) => {
  await page.addInitScript(([u, c]) => {
    (window as unknown as { seeyourai: unknown }).seeyourai = {
      shellVersion: '2026.12.16', bridgeVersion: 1, platform: 'android', capabilities: { call: 4, update: c },
      call: async () => u, on: () => () => {},
    }
  }, [update, updateCap] as [object, number])
  await page.reload()
}
const androidBrowser = async (page: Page) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', { get: () => 'Mozilla/5.0 (Linux; Android 15; Phone) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36' }))
  await page.reload()
}

const base = { motion: 'reduce', size: [390, 844] as [number, number], answer } as const

export const scenes: Scene[] = [
  shot('app-notice-update-phone', 'Home in the Android app: a slim "App update available" row below the bots, with its Update button', 'home-channels', {
    ...base, path: '/', ready: drawn, act: inApp({ available: true, versionName: '2026.12.17', versionCode: 26121799 }, 2),
    then: `${drawn} && !!document.querySelector('[data-testid=app-notice][data-kind=update]')`,
  }),
  shot('app-notice-get-phone', 'Home in an Android browser: a slim "Get the Android app" row below the bots', 'home-channels', {
    ...base, path: '/', ready: drawn, act: androidBrowser,
    then: `${drawn} && !!document.querySelector('[data-testid=app-notice][data-kind=get]')`,
  }),
  shot('app-notice-uptodate-phone', 'Notifications in the Android app: a quiet "up to date" line with the installed version', 'home-channels', {
    ...base, path: '/notifications', fullPage: true, ready: `!!document.querySelector('[data-testid=notifications]')`, act: inApp({ available: false }),
    then: `!!document.querySelector('[data-testid=app-notice][data-kind=uptodate]')`,
  }),
]

// The "Open in app" bar: only an Android phone browser shows it. The headless browser is neither, so
// the scene gives the page an Android user agent and a finger (a coarse pointer) before it loads.
const phoneBrowser = async (page: Page) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'userAgent', { get: () => 'Mozilla/5.0 (Linux; Android 15; Phone) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36' })
    const mm = window.matchMedia.bind(window)
    window.matchMedia = (q: string) => (q.includes('pointer: coarse') ? new Proxy(mm(q), { get: (t, k) => (k === 'matches' ? true : typeof t[k as keyof MediaQueryList] === 'function' ? (t[k as keyof MediaQueryList] as () => unknown).bind(t) : t[k as keyof MediaQueryList]) }) : mm(q))
  })
  await page.reload()
}

scenes.push(
  shot('open-in-app-phone', 'Home in an Android phone browser: a slim "Open this page in the app" bar under the header, with its Open in app button and a hide cross', 'home-channels', {
    ...base, answer: {}, path: '/', ready: drawn, act: phoneBrowser,
    then: `${drawn} && !!document.querySelector('[data-testid=open-in-app]')`,
  }),
)
