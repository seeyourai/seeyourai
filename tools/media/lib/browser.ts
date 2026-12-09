// The browser the pictures are taken in: Chrome, headless, driven by playwright-core. Software
// WebGL (swiftshader), so the 3D buddy draws the same on any machine, with or without a GPU.

import { existsSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, type Browser, type Page } from 'playwright-core'

// The made-up host names of the example machines resolve to this machine in this browser only: a
// page opened by name is plain http on a name that is not loopback, so no secure context.
const FLAGS = ['--mute-audio', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--hide-scrollbars', '--font-render-hinting=none',
  '--host-resolver-rules=MAP demo-host 127.0.0.1, MAP demo-mac 127.0.0.1',
  // Live talk needs a microphone: a fake one, so a page on loopback has one and a page on demo-host (no secure context) still has none.
  '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']

/** Chrome or Chromium: SEEYOURAI_MEDIA_CHROME, then the system's, then playwright's own download. */
export function findChrome(env = process.env): string {
  const given = env.SEEYOURAI_MEDIA_CHROME
  if (given) {
    if (!existsSync(given)) throw new Error(`SEEYOURAI_MEDIA_CHROME=${given}: no such file`)
    return given
  }
  const system = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    join(homedir(), 'Applications/Google Chrome.app/Contents/MacOS/Google Chrome'),
    ...['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser'].map(n => Bun.which(n) ?? ''),
  ]
  const found = system.find(p => p && existsSync(p))
  if (found) return found
  // playwright's cache: ~/Library/Caches/ms-playwright (macOS) or ~/.cache/ms-playwright.
  const own = (() => {
    try { return chromium.executablePath() } catch { return '' }
  })()
  if (own && existsSync(own)) return own
  for (const cache of [env.PLAYWRIGHT_BROWSERS_PATH, join(homedir(), 'Library/Caches/ms-playwright'), join(homedir(), '.cache/ms-playwright')]) {
    if (!cache || !existsSync(cache)) continue
    for (const d of readdirSync(cache).filter(d => /^chromium-\d+$/.test(d)).sort().reverse()) {
      for (const sub of ['chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing', 'chrome-mac/Chromium.app/Contents/MacOS/Chromium', 'chrome-linux64/chrome', 'chrome-linux/chrome']) {
        const p = join(cache, d, sub)
        if (existsSync(p)) return p
      }
    }
  }
  throw new Error('no Chrome or Chromium found: install Google Chrome, or set SEEYOURAI_MEDIA_CHROME to a Chrome binary, or run `bunx playwright-core install chromium`')
}

/** One second of silence as a WAV file, looped by Chrome's fake microphone: with the default beep the
 *  talk page's level meter moves all the time, so no picture of Live talk could be the same twice. */
function silence(): string {
  const dir = mkdtempSync(join(tmpdir(), 'seeyourai-media-mic-'))
  const file = join(dir, 'silence.wav')
  const rate = 16000
  const head = Buffer.alloc(44)
  head.write('RIFF', 0); head.writeUInt32LE(36 + rate * 2, 4); head.write('WAVEfmt ', 8); head.writeUInt32LE(16, 16)
  head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22); head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate * 2, 28)
  head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34); head.write('data', 36); head.writeUInt32LE(rate * 2, 40)
  writeFileSync(file, Buffer.concat([head, Buffer.alloc(rate * 2)]))
  return file
}

export const launch = (): Promise<Browser> => chromium.launch({ executablePath: findChrome(), headless: true, args: [...FLAGS, `--use-file-for-fake-audio-capture=${silence()}`] })

export interface View {
  width: number
  height: number
  /** Device pixels per CSS pixel. */
  scale?: number
  /** A phone: touch, mobile layout. */
  phone?: boolean
  /** The page's clock reads this and stands still; timers still run. Default: none set. */
  fixedTime?: number
  /** The page's clock reads this and does not move at all until the scene runs it (animations). */
  pausedTime?: number
  /** The page's clock reads this when it opens and then runs on at the real rate (a drag, whose release is judged by its speed, needs time to pass). */
  runningTime?: number
  /** Saved in the page's localStorage before it loads. */
  storage?: Record<string, string>
  /** prefers-reduced-motion. Default no-preference. */
  motion?: 'reduce'
  /** A script run in the page before its own, after the stage's (a stand-in for what a native app around the page would offer). */
  init?: string
}

/** No transitions, no blinking caret, the same "random" numbers every time. */
const STILL_CSS = '*,*::before,*::after{transition:none!important;animation-duration:0s!important;animation-delay:0s!important;animation-iteration-count:1!important;caret-color:transparent!important;scroll-behavior:auto!important}'
// The Home profile's "lock it down" banner is hidden unless a scene asks for it (its own scenes do):
// a new install is Locked and never shows it, so every other picture is of that.
const DEFAULT_STORAGE: Record<string, string> = { 'sya:access-banner-dismissed': '1' }
const INIT = (own: Record<string, string>, css: boolean, storage = { ...DEFAULT_STORAGE, ...own }) => `(() => {
  let s = 20261202; Math.random = () => (s = (s * 16807) % 2147483647) / 2147483647;
  try { for (const [k, v] of Object.entries(${JSON.stringify(storage)})) localStorage.setItem(k, v) } catch {}
  ${css ? `addEventListener('DOMContentLoaded', () => { const st = document.createElement('style'); st.textContent = ${JSON.stringify(STILL_CSS)}; document.head.append(st) })` : ''}
})()`

export async function openPage(browser: Browser, v: View & { stillCss?: boolean }): Promise<Page> {
  const ctx = await browser.newContext({
    viewport: { width: v.width, height: v.height },
    deviceScaleFactor: v.scale ?? 1,
    isMobile: !!v.phone,
    hasTouch: !!v.phone,
    timezoneId: 'UTC',
    locale: 'en-US',
    colorScheme: 'dark',
    reducedMotion: v.motion ?? 'no-preference',
  })
  await ctx.addInitScript(INIT(v.storage ?? {}, v.stillCss ?? true))
  if (v.init) await ctx.addInitScript(v.init)
  const page = await ctx.newPage()
  if (v.pausedTime !== undefined) {
    // install() alone lets the fake clock follow real time; pauseAt() is what stops it. Without it the
    // page's time at load (and so the buddy's pose) depended on how fast this machine was that run.
    await page.clock.install({ time: v.pausedTime - 1000 })
    await page.clock.pauseAt(v.pausedTime)
    ;(page as Page & { pausedAt?: number }).pausedAt = v.pausedTime
  }
  else if (v.runningTime !== undefined) await page.clock.install({ time: v.runningTime })
  else if (v.fixedTime !== undefined) await page.clock.setFixedTime(v.fixedTime)
  const errors: string[] = []
  page.on('pageerror', e => errors.push(e.message))
  ;(page as Page & { errors: string[] }).errors = errors
  return page
}

/**
 * Wait until the page is done: no request in flight (unless `network` is false), fonts loaded, images decoded, and nothing in the document has
 * changed for `quietMs`. A page that keeps changing fails after `timeoutMs`, never shot half-drawn.
 */
export async function settle(page: Page, o: { network?: boolean } = {}, quietMs = 700, timeoutMs = 20000): Promise<void> {
  // A scene that holds a request back has one in flight for good.
  if (o.network !== false) await page.waitForLoadState('networkidle')
  await page.evaluate(() => document.fonts.ready.then(() => undefined))
  const ok = await page.evaluate(async ([quiet, max]) => {
    const imgs = [...document.images].filter(i => !i.complete)
    await Promise.all(imgs.map(i => new Promise(r => { i.onload = i.onerror = r })))
    return await new Promise<boolean>(resolve => {
      let last = performance.now()
      const mo = new MutationObserver(() => { last = performance.now() })
      mo.observe(document, { subtree: true, childList: true, attributes: true, characterData: true })
      const start = performance.now()
      const tick = () => {
        const t = performance.now()
        if (t - last >= quiet) { mo.disconnect(); resolve(true) }
        else if (t - start > max) { mo.disconnect(); resolve(false) }
        else requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    })
  }, [quietMs, timeoutMs] as const)
  if (!ok) throw new Error(`${page.url()} kept changing for ${timeoutMs / 1000}s`)
}
