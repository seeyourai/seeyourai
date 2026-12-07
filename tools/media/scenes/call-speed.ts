// How fast a Live call was answered (components/call-speed.tsx; stages/call-speed.ts), on a phone:
// the small figure under each of the bot's spoken answers in Talk's chat view, and the last one
// opened to show where its time went and how the recent turns compare, on two versions.

import { COMPOSER_NOISE, shot, type Scene } from '../scene-kit.ts'

// Hidden unless this device turns it on (More): the scene turns it on.
const base = { storage: { 'sya:call-speed': '1' }, motion: 'reduce', clock: 'fixed', maxChanged: COMPOSER_NOISE, path: '/talk?bot=helperbot', size: [390, 844] as [number, number] } as const
const drawn = `document.body.innerText.includes('light wind') && document.querySelectorAll('.call-speed button').length === 3`

export const scenes: Scene[] = [
  shot('talk-call-speed', 'Talk on a phone: under each spoken answer, how long after you went quiet it began; the last one opened shows each stage, the time from the end of the turn, the last 13 turns\' median and slowest tenth, and the same by version', 'call-speed', {
    ...base, ready: drawn,
    act: async page => { await page.locator('.call-speed button').last().click() },
    then: `!!document.querySelector('.call-speed-panel') && document.querySelector('.call-speed-panel').textContent.includes('2026.12.20')`,
  }),
]
