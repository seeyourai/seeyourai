// The Schedules page (stages/schedule-runs.ts): "Did they run?" with its filters, and one
// schedule's own page. helperbot has four schedules (one ran, one got no reply, one an error, one
// never reached it), alpha two.

import type { Page } from 'playwright-core'
import { shot, type Scene } from '../scene-kit.ts'

const ROWS = 9
const READY = `document.querySelectorAll('.run-row').length === ${ROWS} && !!document.querySelector('.runs-summary')`
/** What the list remembers (src/ui/schedule-list.ts PREFS_KEY): one bot, problems first. */
const LIST_PREFS = { 'sya:schedules-list': JSON.stringify({ bot: 'helperbot', problemsFirst: true }) }
const DETAIL = `!!document.querySelector('[data-testid=prompt]') && !!document.querySelector('[data-testid=runs] .run-err')`

/** The New schedule form, filled in the way a person would: a title, every weekday at 07:30, a prompt. */
async function fillNewSchedule(page: Page): Promise<void> {
  await page.click('[data-testid=new-schedule]')
  await page.waitForSelector('[data-testid=schedule-form]')
  await page.fill('#sf-title', 'Water the plants')
  await page.click('[data-testid=sf-kind]')
  await page.getByRole('option', { name: 'Every weekday' }).click()
  await page.fill('#sf-time', '07:30')
  await page.fill('#sf-prompt', 'Remind me to water the plants on the balcony, and say if the forecast is dry for the week.')
}
/** The New schedule form switched to Once, with a date and time. */
async function fillOnceSchedule(page: Page): Promise<void> {
  await page.click('[data-testid=new-schedule]')
  await page.waitForSelector('[data-testid=schedule-form]')
  await page.fill('#sf-title', 'Dentist appointment')
  await page.click('[data-testid=sf-mode-once]')
  await page.waitForSelector('#sf-date')
  await page.fill('#sf-time', '08:00')
  await page.fill('#sf-prompt', 'Remind Alex about the dentist appointment.')
}
const FORM_READY = `!!document.querySelector('[data-testid=sf-preview]') && document.querySelector('[data-testid=sf-preview]').innerText.includes('Every weekday at 07:30') && document.querySelector('[data-testid=sf-preview]').innerText.includes('Next:')`
const ONCE_READY = `!!document.querySelector('[data-testid=sf-preview]') && document.querySelector('[data-testid=sf-preview]').innerText.includes('once,')`
const PAUSED_DETAIL = `!!document.querySelector('[data-testid=schedule-actions]') && !!document.querySelector('[data-testid=paused-badge]')`

export const scenes: Scene[] = [
  shot('schedule-runs', 'Schedules: did each schedule run today, and why not', 'schedule-runs', { motion: 'reduce', path: '/schedules', size: [1340, 900], ready: READY, clip: '[data-slot=card]:has(.runs-summary)', pad: [40, 12, 12] }),
  shot('schedule-runs-phone', 'Did they run, on a phone', 'schedule-runs', { motion: 'reduce', path: '/schedules', size: [390, 844], ready: READY }),
  shot('schedule-list-desktop', 'Schedules: one bot, problems first (desktop)', 'schedule-runs', {
    motion: 'reduce', path: '/schedules', size: [1100, 620], storage: LIST_PREFS,
    ready: `document.querySelectorAll('.run-row').length === 7 && !!document.querySelector('[data-testid=problems-first][aria-checked=true]')`,
    final: `[...document.querySelectorAll('.run-name')].map(e => e.textContent).slice(0, 3).join() === 'inbox-digest,nightly-backup,tidy-notes'`,
    trim: true,
  }),
  shot('schedule-list-phone', 'Schedules: one bot, problems first (phone)', 'schedule-runs', {
    motion: 'reduce', path: '/schedules', size: [390, 844], storage: LIST_PREFS,
    ready: `document.querySelectorAll('.run-row').length === 7 && !!document.querySelector('[data-testid=problems-first][aria-checked=true]')`,
    trim: true,
  }),
  shot('schedule-detail-desktop', "One schedule's page: prompt, timing and runs (desktop)", 'schedule-runs', {
    motion: 'reduce', path: '/schedules/helperbot/tidy-notes', size: [1100, 1380], ready: DETAIL, trim: true,
  }),
  shot('schedule-detail-phone', "One schedule's page: prompt, timing and runs (phone)", 'schedule-runs', {
    motion: 'reduce', path: '/schedules/helperbot/tidy-notes', size: [390, 1740], ready: DETAIL, trim: true,
  }),
  shot('schedule-new-desktop', 'New schedule: the form on a computer, with the time in words and the next three times', 'schedule-runs', {
    motion: 'reduce', path: '/schedules', size: [1100, 860], ready: READY, act: fillNewSchedule, then: FORM_READY,
    final: `!!document.querySelector('[data-testid=sf-save]')`,
  }),
  shot('schedule-new-phone', 'New schedule: the form on a phone', 'schedule-runs', {
    motion: 'reduce', path: '/schedules', size: [390, 844], ready: READY, act: fillNewSchedule, then: FORM_READY,
    final: `!!document.querySelector('[data-testid=sf-save]')`,
  }),
  shot('schedule-once-phone', 'New schedule: Once mode with date and time picker (phone)', 'schedule-runs', {
    motion: 'reduce', path: '/schedules', size: [390, 844], ready: READY, act: fillOnceSchedule, then: ONCE_READY,
    final: `!!document.querySelector('[data-testid=sf-save]')`,
  }),
  shot('schedule-actions-desktop', "A paused schedule's page: edit, run now, resume, delete (desktop)", 'schedule-runs', {
    motion: 'reduce', path: '/schedules/helperbot/photo-sort', size: [1100, 700], ready: PAUSED_DETAIL, clip: '.sd > [data-slot=card]', pad: [12, 12, 12],
  }),
  shot('schedule-actions-phone', "A paused schedule's page: edit, run now, resume, delete (phone)", 'schedule-runs', {
    motion: 'reduce', path: '/schedules/helperbot/photo-sort', size: [390, 844], ready: PAUSED_DETAIL, trim: true,
  }),
]
