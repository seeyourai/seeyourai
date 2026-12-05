// "Did they run?" on the Schedules page (stages/schedule-runs.ts): one ran, one got no reply, one
// an error, one never reached the bot.

import { shot, type Scene } from '../scene-kit.ts'

const READY = `document.querySelectorAll('.run-row').length === 4 && !!document.querySelector('.runs-summary')`

export const scenes: Scene[] = [
  shot('schedule-runs', 'Schedules: did each schedule run today, and why not', 'schedule-runs', { motion: 'reduce', path: '/schedules', size: [1340, 900], ready: READY, clip: '.card:has(.runs-summary)', pad: [40, 12, 12] }),
  shot('schedule-runs-phone', 'Did they run, on a phone', 'schedule-runs', { motion: 'reduce', path: '/schedules', size: [390, 844], ready: READY }),
]
