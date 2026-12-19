// The Schedules page (stages/schedule-runs.ts): "Did they run?" with its filters, and one
// schedule's own page. helperbot has ten schedules (two of them one-time), alpha two. Two of
// helperbot's are a check that found nothing and a check that could not start.

import type { Page } from 'playwright-core'
import { shot, until, type Scene, type SceneEnv } from '../scene-kit.ts'

const ROWS = 12
const READY = `document.querySelectorAll('.run-row').length === ${ROWS} && !!document.querySelector('.runs-summary')`
const CHECKS = `document.body.innerText.includes('checked, nothing new') && document.body.innerText.includes('check error')`
/** What the list remembers (src/ui/schedule-list.ts PREFS_KEY): one bot, problems first. */
const LIST_PREFS = { 'sya:schedules-list': JSON.stringify({ bot: 'helperbot', problemsFirst: true }) }
const DETAIL = `!!document.querySelector('[data-testid=prompt]') && !!document.querySelector('[data-testid=runs] .run-err')`

/** The New schedule form, filled in the way a person would: a title, every weekday at 07:30, a prompt. */
async function fillNewSchedule(page: Page): Promise<void> {
  await page.click('[data-testid=new-schedule]')
  await page.waitForSelector('[data-testid=schedule-form]')
  await page.fill('#sf-title', 'Water the plants')
  await page.click('[data-testid=sf-repeat]')
  await page.getByRole('option', { name: 'Every weekday (Mon–Fri)' }).click()
  await page.fill('#sf-time', '07:30')
  await page.fill('#sf-prompt', 'Remind me to water the plants on the balcony, and say if the forecast is dry for the week.')
}
/** The New schedule form with an end date and a time on it. */
async function fillEndsAtTime(page: Page): Promise<void> {
  await fillNewSchedule(page)
  await page.fill('#sf-title', 'Cake menu session')
  await page.fill('#sf-prompt', 'Read work/cake-menu.md first, then do one pass as the work-session skill says.')
  await page.click('[data-testid=sf-ends-mode]')
  await page.getByRole('option', { name: 'On date', exact: true }).click()
  await page.waitForSelector('#sf-ends')
  const d = new Date(`${await page.inputValue('#sf-starts')}T12:00:00`)
  d.setDate(d.getDate() + 7)
  await page.fill('#sf-ends', d.toISOString().slice(0, 10))
  await page.fill('#sf-ends-time', '07:00')
  await page.locator('#sf-ends-time').scrollIntoViewIfNeeded()
}
/** The New schedule form switched to Does not repeat, with a date and time. */
async function fillOnceSchedule(page: Page): Promise<void> {
  await page.click('[data-testid=new-schedule]')
  await page.waitForSelector('[data-testid=schedule-form]')
  await page.fill('#sf-title', 'Dentist appointment')
  await page.click('[data-testid=sf-repeat]')
  await page.getByRole('option', { name: 'Does not repeat' }).click()
  await page.waitForSelector('#sf-starts')
  const cur = await page.inputValue('#sf-starts')
  const d = new Date(`${cur}T12:00:00`)
  d.setDate(d.getDate() + 2)
  await page.fill('#sf-starts', d.toISOString().slice(0, 10))
  await page.fill('#sf-time', '08:00')
  await page.fill('#sf-prompt', 'Remind Alex about the dentist appointment.')
}
/** Open `/schedules` on a phone, run `act` to open a Select, wait for `[role=listbox]`, and screenshot without firing `resize`. */
async function openSelectShot(env: SceneEnv, act: (page: Page) => Promise<void>): Promise<Uint8Array> {
  const page = await env.page({ url: `${env.url}/schedules?view=list`, width: 390, height: 844, scale: 2, phone: true, clock: 'fixed', motion: 'reduce' })
  await until(page, READY, true, 'schedules list')
  await act(page)
  await until(page, `!!document.querySelector('[role=listbox]')`, true, 'select open')
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
  return await page.screenshot({ type: 'png' })
}
const FORM_READY = `!!document.querySelector('[data-testid=sf-preview]') && document.querySelector('[data-testid=sf-preview]').innerText.includes('Every weekday at 07:30') && document.querySelector('[data-testid=sf-preview]').innerText.includes('Next:')`
const ONCE_READY = `!!document.querySelector('[data-testid=sf-preview]') && document.querySelector('[data-testid=sf-preview]').innerText.includes('once,')`
const PAUSED_DETAIL = `!!document.querySelector('[data-testid=schedule-actions]') && !!document.querySelector('[data-testid=paused-badge]')`
const CHECK_DETAIL = `!!document.querySelector('[data-testid=check-approval-card]') && !!document.querySelector('[data-testid=approve-check]')`

export const scenes: Scene[] = [
  shot('schedule-runs', 'Schedules: did each schedule run today, and why not', 'schedule-runs', { motion: 'reduce', path: '/schedules?view=list', size: [1340, 1200], ready: READY, final: CHECKS, clip: '[data-slot=card]:has(.runs-summary)', pad: [40, 12, 12] }),
  // Width stays a phone (390). The window is taller than a phone so the clip, which is a viewport
  // shot, can hold the whole runs card: wrapped rows and the footer run past 844px.
  shot('schedule-runs-phone', 'Did they run, on a phone', 'schedule-runs', { motion: 'reduce', path: '/schedules?view=list', size: [390, 1900], ready: READY, final: CHECKS, clip: '[data-slot=card]:has(.runs-summary)', pad: [12, 8, 8] }),
  shot('schedule-list-desktop', 'Schedules: one agent, problems first (desktop)', 'schedule-runs', {
    motion: 'reduce', path: '/schedules?view=list', size: [1100, 980], storage: LIST_PREFS,
    ready: `document.querySelectorAll('.run-row').length === 10 && !!document.querySelector('[data-testid=problems-first][aria-checked=true]')`,
    final: `[...document.querySelectorAll('.run-name')].map(e => e.textContent).slice(0, 3).join() === 'feed-check,inbox-digest,nightly-backup'`,
    trim: true,
  }),
  shot('schedule-list-phone', 'Schedules: one agent, problems first (phone)', 'schedule-runs', {
    motion: 'reduce', path: '/schedules?view=list', size: [390, 1600], storage: LIST_PREFS,
    ready: `document.querySelectorAll('.run-row').length === 10 && !!document.querySelector('[data-testid=problems-first][aria-checked=true]') && !!document.querySelector('[data-testid=ended-badge]') && !!document.querySelector('[data-testid=check-approval-badge]')`,
    trim: true,
  }),
  shot('schedule-detail-desktop', "One schedule's page: prompt, timing and runs (desktop)", 'schedule-runs', {
    motion: 'reduce', path: '/schedules/helperbot/tidy-notes', size: [1100, 1380], ready: DETAIL, trim: true,
  }),
  shot('schedule-detail-other-zone-phone', "One schedule's page seen from a phone in another time zone: the repeat line and the next runs are on the computer's clock, and one quiet line says so and how far ahead the phone is", 'schedule-runs', {
    motion: 'reduce', path: '/schedules/helperbot/tidy-notes', size: [390, 1740], ready: `${DETAIL} && !!document.querySelector('[data-prop=time]') && document.querySelector('[data-prop=time]').innerText.includes('Times are in')`, trim: true, timezone: 'Asia/Tokyo',
  }),
  shot('schedule-detail-phone', "One schedule's page: prompt, timing and runs (phone)", 'schedule-runs', {
    motion: 'reduce', path: '/schedules/helperbot/tidy-notes', size: [390, 1740], ready: DETAIL, trim: true,
  }),
  shot('schedule-new-desktop', 'New schedule: the form on a computer, with the time in words and the next three times', 'schedule-runs', {
    motion: 'reduce', path: '/schedules?view=list', size: [1100, 860], ready: READY, act: fillNewSchedule, then: FORM_READY,
    final: `!!document.querySelector('[data-testid=sf-save]')`,
  }),
  shot('schedule-new-phone', 'New schedule: the form on a phone', 'schedule-runs', {
    motion: 'reduce', path: '/schedules?view=list', size: [390, 844], ready: READY, act: fillNewSchedule, then: FORM_READY,
    final: `!!document.querySelector('[data-testid=sf-save]')`,
  }),
  shot('schedule-once-phone', 'New schedule: Does not repeat with date and time picker (phone)', 'schedule-runs', {
    motion: 'reduce', path: '/schedules?view=list', size: [390, 844], ready: READY, act: fillOnceSchedule, then: ONCE_READY,
    final: `!!document.querySelector('[data-testid=sf-save]')`,
  }),
  shot('schedule-ends-time-phone', 'New schedule: an end date with an end time, so work stops at that clock (phone)', 'schedule-runs', {
    motion: 'reduce', path: '/schedules?view=list', size: [390, 1100], ready: READY, act: fillEndsAtTime,
    then: `!!document.querySelector('[data-testid=sf-preview]') && document.querySelector('[data-testid=sf-preview]').innerText.includes('7:00 AM')`,
    final: `!!document.querySelector('[data-testid=sf-ends-time]')`,
  }),
  {
    name: 'schedule-repeat-open-phone',
    file: 'schedule-repeat-open-phone.webp',
    about: 'New schedule: Repeat select options (phone)',
    stage: 'schedule-runs',
    shoot: env => openSelectShot(env, async page => {
      await page.click('[data-testid=new-schedule]')
      await page.waitForSelector('[data-testid=schedule-form]')
      await page.fill('#sf-title', 'Water the plants')
      await page.click('[data-testid=sf-repeat]')
    }),
  },
  {
    name: 'schedule-ends-phone',
    file: 'schedule-ends-phone.webp',
    about: 'New schedule: Ends options (phone)',
    stage: 'schedule-runs',
    shoot: env => openSelectShot(env, async page => {
      await fillNewSchedule(page)
      await page.click('[data-testid=sf-ends-mode]')
    }),
  },
  shot('schedule-actions-desktop', "A paused schedule's page: edit, run now, resume, delete (desktop)", 'schedule-runs', {
    motion: 'reduce', path: '/schedules/helperbot/photo-sort', size: [1100, 700], ready: PAUSED_DETAIL, clip: '.sd > [data-slot=card]', pad: [12, 12, 12],
  }),
  shot('schedule-actions-phone', "A paused schedule's page: edit, run now, resume, delete (phone)", 'schedule-runs', {
    motion: 'reduce', path: '/schedules/helperbot/photo-sort', size: [390, 844], ready: PAUSED_DETAIL, trim: true,
  }),
  shot('schedule-check-approval-desktop', 'A schedule with a when: check waiting for your OK (desktop)', 'schedule-runs', {
    motion: 'reduce', path: '/schedules/helperbot/pr-watch', size: [1100, 1100], ready: CHECK_DETAIL, trim: true,
  }),
  shot('schedule-check-approval-phone', 'A schedule with a when: check waiting for your OK (phone)', 'schedule-runs', {
    motion: 'reduce', path: '/schedules/helperbot/pr-watch', size: [390, 1200], ready: CHECK_DETAIL, trim: true,
  }),
]
