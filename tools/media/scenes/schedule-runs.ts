// The Schedules page (stages/schedule-runs.ts): "Did they run?" with its filters, and one
// schedule's own page. helperbot has four schedules (one ran, one got no reply, one an error, one
// never reached it), alpha two.

import { shot, type Scene } from '../scene-kit.ts'

const ROWS = 6
const READY = `document.querySelectorAll('.run-row').length === ${ROWS} && !!document.querySelector('.runs-summary')`
/** What the list remembers (src/ui/schedule-list.ts PREFS_KEY): one bot, problems first. */
const LIST_PREFS = { 'sya:schedules-list': JSON.stringify({ bot: 'helperbot', problemsFirst: true }) }
const DETAIL = `!!document.querySelector('[data-testid=prompt]') && !!document.querySelector('[data-testid=runs] .run-err')`

export const scenes: Scene[] = [
  shot('schedule-runs', 'Schedules: did each schedule run today, and why not', 'schedule-runs', { motion: 'reduce', path: '/schedules', size: [1340, 900], ready: READY, clip: '.card:has(.runs-summary)', pad: [40, 12, 12] }),
  shot('schedule-runs-phone', 'Did they run, on a phone', 'schedule-runs', { motion: 'reduce', path: '/schedules', size: [390, 844], ready: READY }),
  shot('schedule-list-desktop', 'Schedules: one bot, problems first (desktop)', 'schedule-runs', {
    motion: 'reduce', path: '/schedules', size: [1100, 540], storage: LIST_PREFS,
    ready: `document.querySelectorAll('.run-row').length === 4 && !!document.querySelector('[data-testid=problems-first][aria-checked=true]')`,
    final: `[...document.querySelectorAll('.run-name')].map(e => e.textContent).slice(0, 3).join() === 'inbox-digest,nightly-backup,tidy-notes'`,
    trim: true,
  }),
  shot('schedule-list-phone', 'Schedules: one bot, problems first (phone)', 'schedule-runs', {
    motion: 'reduce', path: '/schedules', size: [390, 844], storage: LIST_PREFS,
    ready: `document.querySelectorAll('.run-row').length === 4 && !!document.querySelector('[data-testid=problems-first][aria-checked=true]')`,
    trim: true,
  }),
  shot('schedule-detail-desktop', "One schedule's page: prompt, timing and runs (desktop)", 'schedule-runs', {
    motion: 'reduce', path: '/schedules/helperbot/tidy-notes', size: [1100, 1380], ready: DETAIL, trim: true,
  }),
  shot('schedule-detail-phone', "One schedule's page: prompt, timing and runs (phone)", 'schedule-runs', {
    motion: 'reduce', path: '/schedules/helperbot/tidy-notes', size: [390, 1740], ready: DETAIL, trim: true,
  }),
]
