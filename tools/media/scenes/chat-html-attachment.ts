// An HTML attachment card and its full-screen viewer on a phone.

import { COMPOSER_NOISE, shot, tabOpen, text, type Scene } from '../scene-kit.ts'

const stage = 'chat-html-attachment'
const ready = `${tabOpen('Chat')} && ${text('Seedling tracker.html')} && ${text('Open page')}`
const base = {
  path: '/bot/helperbot',
  size: [390, 844] as [number, number],
  motion: 'reduce',
  clock: 'fixed',
  maxChanged: COMPOSER_NOISE,
  storage: { 'sya:picture-nudge-off:helperbot': '1' },
  ready,
} as const

export const scenes: Scene[] = [
  shot('chat-html-card-phone', 'An HTML attachment card in chat with its name, size and actions (phone)', stage, base),
  shot('chat-html-viewer-phone', 'A seedling tracker opened in the full-screen HTML attachment viewer (phone)', stage, {
    ...base,
    act: async page => {
      await page.getByRole('button', { name: 'Open page', exact: true }).click()
      await page.frameLocator('[data-page="true"] iframe[title="Seedling tracker.html"]').getByRole('heading', { name: 'Seedling tracker' }).waitFor()
      await page.getByRole('dialog').waitFor({ state: 'detached' })
    },
    final: `document.querySelector('iframe[title="Seedling tracker.html"]')?.getAttribute('sandbox') === 'allow-scripts'`,
  }),
  shot('chat-html-beside-desktop', 'A seedling tracker opened beside the chat in the right side pane, the conversation still usable (wide screen)', stage, {
    ...base,
    size: [1440, 900] as [number, number],
    act: async page => {
      await page.getByRole('button', { name: 'Open page', exact: true }).click()
      await page.getByRole('button', { name: 'Open beside', exact: true }).click()
      await page.frameLocator('[data-page="true"] iframe[title="Seedling tracker.html"]').getByRole('heading', { name: 'Seedling tracker' }).waitFor()
      await page.getByRole('dialog').waitFor({ state: 'detached' })
    },
    final: `document.querySelector('[data-page="true"] iframe[title="Seedling tracker.html"]')?.getAttribute('sandbox') === 'allow-scripts'`,
  }),
]
