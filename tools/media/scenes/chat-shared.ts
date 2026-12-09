// The Shared view in a bot's Chat (stages/chat-shared.ts): Media grid, Files list, and Links list on a phone, plus desktop.

import { COMPOSER_NOISE, shot, type Scene } from '../scene-kit.ts'

const BOT = 'helperbot'
const base = { motion: 'reduce', clock: 'paused', maxChanged: COMPOSER_NOISE, path: `/bot/${BOT}` } as const
const phone: [number, number] = [390, 844]
const desktop: [number, number] = [1280, 800]

const ready = `document.querySelector('.bot-tab.on')?.textContent === 'Chat' && !!document.querySelector('[data-testid="chat-shared-button"]')`
const mediaReady = `!!document.querySelector('[data-testid="shared-media-grid"]')
  && [...document.querySelectorAll('[data-testid="shared-media-grid"] img')].every(i => i.complete && i.naturalWidth > 0)`

export const scenes: Scene[] = [
  shot('chat-shared-media-phone', "A bot's Chat Shared view: Media grid of photos and videos, newest first (phone)", 'chat-shared', {
    ...base,
    size: phone,
    ready,
    act: `document.querySelector('[data-testid="chat-shared-button"]').click()`,
    then: mediaReady,
  }),
  shot('chat-shared-files-phone', "A bot's Chat Shared view: Files list with name, size and date (phone)", 'chat-shared', {
    ...base,
    size: phone,
    ready,
    act: async page => {
      await page.locator('[data-testid="chat-shared-button"]').click()
      await page.locator('[data-testid="shared-tab-files"]').click()
    },
    then: `!!document.querySelector('[data-testid="shared-files-list"]')`,
  }),
  shot('chat-shared-links-phone', "A bot's Chat Shared view: Links list with host and message snippet (phone)", 'chat-shared', {
    ...base,
    size: phone,
    ready,
    act: async page => {
      await page.locator('[data-testid="chat-shared-button"]').click()
      await page.locator('[data-testid="shared-tab-links"]').click()
    },
    then: `!!document.querySelector('[data-testid="shared-links-list"]')`,
  }),
  shot('chat-shared-desktop', "A bot's Chat Shared view: slide-over Media grid beside the chat (desktop)", 'chat-shared', {
    ...base,
    size: desktop,
    ready,
    act: `document.querySelector('[data-testid="chat-shared-button"]').click()`,
    then: mediaReady,
  }),
]
