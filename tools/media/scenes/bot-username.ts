// A bot's Settings: the Username section (stage `bots`, helperbot). Rename is previewed, listing what changes
// and what does not, before anything is saved; nothing is saved in the picture.

import { pair, type Scene } from '../scene-kit.ts'

const onSettings = `!!document.querySelector('[data-testid="bot-username"]') && !/Loading|Looking…/.test(document.body.innerText)`

export const scenes: Scene[] = [
  ...pair('bot-username-preview', "A bot's Username setting after Preview: what the change does (the address changes, the old username keeps arriving, its ID, folder and session stay)", 'bots', {
    path: '/bot/helperbot/settings', motion: 'reduce', clock: 'paused', maxChanged: 1000,
    ready: onSettings,
    act: async page => {
      await page.getByTestId('bot-username-open').click()
      await page.getByTestId('bot-new-username').fill('gardener')
      await page.getByRole('button', { name: 'Preview' }).click()
    },
    then: `!!document.querySelector('[data-testid="bot-username-changes"]')`,
    clip: '[data-testid="bot-username"]', pad: [10, 10, 10],
  }),
]
