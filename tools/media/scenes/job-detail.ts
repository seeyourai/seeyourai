// Job detail: tap a run in Runs and a sheet opens with its state, computer, time, result, live log, the
// questions it asked (each with an Answer box), Say for a job that reads messages, Cancel, and for a repo job
// whose commits came back the `seeyourai job fetch` command to copy. Example jobs, answered here: the stages
// have no worker to run one.

import { shot, text, type Scene } from '../scene-kit.ts'
import { ago, NOW } from '../lib/clock.ts'

const rec = (id: string, o: Record<string, unknown>) => ({
  id, worker: 'demo-linux', prompt: 'x', status: 'done', createdAt: NOW - ago('3h'), timeoutSec: 1800, seq: 1, events: 4, eventBytes: 200,
  agent: 'helperbot', runner: 'claude-code', billing: 'plan', ...o,
})
const RUNNING = rec('j-run111', {
  status: 'running', createdAt: NOW - ago('14m'), startedAt: NOW - ago('13m'), steerable: true, card: { bot: 'helperbot', id: 'TASK-3', written: 2, noteAt: 0, started: true, closed: false },
  questions: [{ id: 'q1', text: 'The tests pass on main but fail on the release branch. Which one should I fix against?', askedAt: NOW - ago('1m') }],
})
const DONE = rec('j-don222', {
  createdAt: NOW - ago('50m'), startedAt: NOW - ago('49m'), endedAt: NOW - ago('31m'), outcome: 'done', repo: 'https://example.com/demo/app.git',
  result: 'Fixed the login redirect and added a test for it. Two commits on branch job/j-don222.', bundle: { bytes: 4200, commits: 2, branches: ['job/j-don222'], at: NOW - ago('31m') },
  card: { bot: 'helperbot', id: 'TASK-3', written: 4, noteAt: 0, started: true, closed: true },
})
const FAILED = rec('j-fai333', {
  worker: 'demo-mac', status: 'failed', outcome: 'failed', createdAt: NOW - ago('5h'), startedAt: NOW - ago('5h'), endedAt: NOW - ago('4h55m'), reason: 'the worker disconnected', runner: 'codex',
  card: { bot: 'helperbot', id: 'TASK-2', written: 1, noteAt: 0, started: true, closed: true },
})
const JOBS = [RUNNING, DONE, FAILED]
const EVENTS: Record<string, { type: string; text: string }[]> = {
  'j-run111': [
    { type: 'text', text: 'Reading the failing test in login.test.ts' }, { type: 'tool', text: 'Bash: bun test login' }, { type: 'text', text: 'It fails only on the release branch.' },
    { type: 'tool', text: 'Bash: git log release..main --oneline' }, { type: 'progress', text: 'Waiting for an answer about which branch to fix against' },
  ],
  'j-don222': [
    { type: 'text', text: 'Found the redirect in login.ts' }, { type: 'tool', text: 'Edit: login.ts' }, { type: 'tool', text: 'Bash: bun test' }, { type: 'text', text: 'All tests pass. Committed.' },
  ],
  'j-fai333': [{ type: 'text', text: 'Starting' }, { type: 'error', text: 'lost contact with the worker' }],
}
const answer = Object.fromEntries([
  ['**/api/jobs?*', { jobs: JOBS }],
  ...JOBS.map(j => [`**/api/jobs/${j.id}/events?*`, { job: j, events: EVENTS[j.id], next: EVENTS[j.id]!.length }]),
])
const base = { motion: 'reduce', answer, path: '/bot/helperbot/activity' } as const
const drawn = (id: string) => `!!document.querySelector('[data-testid="run-${id}"]')`
const open = (id: string) => `document.querySelector('[data-testid="run-${id}"]').click()`
const shown = `!!document.querySelector('[data-testid="job-detail"]') && document.querySelectorAll('[data-testid="job-event"]').length > 0`
const PHONE: [number, number] = [390, 940]
const WIDE: [number, number] = [1440, 900]
const LIGHT = { 'sya:theme': 'light' }

export const scenes: Scene[] = [
  shot('job-detail-question-phone', 'A running job opened from Runs (phone, light): live log, its open question with an Answer box, Say, and Cancel', 'board', {
    ...base, size: PHONE, storage: LIGHT, ready: drawn('j-run111'), act: open('j-run111'), then: shown,
    final: `${text('The tests pass on main')} && !!document.querySelector('[data-testid="job-answer-q1"]') && !!document.querySelector('[data-testid="job-say-box"]')`,
  }),
  shot('job-detail-question-desktop', 'A running job opened from Runs (desktop, dark): the sheet beside the list', 'board', {
    ...base, size: WIDE, ready: drawn('j-run111'), act: open('j-run111'), then: shown, final: `!!document.querySelector('[data-testid="job-cancel"]')`,
  }),
  shot('job-detail-commits-phone', 'A finished repo job (phone, light): the result and the `seeyourai job fetch` command with a copy button', 'board', {
    ...base, size: PHONE, storage: LIGHT, ready: drawn('j-don222'), act: open('j-don222'), then: shown, final: `${text('2 commits ready')} && ${text('seeyourai job fetch j-don222')}`,
  }),
  shot('job-detail-commits-desktop', 'A finished repo job (desktop, dark)', 'board', {
    ...base, size: WIDE, ready: drawn('j-don222'), act: open('j-don222'), then: shown, final: `!!document.querySelector('[data-testid="job-fetch-copy"]')`,
  }),
  shot('job-detail-failed-phone', 'A failed job (phone, light): why it failed and its log, no Cancel or Say', 'board', {
    ...base, size: PHONE, storage: LIGHT, ready: drawn('j-fai333'), act: open('j-fai333'), then: shown, final: `${text('the worker disconnected')} && !document.querySelector('[data-testid="job-cancel"]')`,
  }),
]
