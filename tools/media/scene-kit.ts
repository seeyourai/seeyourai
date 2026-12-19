// What a scene is, and `shot`, which describes most of them: open a page of an example machine's
// dashboard, wait until it shows what the picture is of, maybe do something to it, and take the
// picture. scenes/*.ts use it; media.ts runs them. Nothing here starts a browser, so the scene list
// and its test can read it cheaply.

import type { Page } from 'playwright-core'
import { STAGES, type StageDef, type StageName } from './stages.ts'

export interface SceneEnv {
  /** Opens a page at `path` of what the scene runs on. */
  page(o: PageOpts): Promise<Page>
  /** Waits until a page has stopped changing (lib/browser.ts). */
  settle(page: Page, o?: { network?: boolean }): Promise<void>
  /** The stage's address on 127.0.0.1, or the docs'. */
  url: string
  /** The same dashboard by its made-up host name: plain http on a name that is not loopback. */
  hostUrl: string
}

export interface PageOpts {
  url: string
  width: number
  height: number
  scale?: number
  phone?: boolean
  storage?: Record<string, string>
  /**
   * 'fixed': the clock reads NOW and stands still, timers run (pages). 'paused': it does not run
   * at all until the scene runs it (anything animated: the talk orb, an avatar, the buddy).
   * 'running': it reads NOW when the page opens and then goes on at the real rate (a gesture whose
   * handling reads the time, as dragging a sheet does).
   */
  clock: 'fixed' | 'paused' | 'running'
  /** prefers-reduced-motion. Default no-preference. */
  motion?: 'reduce'
  /** The viewer's own time zone (IANA); the example computer's is UTC. Default: UTC too. */
  timezone?: string
  /** Requests (URL globs) left unanswered: what is still coming when the picture is taken. */
  hold?: string[]
  /** Requests (URL globs) answered with this JSON instead of the dashboard. `{ __status, body }` answers with that HTTP status. A function gets the dashboard's real JSON and returns what the page sees instead. */
  answer?: Record<string, unknown>
  /** A script run in the page before its own: a stand-in for what the native app around the page offers (APP_BRIDGE). */
  init?: string
}

export interface Scene {
  /** The file's name without its extension. */
  name: string
  /** The file in docs/media it makes. */
  file: string
  about: string
  /** What it runs on: an example machine (stages.ts). */
  stage: StageName
  /** Pixels that may differ and still be the same picture, where this scene's own noise is above the default (lib/compare.ts). */
  maxChanged?: number
  shoot(env: SceneEnv): Promise<Uint8Array>
}

/** How long a page may take to show what a scene waits for. */
const READY_MS = 30_000
/** A paused page is shot at this much page time after it opened, whatever it took to get ready. */
const SHOOT_AT_MS = 180_000

export interface Shot {
  path: string
  /** CSS px: the viewport. */
  size: [number, number]
  /** Device pixels per CSS pixel. Default 2. */
  scale?: number
  /** Touch and the mobile layout. Default: narrower than 500 px. */
  phone?: boolean
  /** Open it on the made-up host name instead of 127.0.0.1: no secure context, no microphone. */
  onHost?: boolean
  storage?: Record<string, string>
  clock?: PageOpts['clock']
  motion?: PageOpts['motion']
  timezone?: string
  hold?: string[]
  answer?: Record<string, unknown>
  /** See PageOpts.init. */
  init?: string
  /** A JS expression, truthy once the page shows what the picture is of. */
  ready: string
  /** Then this: a JS expression, or a step of its own. */
  act?: string | ((page: Page) => Promise<void>)
  /** After `act`: truthy once the page is ready for the picture. */
  then?: string
  /** Paused clock: the page time to shoot at, ms after it opened (default 180000). For a page that gives up on its own (live talk ends after 60 s of quiet). */
  shootAt?: number
  /** See Scene.maxChanged. */
  maxChanged?: number
  /** Truthy on the settled page, or the scene fails: what must still be true when the picture is taken. */
  final?: string
  /** The part to keep: a CSS selector, or a JS expression giving the element. The viewport when absent. */
  clip?: string | { js: string }
  /** CSS px around `clip` to keep too: [top, sides, bottom]. */
  pad?: [number, number, number]
  /** The whole page, as tall as it is. */
  fullPage?: boolean
  /** As tall as the page is, up to the viewport: no empty band under a short page. */
  trim?: boolean
}

/**
 * Pixels that may differ between two renders of a page with a chat composer and still be the same
 * picture. The composer's placeholder text flips between two renderings of its anti-aliasing, run
 * to run on identical code (the same page, 30 loads: two pictures, 550 px apart; across the whole
 * suite, up to 860 px; 5 December 2026), and nothing in the page's layout or the browser's raster
 * settings that was tried stopped it. Just above that.
 */
export const COMPOSER_NOISE = 1000

/** The same for a page with the 3D buddy: its lighting differs by up to 70 px between renders (5 December 2026). */
export const AVATAR_NOISE = 100

/** A JS expression: the page's text includes `s` (innerText follows text-transform). */
export const text = (s: string) => `document.body.innerText.includes(${JSON.stringify(s)})`
/**
 * A JS expression: an agent's page is open, on the tab `label` names (Chat, Board, Settings...), or on
 * any tab when there is no label. The page has no tab row since the trimmed chat look (#305), so the
 * tab is read from the address: `/bot/<name>` is Chat, `/bot/<name>/<tab>` the others.
 */
export const tabOpen = (label?: string) => `(() => {
  const [, page, , seg] = location.pathname.split('/')
  if (page !== 'bot' || !document.querySelector('[data-testid="bot-title"]')) return false
  const want = ${JSON.stringify(label?.toLowerCase() ?? '')}
  return !want || (want === 'chat' ? !seg && !!document.querySelector('.chat-scroll') : seg === want)
})()`
/** A JS expression: click the first `sel` whose text includes `label`. */
export const click = (sel: string, label: string) =>
  `[...document.querySelectorAll(${JSON.stringify(sel)})].find(e => e.textContent.includes(${JSON.stringify(label)})).click()`

/**
 * A stand-in for the Android app around the page (`window.seeyourai`, src/ui/app-call.ts) at call
 * capability 4: it takes every call, and says the call's sound is on the earpiece with a speaker
 * to switch to, so the call screen has its Speaker button. Answers come as microtasks, never
 * timers: a paused page clock does not hold them back.
 */
export const APP_BRIDGE = `(() => {
  const handlers = {}
  const emit = (e, d) => { for (const h of handlers[e] || []) h(d) }
  let speaker = false
  const audio = () => ({ speaker, speakerAvailable: true, route: speaker ? 'speaker' : 'earpiece' })
  window.seeyourai = {
    capabilities: { call: 4 },
    async call(name, args) {
      if (name === 'call.start') queueMicrotask(() => emit('call.audio', audio()))
      if (name === 'call.speaker') { speaker = !!(args && args.on); queueMicrotask(() => emit('call.audio', audio())); return audio() }
      return {}
    },
    on(e, h) { (handlers[e] = handlers[e] || []).push(h); return () => { handlers[e] = handlers[e].filter(x => x !== h) } },
  }
})()`

/**
 * A silent microphone made in the page (Web Audio), in place of Chrome's fake capture device: on
 * some machines that device never answers getUserMedia at all (seen on the Mac that makes these, 6
 * December 2026: a bare page waited for good, with system Chrome and playwright's own), and Live
 * then stays "Calling…". This one answers at once, on every machine. Silence, as the fake device's
 * file is: Live listens and hears nobody.
 */
export const MIC_STANDIN = `(() => {
  const md = navigator.mediaDevices
  if (!md) return
  md.getUserMedia = async () => {
    const ac = new AudioContext()
    const dest = ac.createMediaStreamDestination()
    const quiet = ac.createGain()
    quiet.gain.value = 0
    const tone = ac.createOscillator()
    tone.connect(quiet)
    quiet.connect(dest)
    tone.start()
    void ac.resume()
    return dest.stream
  }
})()`

/**
 * A JS expression: the hold button (big or small) says it is recording, so the recorder runs and the
 * recording bar's timer has begun. The bar shows from the press, but the recorder opens the microphone
 * in real time, later on a busy machine: wait for this before the page's clock moves.
 */
export const RECORDING = `!!document.querySelector('.psdk-hold[aria-pressed="true"], .chat-mic[aria-pressed="true"]')`

/** Tap the Talk header's Call button: Live talk starts. */
export async function tapCall(page: Page): Promise<void> {
  await page.locator('.talk-call-btn').click()
}

/** Until `expr` is truthy on the page. On a paused clock, the page's time runs in steps meanwhile. */
export async function until(page: Page, expr: string, paused: boolean, what: string): Promise<void> {
  const end = Date.now() + READY_MS
  for (;;) {
    if (paused) await page.clock.runFor(100)
    if (await page.evaluate(e => !!(0, eval)(e), expr).catch(() => false)) return
    if (Date.now() > end) {
      const shown = await page.evaluate(() => document.body?.innerText ?? '').catch(() => '')
      throw new Error(`timed out waiting for ${what}: ${expr}\n  the page reads: ${shown.replace(/\s+/g, ' ').slice(0, 600)}`)
    }
    await Bun.sleep(50)
  }
}

/** Run a paused page's clock until nothing in the document changes for a while. */
export async function settlePaused(page: Page, shootAtMs = SHOOT_AT_MS): Promise<void> {
  let last = ''
  let same = 0
  for (let i = 0; i < 200 && same < 8; i++) {
    await page.clock.runFor(100)
    await Bun.sleep(30)
    // Fonts and images change the layout without changing the document: they count as changes.
    const now = await page.evaluate(() => `${document.fonts.status} ${[...document.images].every(i => i.complete)} ${document.documentElement.outerHTML}`)
    same = now === last ? same + 1 : 0
    last = now
  }
  if (same < 8) throw new Error(`${page.url()} kept changing`)
  // How long the page took to get here depends on this machine, and an avatar moves with the page's
  // time: jump to the same moment every run, then a last stretch for whatever draws on a canvas.
  const at = (page as Page & { pausedAt?: number }).pausedAt
  if (at !== undefined) {
    const target = at + shootAtMs
    if (await page.evaluate(() => Date.now()) >= target) throw new Error(`${page.url()} took past ${shootAtMs / 1000}s of page time to settle`)
    await page.clock.pauseAt(target)
  }
  await page.clock.runFor(1500)
}

/** The picture of one page: see Shot. */
export async function takeShot(env: SceneEnv, s: Shot, stage?: StageName): Promise<Uint8Array> {
  const [width, height] = s.size
  const clock = s.clock ?? 'fixed'
  const paused = clock === 'paused'
  const page = await env.page({
    url: (s.onHost ? env.hostUrl : env.url) + s.path, width, height, scale: s.scale ?? 2, phone: s.phone ?? width < 500,
    storage: s.storage, clock, motion: s.motion, timezone: s.timezone, hold: s.hold, answer: stage ? { ...(STAGES[stage] as StageDef).answer, ...s.answer } : s.answer, init: s.init,
  })
  await until(page, s.ready, paused, 'the page')
  // Whatever sized itself to the window (a chat that fills it) measures again, now that the page is
  // drawn: measured while fonts and data were still arriving, it came out a few pixels off some runs.
  // Before the scene's own step, which may scroll what a new measurement would scroll back.
  await page.evaluate(() => { dispatchEvent(new Event('resize')) })
  // and let that measurement (next animation frame) land before the step.
  if (paused) await page.clock.runFor(100)
  else await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
  if (typeof s.act === 'string') await page.evaluate(e => { (0, eval)(e) }, s.act)
  else if (s.act) await s.act(page)
  if (s.then) await until(page, s.then, paused, 'the page after the step')
  if (paused) await settlePaused(page, s.shootAt)
  else await env.settle(page, { network: !s.hold?.length })
  // Measured once more now that the page has stopped changing: a chat that sizes itself to the window
  // was a pixel off on one run in six when it was measured only before the page was done.
  await page.evaluate(() => { dispatchEvent(new Event('resize')) })
  if (paused) await page.clock.runFor(300)
  else { await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))); await env.settle(page, { network: false }) }
  if (s.final && !(await page.evaluate(e => !!(0, eval)(e), s.final))) throw new Error(`${s.path}: no longer true when the picture was taken: ${s.final}`)
  if (s.clip) {
    const el = typeof s.clip === 'string' ? page.locator(s.clip).first() : (await page.evaluateHandle(e => (0, eval)(e), s.clip.js)).asElement()
    if (!el) throw new Error(`no element for ${JSON.stringify(s.clip)}`)
    if (!s.pad) return await el.screenshot({ type: 'png' })
    const box = await el.boundingBox()
    if (!box) throw new Error(`${JSON.stringify(s.clip)} is not on the page`)
    const [top, side, bottom] = s.pad
    return await page.screenshot({ type: 'png', clip: { x: box.x - side, y: box.y - top, width: box.width + 2 * side, height: box.height + top + bottom } })
  }
  if (s.trim) {
    const h = Math.min(await page.evaluate(() => document.documentElement.scrollHeight), height)
    return await page.screenshot({ type: 'png', clip: { x: 0, y: 0, width, height: h } })
  }
  return await page.screenshot({ type: 'png', fullPage: !!s.fullPage })
}

/** A scene that is one shot. */
export const shot = (name: string, about: string, stage: StageName, s: Shot): Scene =>
  ({ name, file: `${name}.webp`, about, stage, maxChanged: s.maxChanged, shoot: env => takeShot(env, s, stage) })

/** The same page on a desktop (1280 x 800) and a phone (390 x 844): <name>-desktop and <name>-phone. */
export const pair = (name: string, about: string, stage: StageName, s: Omit<Shot, 'size'>): Scene[] => [
  shot(`${name}-desktop`, `${about} (desktop)`, stage, { ...s, size: [1280, 800] }),
  shot(`${name}-phone`, `${about} (phone)`, stage, { ...s, size: [390, 844] }),
]
