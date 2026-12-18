// The lead bot (stages.ts `lead-bot`): gardenbot is the lead, helperbot is shown as "Garden helper" (its
// letters GH), tripbot is plain. The bot list lists the lead like any other, with a star; Home puts it
// first; its Settings has the "Lead bot" control; a bot with no picture wears its display name's letters.

import { shot, until, type Scene } from '../scene-kit.ts'
import { NOW } from '../lib/clock.ts'

// Stage `lead-bot-scope`: the request file is real; the dashboard answers it only to a signed-in owner and
// the stage has no sign-in, so the list is given here with `refusal: null` (the owner's view), same request.
const request = { id: 'fr-20261207145200-a1b2c3', createdAt: '2026-12-07T14:52:00.000Z', askedBy: 'gardenbot', action: 'set-model', value: 'sonnet', restart: true, bots: ['helperbot', 'tripbot'], status: 'pending' }

// Stage `lead-bot-check`: the schedule file is real; approving needs a signed-in owner and the stage has no sign-in, so
// the list is given here with `refusal: null` (the owner's view), the same schedule and command as the file.
/** The same command as the stage's file (stages/lead-bot.ts LOW_DISK_CHECK). */
const LOW_DISK_CHECK = `test "$(df -k / | awk 'NR==2 {print $4}')" -lt 10485760 && df -h /`
const lowDisk = { bot: 'helperbot', name: 'low-disk', purpose: 'Tell me when the disk is nearly full, and what is taking the space.', command: LOW_DISK_CHECK, timeoutSec: 60, hash: 'example', since: NOW - 5 * 3_600_000 }
const checkWaiting = `!!document.querySelector('[data-testid="check-waiting-approve"]') && document.querySelector('[data-testid="check-waiting-command"]').textContent.includes('10485760')`

const drawn = `!!document.querySelector('.app') && !/Loading|Inspecting|Looking…/.test(document.body.innerText)`
const pinned = `${drawn} && !!document.querySelector('[data-testid="sidebar-bot"] [data-testid="lead-star"]')
  && !document.querySelector('[data-testid="sidebar-lead"]')
  && [...document.querySelectorAll('[data-testid="sidebar-name"]')].some(n => n.textContent === 'Garden helper')`

export const scenes: Scene[] = [
  shot('lead-bot-desktop', 'The agent list on a wide screen with a lead agent: gardenbot listed with the others, a star on its picture (helperbot shown as "Garden helper", its letters GH)', 'lead-bot', {
    path: '/bot/tripbot', size: [1280, 800], motion: 'reduce', clock: 'paused', maxChanged: 1000, ready: pinned,
  }),
  shot('lead-bot-menu-phone', "The phone's Menu with a lead agent: gardenbot listed with its star among the others, with Garden helper (GH) and tripbot", 'lead-bot', {
    path: '/', size: [390, 844], scale: 2, motion: 'reduce', clock: 'paused', maxChanged: 1000,
    ready: `${drawn} && !!document.querySelector('.menu-btn')`,
    act: async page => {
      await page.locator('.menu-btn').click()
      await until(page, `document.querySelector('.menu-btn').getAttribute('aria-expanded') === 'true'
        && !!document.querySelector('[data-slot="sidebar"][data-mobile="true"] [data-testid="lead-star"]')
        && document.getAnimations().every(a => a.playState !== 'running')`, false, 'the menu open')
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    },
  }),
  shot('lead-bot-home-phone', 'Home on a phone with a lead agent: gardenbot first with its star, then Garden helper wearing the letters GH, then tripbot', 'lead-bot', {
    path: '/', size: [390, 844], scale: 2, motion: 'reduce', clock: 'paused', maxChanged: 1000,
    ready: `${drawn} && document.querySelectorAll('.botrow').length === 3 && !!document.querySelector('.botrow [data-testid="lead-star"]')`,
  }),
  shot('lead-bot-settings-phone', "An agent's Settings on a phone: the Lead agent control on the lead agent itself, \"This is your lead agent\" and Stop", 'lead-bot', {
    path: '/bot/gardenbot/settings', size: [390, 844], scale: 2, motion: 'reduce', clock: 'paused', maxChanged: 1000,
    ready: `${drawn} && !!document.querySelector('[data-testid="bot-lead-stop"]')`, clip: '[data-testid="bot-lead-field"]',
  }),
  shot('lead-bot-settings-other-phone', "An agent's Settings on a phone: the Lead agent control on another agent, naming the current lead and the one button", 'lead-bot', {
    path: '/bot/tripbot/settings', size: [390, 844], scale: 2, motion: 'reduce', clock: 'paused', maxChanged: 1000,
    ready: `${drawn} && !!document.querySelector('[data-testid="bot-lead-make"]')`, clip: '[data-testid="bot-lead-field"]',
  }),
  shot('lead-bot-confirm-phone', 'An agent\'s Settings on a phone: the confirmation "tripbot becomes your lead, gardenbot stops being the lead"', 'lead-bot', {
    path: '/bot/tripbot/settings', size: [390, 844], scale: 2, motion: 'reduce', clock: 'paused', maxChanged: 1000,
    ready: `${drawn} && !!document.querySelector('[data-testid="bot-lead-make"]')`,
    act: async page => {
      await page.locator('[data-testid="bot-lead-make"]').click()
      await until(page, `!!document.querySelector('[data-testid="bot-lead-confirm"]')`, false, 'the confirmation')
    },
  }),
  shot('lead-bot-scope-phone', "The lead agent's Settings on a phone with full scope on: the switch \"Let your lead agent change settings for all agents\" and what it allows", 'lead-bot-scope', {
    path: '/bot/gardenbot/settings', size: [390, 844], scale: 2, motion: 'reduce', clock: 'paused', maxChanged: 1000,
    ready: `${drawn} && document.querySelector('#lead-full-scope')?.getAttribute('data-state') === 'checked'`, clip: '[data-testid="bot-lead-field"]',
  }),
  shot('lead-bot-request-phone', 'Home on a phone with a fleet change waiting for the owner: gardenbot asks to change the model of Garden helper and tripbot to sonnet, with Approve and Decline', 'lead-bot-scope', {
    path: '/', size: [390, 844], scale: 2, motion: 'reduce', clock: 'paused', maxChanged: 1000,
    answer: { '**/api/fleet/requests': { requests: [request], refusal: null } },
    ready: `${drawn} && !!document.querySelector('[data-testid="fleet-request-approve"]') && document.querySelector('[data-testid="fleet-request"]').textContent.includes('Garden helper')`,
  }),
  shot('lead-bot-request-desktop', "The lead agent's page on a wide screen with its fleet change waiting for the owner: change the model of Garden helper and tripbot to sonnet, Approve and Decline", 'lead-bot-scope', {
    path: '/bot/gardenbot', size: [1280, 800], motion: 'reduce', clock: 'paused', maxChanged: 1000,
    answer: { '**/api/fleet/requests': { requests: [request], refusal: null } },
    ready: `${drawn} && !!document.querySelector('[data-testid="fleet-request-approve"]')`,
  }),
  shot('home-check-waiting-phone', 'Home on a phone with a schedule that is not running: under Waiting on you, Garden helper\'s low-disk schedule, what it is for, its check command in full, and Approve', 'lead-bot-check', {
    path: '/', size: [390, 844], scale: 2, motion: 'reduce', clock: 'paused', maxChanged: 1000,
    answer: { '**/api/schedules/checks-waiting': { waiting: [lowDisk], refusal: null } },
    ready: `${drawn} && ${checkWaiting}`, clip: '[data-testid="waiting-on-you"]',
  }),
  shot('home-check-waiting-desktop', 'Home on a wide screen with a schedule that is not running: under Waiting on you, Garden helper\'s low-disk schedule, its check command in full, and Approve', 'lead-bot-check', {
    path: '/', size: [1280, 900], motion: 'reduce', clock: 'paused', maxChanged: 1000,
    answer: { '**/api/schedules/checks-waiting': { waiting: [lowDisk], refusal: null } },
    ready: `${drawn} && ${checkWaiting}`,
  }),
]
