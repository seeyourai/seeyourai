// Work the queue on a bot's Board: the choices and the one button, and the status line while a run works. The queue's
// status is answered with an example record: the stages have no daemon work to do.

import { shot, text, type Scene } from '../scene-kit.ts'
import { NOW } from '../lib/clock.ts'

const drawn = `!!document.querySelector('.app') && !/Loading|Inspecting|Looking…/.test(document.body.innerText) && !!document.querySelector('[data-testid="work-queue"]')`
const options = { bot: 'helperbot', slots: 2, window: { kind: 'daily', from: '22:00', until: '07:00' }, maxJobs: 10, maxHours: null, maxUsd: 10, stopAtPlan: 90 }
const working = {
  run: { id: 'q-1', options, apiKey: true, startedAt: NOW, state: 'working', deadline: { at: NOW + 7 * 3600_000, reason: 'window' }, summary: 'none', skipped: [],
    jobs: [1, 2, 3].map(n => ({ id: `j-00000${n}`, card: `TASK-${n}`, title: `Example card ${n}`, at: NOW })) },
  words: 'Working the queue until 07:00: 2 running of 2, 3 of 10 jobs, $4.00 of $10.00 of API key. Weekly plan used: 41%.',
  open: 2, committedUsd: 4, plan: 41, ready: 4,
}
const stays = {
  ...working,
  run: { ...working.run, options: { ...options, window: { kind: 'always' }, maxUsd: 0 }, apiKey: false, deadline: undefined, today: { from: NOW - 5 * 3600_000, jobs: 3 }, waits: 'empty', jobs: [] },
  words: 'On until you stop it: 0 running of 2, 3 of 10 jobs today. Waiting for the next ready card. Left alone: TASK-2 (it was already started; change what the card says for another try). Weekly plan used: 41%.',
  open: 0, committedUsd: 0, ready: 0,
}
const idle = { run: null, words: 'The queue is not being worked.', open: 0, committedUsd: 0, plan: 41, ready: 4 }
const base = { path: '/bot/helperbot/board', size: [390, 844] as [number, number], motion: 'reduce' as const }

export const scenes: Scene[] = [
  shot('work-queue-phone', 'The Board\'s Automation fold, opened: the Work the queue box with when, how many at once, how much, and one button (phone)', 'board', {
    // The box is folded under "Automation", below the cards, until the queue is worked: open it for the picture.
    ...base, answer: { '**/api/queue?*': idle }, ready: drawn, clip: '[data-testid="work-queue-fold"]',
    act: `document.querySelector('[data-testid="work-queue-fold"]').open = true`,
    final: `${text('The queue is not being worked.')} && document.querySelector('[data-testid="work-queue-start"]')?.textContent === 'Work the queue'`,
  }),
  shot('work-queue-running-phone', 'The same box while the queue works: its state, what it has taken and spent, and Stop (phone)', 'board', {
    ...base, answer: { '**/api/queue?*': working }, ready: drawn, clip: '[data-testid="work-queue-fold"]',
    final: `${text('Working the queue until 07:00')} && !!document.querySelector('[data-testid="work-queue-stop"]')`,
  }),
  shot('work-queue-always-phone', 'The box while a run stays on until you stop it: what it waits for, today\'s count, and the card it leaves alone (phone)', 'board', {
    ...base, answer: { '**/api/queue?*': stays }, ready: drawn, clip: '[data-testid="work-queue-fold"]',
    final: `${text('On until you stop it')} && !!document.querySelector('[data-testid="work-queue-stop"]')`,
  }),
]
