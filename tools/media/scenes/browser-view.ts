// Live browser view in the canvas pane: phone bottom sheet first, plus desktop side panel.

import type { Page } from 'playwright-core'
import { COMPOSER_NOISE, shot, type Scene } from '../scene-kit.ts'

const MEDIA_OWNER_TOKEN = 'media-owner-session-token'

const ready = `(() => {
  const root = document.querySelector('.canvas-browser')
  const text = root?.innerText ?? ''
  const address = root?.querySelector('input[aria-label="Address"]')
  return !!root?.querySelector('img')
    && text.includes('Live')
    && text.includes('Take over')
    && text.includes('Order #4821')
    && address instanceof HTMLInputElement
    && address.value.startsWith('http://127.0.0.1:4392/')
})()`

const setOwnerCookie = async (page: Page) => {
  const url = page.url()
  await page.context().addCookies([{ name: 'sya_session', value: MEDIA_OWNER_TOKEN, url }])
  await page.reload({ waitUntil: 'domcontentloaded' })
}

// Take over, switch "Add a note" on, tap the page near the total, and type: the pin of the stored note is already up.
const addNote = async (page: Page) => {
  await page.getByRole('button', { name: 'Take over' }).waitFor()
  await page.getByRole('button', { name: 'Take over' }).click()
  await page.getByRole('button', { name: 'Add a note' }).click()
  const surface = page.getByLabel('Click, scroll, or type on the page')
  await surface.waitFor()
  // Taking over gives the page the pane's size: until its picture has that shape it is drawn stretched.
  await page.waitForFunction(() => {
    const c = document.querySelector<HTMLCanvasElement>('.canvas-browser canvas')
    const r = c?.getBoundingClientRect()
    return !!c && !!r && r.height > 0 && Math.abs(c.width / c.height - r.width / r.height) < 0.02
  })
  await page.waitForTimeout(600)
  const box = (await surface.boundingBox())!
  await surface.click({ position: { x: box.width * 0.55, y: box.height * 0.5 } })
  await page.getByLabel('Note for the agent').fill('The total looks too high')
}

const noteReady = `(() => {
  const root = document.querySelector('.canvas-browser')
  return !!root?.querySelector('button[aria-label="Note 1"]') && root.querySelector('textarea[aria-label="Note for the agent"]')?.value === 'The total looks too high'
})()`

export const scenes: Scene[] = [
  shot('browser-view-phone', 'Live browser view in the canvas bottom sheet on a phone: Take over, address bar, back, forward, reload, and the streamed order page', 'browser-view', {
    path: '/talk?bot=helperbot',
    size: [390, 844],
    scale: 2,
    motion: 'reduce',
    clock: 'running',
    ready: `!!document.querySelector('.app')`,
    act: setOwnerCookie,
    then: ready,
    maxChanged: COMPOSER_NOISE,
  }),
  shot('browser-view-desktop', 'Live browser view in the right-hand canvas panel on desktop: Take over, address bar, back, forward, reload, beside the conversation', 'browser-view', {
    path: '/talk?bot=helperbot',
    size: [1280, 800],
    motion: 'reduce',
    clock: 'paused',
    ready: `!!document.querySelector('.app')`,
    act: setOwnerCookie,
    then: ready,
    maxChanged: COMPOSER_NOISE,
  }),
  shot('browser-view-phone-full', 'Live browser on a phone with the bottom sheet pulled all the way to the top: Live, Take over and the address bar stay, the page fills the rest', 'browser-view', {
    path: '/talk?bot=helperbot',
    size: [390, 844],
    scale: 2,
    motion: 'reduce',
    clock: 'running',
    ready: `!!document.querySelector('.app')`,
    act: async page => {
      await setOwnerCookie(page)
      await page.waitForFunction(ready)
      await page.getByRole('button', { name: 'Fill the screen with the browser' }).click()
      await page.waitForFunction(`document.querySelector('[data-snap="full"]')?.getBoundingClientRect().top <= 8`)
    },
    then: ready,
    maxChanged: COMPOSER_NOISE,
  }),
  shot('browser-popout-desktop', 'The live browser in a window of its own, opened from the pop-out button: the page fills the window, with Take over and the address bar on top', 'browser-view', {
    path: '/browser?bot=helperbot',
    size: [1280, 800],
    motion: 'reduce',
    clock: 'paused',
    ready: `!!document.querySelector('.app')`,
    act: setOwnerCookie,
    then: ready,
  }),
  shot('browser-controls-phone', 'Agent controls docked above the live browser showing example slides on a phone', 'browser-controls', {
    path: '/talk?bot=helperbot',
    size: [390, 844],
    phone: true,
    scale: 2,
    motion: 'reduce',
    clock: 'running',
    init: `document.cookie = ${JSON.stringify(`sya_session=${MEDIA_OWNER_TOKEN}; path=/`)}`,
    ready: `(() => {
      const bar = document.querySelector('[aria-label="Agent controls"]')
      const frame = document.querySelector('.canvas-browser canvas[aria-label*="Community garden"]:not(.hidden)')
      return !!frame && bar?.querySelectorAll('button:enabled').length === 3
        && bar.getBoundingClientRect().bottom <= frame.getBoundingClientRect().top
    })()`,
    maxChanged: COMPOSER_NOISE,
  }),
  shot('browser-takeover-phone', 'Live browser taken over on a phone: the page fills the whole screen with Hand back, a Keyboard button and the address bar on top, and no keyboard until a text field is tapped', 'browser-view', {
    path: '/talk?bot=helperbot',
    size: [390, 844],
    phone: true,
    scale: 2,
    motion: 'reduce',
    clock: 'running',
    init: `document.cookie = ${JSON.stringify(`sya_session=${MEDIA_OWNER_TOKEN}; path=/`)}`,
    ready: `!!document.querySelector('.app')`,
    act: async page => {
      await page.getByRole('button', { name: 'Take over' }).waitFor()
      await page.getByRole('button', { name: 'Take over' }).click()
      await page.getByRole('button', { name: 'Keyboard' }).waitFor()
      // The first pictures after a takeover still have the old shape: wait for the page at its new size.
      await page.waitForTimeout(2000)
    },
    then: `(() => {
      const root = document.querySelector('.canvas-browser')
      const r = root?.getBoundingClientRect()
      return !!r && r.top <= 1 && r.height >= window.innerHeight - 2 && !!root?.querySelector('button[aria-label="Keyboard"]')
    })()`,
    maxChanged: COMPOSER_NOISE,
  }),
  shot('browser-note-phone', 'Live browser taken over on a phone with "Add a note" on: one numbered pin on the order page and the note box open beside a second spot', 'browser-note', {
    path: '/talk?bot=helperbot',
    size: [390, 844],
    phone: true,
    scale: 2,
    motion: 'reduce',
    clock: 'running',
    init: `document.cookie = ${JSON.stringify(`sya_session=${MEDIA_OWNER_TOKEN}; path=/`)}`,
    ready: `!!document.querySelector('.app')`,
    act: addNote,
    then: noteReady,
    maxChanged: COMPOSER_NOISE,
  }),
  shot('browser-note-desktop', 'Live browser in the canvas panel on desktop with "Add a note" on: one numbered pin on the order page and the note box open beside a second spot', 'browser-note', {
    path: '/talk?bot=helperbot',
    size: [1280, 800],
    motion: 'reduce',
    clock: 'paused',
    ready: `!!document.querySelector('.app')`,
    act: async page => { await setOwnerCookie(page); await addNote(page) },
    then: noteReady,
    maxChanged: COMPOSER_NOISE,
  }),
]
