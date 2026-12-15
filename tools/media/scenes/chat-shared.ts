// The Shared view in a bot's Chat (stages/chat-shared.ts): Media grid, Files list, and Links list on a phone, plus desktop.

import type { Page } from 'playwright-core'
import { COMPOSER_NOISE, shot, type Scene, tabOpen } from '../scene-kit.ts'

const BOT = 'helperbot'
const base = { motion: 'reduce', clock: 'paused', maxChanged: COMPOSER_NOISE, path: `/bot/${BOT}` } as const
const phone: [number, number] = [390, 844]
const desktop: [number, number] = [1280, 800]

// Shared is an item of the agent's page menu (the header button only shows in the canvas frame).
const ready = `${tabOpen('Chat')} && !!document.querySelector('[data-testid="bot-menu-button"]')`
const openShared = async (page: Page): Promise<void> => {
  const button = page.locator('[data-testid="chat-shared-button"]:visible')
  if (await button.count()) await button.first().click()
  else {
    await page.locator('[data-testid="bot-menu-button"]:visible').first().click()
    await page.locator('[data-testid="menu-shared"]').click()
  }
}
const mediaReady = `!!document.querySelector('[data-testid="shared-media-grid"]')
  && [...document.querySelectorAll('[data-testid="shared-media-grid"] img')].every(i => i.complete && i.naturalWidth > 0)`

export const scenes: Scene[] = [
  shot('chat-shared-media-phone', "An agent's Chat Shared view: Media grid of photos and videos, newest first (phone)", 'chat-shared', {
    ...base,
    size: phone,
    ready,
    act: openShared,
    then: mediaReady,
  }),
  shot('chat-shared-files-phone', "An agent's Chat Shared view: Files list with name, size and date (phone)", 'chat-shared', {
    ...base,
    size: phone,
    ready,
    act: async page => {
      await openShared(page)
      await page.locator('[data-testid="shared-tab-files"]').click()
    },
    then: `!!document.querySelector('[data-testid="shared-files-list"]')`,
  }),
  shot('chat-shared-links-phone', "An agent's Chat Shared view: Links list with host and message snippet (phone)", 'chat-shared', {
    ...base,
    size: phone,
    ready,
    act: async page => {
      await openShared(page)
      await page.locator('[data-testid="shared-tab-links"]').click()
    },
    then: `!!document.querySelector('[data-testid="shared-links-list"]')`,
  }),
  shot('chat-shared-desktop', "An agent's Chat Shared view: slide-over Media grid beside the chat (desktop)", 'chat-shared', {
    ...base,
    size: desktop,
    ready,
    act: openShared,
    then: mediaReady,
  }),
]
