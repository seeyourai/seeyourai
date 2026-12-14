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
    const handlers: Record<string, ((d: unknown) => void)[]> = {}
    ;(window as unknown as { seeyourai: unknown }).seeyourai = {
      shellVersion: '2026.12.16', bridgeVersion: 1, platform: 'android', capabilities: { call: 4, update: c },
      call: async (name: string) => {
        if (name === 'app.install') {
          setTimeout(() => {
            for (const fn of handlers['app.install'] || []) fn({ state: 'failed', message: 'install permission was not granted' })
          }, 50)
          return { started: true, versionName: '2026.12.17', versionCode: 26121799 }
        }
        return u
      },
      on: (event: string, fn: (d: unknown) => void) => {
        (handlers[event] = handlers[event] || []).push(fn)
        return () => {}
      },
    }
  }, [update, updateCap] as [object, number])
  await page.reload()
}

const tapInstallDenied = async (page: Page) => {
  await inApp({ available: true, versionName: '2026.12.17', versionCode: 26121799 }, 2)(page)
  await page.waitForSelector('[data-testid=app-install]')
  await page.click('[data-testid=app-install]')
}
const androidBrowser = async (page: Page) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', { get: () => 'Mozilla/5.0 (Linux; Android 15; Phone) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36' }))
  await page.reload()
}

const base = { motion: 'reduce', size: [390, 844] as [number, number], answer } as const

export const scenes: Scene[] = [
  shot('app-notice-update-phone', 'Home in the Android app: a slim "App update available" row below the agents, with its Update button', 'home-channels', {
    ...base, path: '/', ready: drawn, act: inApp({ available: true, versionName: '2026.12.17', versionCode: 26121799 }, 2),
    then: `${drawn} && !!document.querySelector('[data-testid=app-notice][data-kind=update]')`,
  }),
  shot('app-notice-get-phone', 'Home in an Android browser: a slim "Get the Android app" row below the agents', 'home-channels', {
    ...base, path: '/', ready: drawn, act: androidBrowser,
    then: `${drawn} && !!document.querySelector('[data-testid=app-notice][data-kind=get]')`,
  }),
  shot('app-notice-uptodate-phone', 'Notifications in the Android app: a quiet "up to date" line with the installed version', 'home-channels', {
    ...base, path: '/notifications', fullPage: true, ready: `!!document.querySelector('[data-testid=notifications]')`, act: inApp({ available: false }),
    then: `!!document.querySelector('[data-testid=app-notice][data-kind=uptodate]')`,
  }),
  shot('app-notice-install-denied-phone', 'More in the Android app: after returning without install permission, the row resets to Update with a plain message (phone)', 'home-channels', {
    ...base, path: '/notifications', fullPage: true, ready: `!!document.querySelector('[data-testid=notifications]')`, act: tapInstallDenied,
    then: `!!document.querySelector('[data-testid=app-install]') && /Install permission was not granted/.test(document.querySelector('[data-testid=app-notice]')?.textContent || '')`,
  }),
  shot('app-notice-install-denied-desktop', 'More in the Android app: after returning without install permission, the row resets to Update with a plain message (desktop)', 'home-channels', {
    ...base, size: [1100, 760], path: '/notifications', fullPage: true, ready: `!!document.querySelector('[data-testid=notifications]')`, act: tapInstallDenied,
    then: `!!document.querySelector('[data-testid=app-install]') && /Install permission was not granted/.test(document.querySelector('[data-testid=app-notice]')?.textContent || '')`,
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

// The phone's Menu inside the Android app: a "Computers" row (capability `computers`) that opens the app's switcher.
const withComputers = async (page: Page) => {
  await page.addInitScript(() => {
    ;(window as unknown as { seeyourai: unknown }).seeyourai = {
      shellVersion: '2026.12.17', bridgeVersion: 1, platform: 'android', capabilities: { call: 4, update: 2, computers: 1 },
      call: async () => ({ available: false }),
      on: () => () => {},
    }
  })
  await page.reload()
}

scenes.push(
  shot('app-computers-menu-phone', 'The phone Menu inside the Android app: a Switch computer row with "Open another computer saved in the app", above Back, Forward and Reload', 'home-channels', {
    ...base, answer: {}, scale: 2, path: '/', ready: `${drawn} && !!document.querySelector('.menu-btn')`, act: async page => {
      await withComputers(page)
      await page.locator('.menu-btn').click()
      await page.waitForSelector('[data-slot="sidebar"][data-mobile="true"] .ctl.computers')
      await page.locator('.ctl.computers').scrollIntoViewIfNeeded()
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
      await page.waitForTimeout(500)
    },
    then: `!!document.querySelector('.ctl.computers') && document.getAnimations().every(a => a.playState !== 'running')`,
  }),
)

// Computers, "This harness": the lasting Android app row beside the release info, in an Android browser
// (a build on offer, "Get the Android app") and in the app (a newer build, "Update the app"). The
// harness answer and the brain folder are stood in for, so no real path or checkout shows.
const harness = {
  '**/api/harness/update*': { dir: '~/demo/seeyourai', version: '2026.12.40', sha: 'abc1234', branch: 'main', run: null, checkedAt: new Date(Date.UTC(2026, 11, 2, 14, 30)).toISOString(), target: 'main', available: false, blocked: null },
  '**/api/brain-folder': { path: '~/demo', source: 'config', exists: true, isGitRepo: true, remote: null, contents: { bots: 2, boards: 1, skills: 2 }, homes: [{ path: '~/demo', count: 2, isGitRepo: true, agents: ['helperbot', 'gardenbot'] }], canChange: true },
}
const harnessShot = (act: (page: Page) => Promise<void>, row: string) => ({
  ...base, answer: { ...answer, ...harness }, path: '/machines/this-computer?section=settings', act,
  init: "document.cookie = 'sya_session=example-media-owner; Path=/'",
  ready: `!!document.querySelector('[data-testid=harness-update]')`,
  then: `!!document.querySelector('[data-testid=android-app-row][data-action=${row}]')`,
  clip: '[data-testid=harness-update]',
})

scenes.push(
  shot('machines-android-app-get-phone', 'Computers, This harness, in an Android browser: the Android app row with the latest version and a "Get the Android app" button (phone)', 'computers', harnessShot(androidBrowser, 'link')),
  shot('machines-android-app-update-phone', 'Computers, This harness, in the Android app: the Android app row with installed and latest versions and an "Update the app" button (phone)', 'computers',
    harnessShot(inApp({ available: true, versionName: '2026.12.17', versionCode: 26121799 }, 2), 'install')),
)
