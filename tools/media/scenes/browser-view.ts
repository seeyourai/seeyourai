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
      const frame = document.querySelector('.canvas-browser img[alt*="Community garden"]')
      return !!frame && bar?.querySelectorAll('button:enabled').length === 3
        && bar.getBoundingClientRect().bottom <= frame.getBoundingClientRect().top
    })()`,
    maxChanged: COMPOSER_NOISE,
  }),
]
