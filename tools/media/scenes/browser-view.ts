// Live browser view in the canvas pane: phone bottom sheet first, plus desktop side panel.

import type { Page } from 'playwright-core'
import { COMPOSER_NOISE, shot, type Scene } from '../scene-kit.ts'

const MEDIA_OWNER_TOKEN = 'media-owner-session-token'

const ready = `!!document.querySelector('.canvas-browser img') && (document.querySelector('.canvas-browser')?.innerText ?? '').includes('Live') && (document.querySelector('.canvas-browser')?.innerText ?? '').includes('Order #4821')`

const setOwnerCookie = async (page: Page) => {
  const url = page.url()
  await page.context().addCookies([{ name: 'sya_session', value: MEDIA_OWNER_TOKEN, url }])
  await page.reload({ waitUntil: 'domcontentloaded' })
}

export const scenes: Scene[] = [
  shot('browser-view-phone', 'Live browser view in the canvas bottom sheet on a phone: Live dot, page title and URL, and the streamed order page', 'browser-view', {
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
  shot('browser-view-desktop', 'Live browser view in the right-hand canvas panel on desktop beside the conversation', 'browser-view', {
    path: '/talk?bot=helperbot',
    size: [1280, 800],
    motion: 'reduce',
    clock: 'paused',
    ready: `!!document.querySelector('.app')`,
    act: setOwnerCookie,
    then: ready,
    maxChanged: COMPOSER_NOISE,
  }),
]
