// Home after the computer was off for hours: one quiet line above the agents saying what was skipped. The stage has
// no real gap, so the scene answers GET /api/gap-notice itself with an invented record (UTC times, the stage browser's
// zone, so the picture reads "12:32 AM to 6:39 AM").

import { shot, type Scene } from '../scene-kit.ts'

const at = (h: number, m: number): number => { const d = new Date(); d.setUTCHours(h, m, 0, 0); return d.getTime() }
const record = {
  id: at(0, 32), from: at(0, 32), to: at(6, 39), cause: 'off',
  skipped: [
    { agent: 'helperbot', name: 'morning-brief', count: 1, first: at(3, 0) },
    { agent: 'helperbot', name: 'hourly-check', count: 5, first: at(1, 0) },
    { agent: 'notesbot', name: 'weekly-digest', count: 1, first: at(4, 30) },
    { agent: 'notesbot', name: 'tidy-inbox', count: 1, first: at(5, 0) },
  ],
  skippedRuns: 8, skippedNames: 4, late: 1, missed: 3,
}
/** Background running is on, so its own warning is not in the picture. */
const answer = { '**/api/gap-notice': { notice: record }, '**/api/background': { running: true, message: null, command: '' } }
const shown = `!!document.querySelector('[data-testid=gap-notice]') && !/Loading|Inspecting|Looking…/.test(document.body.innerText)`

export const scenes: Scene[] = [
  shot('gap-notice-phone', 'Home after the computer was off for hours: one quiet line saying which runs were skipped, with a × to hide it (phone)', 'home-channels', {
    motion: 'reduce', size: [390, 844], path: '/', ready: shown, answer,
  }),
  shot('gap-notice-desktop', 'Home after the computer was off for hours: one quiet line saying which runs were skipped, with a × to hide it (desktop)', 'home-channels', {
    motion: 'reduce', size: [1100, 760], path: '/', ready: shown, answer,
  }),
]
