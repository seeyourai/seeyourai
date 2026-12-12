// The Schedules page with the built-in nightly memory pass (stages/schedule-dreaming.ts): on, with one
// pass that ended in an error, skipped for an agent with its own schedule, off for a locked-down one.

import { shot, type Scene } from '../scene-kit.ts'

const READY = `document.querySelectorAll('.run-row').length >= 5 && document.querySelectorAll('[data-testid=built-in-badge]').length === 4 && document.body.innerText.includes('Login expired')`

export const scenes: Scene[] = [
  shot('schedule-builtin-phone', 'Schedules: the built-in nightly memory pass, on, failed, skipped and off (phone)', 'schedule-dreaming', {
    motion: 'reduce', path: '/schedules?view=list', size: [390, 1500], ready: READY, trim: true,
  }),
  shot('schedule-builtin-desktop', 'Schedules: the built-in nightly memory pass, on, failed, skipped and off (desktop)', 'schedule-dreaming', {
    motion: 'reduce', path: '/schedules?view=list', size: [1100, 900], ready: READY, trim: true,
  }),
]
