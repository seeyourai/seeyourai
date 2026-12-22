// Job detail: tap a run in Runs and a sheet opens with its state, computer, time, result, live log, the
// questions it asked (each with an Answer box), Say for a job that reads messages, Cancel, and for a repo job
// whose commits came back the `seeyourai job fetch` command to copy, and for a job that brought files back its pictures shown
// with a download link each. A job whose worker sends its terminal shows that, live. Example jobs, answered here: the stages have no worker to run one.

import type { Page } from 'playwright-core'
import { shot, text, type Scene } from '../scene-kit.ts'
import { ago, NOW } from '../lib/clock.ts'
import { gradientPng } from '../lib/placeholder-media.ts'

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
const PACKAGED = rec('j-pkg444', {
  createdAt: NOW - ago('2h'), startedAt: NOW - ago('2h'), endedAt: NOW - ago('1h40m'), outcome: 'done', result: 'Watered the beds and logged it.',
  package: {
    sha256: '3fa9c1d2e4b5a6978c0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f5a6b7c8d9e0f1a2b', files: 7, bytes: 18432,
    manifest: {
      files: [
        { path: 'manifest.json', part: 'manifest', bytes: 1120 }, { path: 'AGENTS.md', part: 'instructions', bytes: 4096 },
        { path: 'skills/garden-log/SKILL.md', part: 'skills', bytes: 1536 }, { path: 'skills/garden-log/refs/beds.md', part: 'skills', bytes: 2048 },
        { path: 'memory/MEMORY.md', part: 'memory', bytes: 900 }, { path: 'memory/tomato-plan.md', part: 'memory', bytes: 3300 }, { path: 'memory/watering-days.md', part: 'memory', bytes: 5432 },
      ],
      counts: { instructions: 1, skills: 1, memory: 3, mcp: 1 }, mcpServers: ['weather'],
      warnings: ["skill 'seed-catalog' was left out: over the size limit", 'memory/watering-days.md was cut to fit'],
      leftOut: [{ name: 'seed-catalog', why: 'over the size limit' }], bytes: 18432,
    },
  },
})
const FILES = rec('j-fil555', {
  createdAt: NOW - ago('40m'), startedAt: NOW - ago('39m'), endedAt: NOW - ago('25m'), outcome: 'done',
  result: 'Took screenshots of the sign-in page and the home page, and zipped the built site.',
  files: [
    { name: 'sign-in.png', type: 'image/png', bytes: 214_000, at: NOW - ago('25m') },
    { name: 'home.png', type: 'image/png', bytes: 318_000, at: NOW - ago('25m') },
    { name: 'site.zip', type: 'application/zip', bytes: 2_400_000, at: NOW - ago('25m') },
  ],
  filesLeft: [{ name: 'node_modules', why: 'it is a folder (zip it to bring it back)' }],
  card: { bot: 'helperbot', id: 'TASK-4', written: 2, noteAt: 0, started: true, closed: true },
})
const WATCHED = rec('j-trm666', {
  status: 'running', createdAt: NOW - ago('9m'), startedAt: NOW - ago('8m40s'), steerable: true, terminal: true, takeable: true,
  card: { bot: 'helperbot', id: 'TASK-5', written: 1, noteAt: 0, started: true, closed: false },
})
const STUCK = rec('j-stk777', {
  status: 'running', createdAt: NOW - ago('16m'), startedAt: NOW - ago('15m'), steerable: true, terminal: true, takeable: true,
  card: { bot: 'helperbot', id: 'TASK-6', written: 1, noteAt: 0, started: true, closed: false },
})
const TAKEN = rec('j-tkn888', {
  status: 'running', createdAt: NOW - ago('12m'), startedAt: NOW - ago('11m'), steerable: true, terminal: true, takeable: true,
  takeOver: { at: NOW - ago('2m'), state: 'waiting', unread: 0 },
  card: { bot: 'helperbot', id: 'TASK-7', written: 1, noteAt: 0, started: true, closed: false },
})
const JOBS = [RUNNING, DONE, FAILED, PACKAGED, FILES, WATCHED, STUCK, TAKEN]
/** What the terminal route answers (workers/job-terminal-view.ts TerminalPage): an invented session. */
const terminalOf = (start: string, entries: object[], running: object[]) => {
  const t0 = NOW - ago(start)
  return { entries: entries.map((e, i) => ({ at: t0 + i * 9_000, ...e })), next: entries.length, more: false, earlier: false, running, now: NOW, mayStop: true }
}
const SESSION = [
  { k: 'say', text: 'The sign-in page sends people back to the home page. I will read the redirect first.' },
  { k: 'tool', id: 't1', text: 'Read src/login.ts' },
  { k: 'cmd', id: 't2', text: 'git log --oneline -3' },
  { k: 'done', id: 't2', text: '3f2a91c Keep the page someone came from\n81bd0e4 Tidy the sign-in form\na40c7d2 First version' },
  { k: 'edit', path: 'src/login.ts', add: 12, del: 3 },
  { k: 'cmd', id: 't3', text: 'bun test login' },
  { k: 'done', id: 't3', text: 'tests/login.test.ts:\n(pass) keeps the page someone came from\n(fail) ignores a link to another site\n\n 1 pass\n 1 fail', failed: true },
  { k: 'say', text: 'One case is left: a link to another site must be ignored.' },
  { k: 'edit', path: 'src/login.ts', add: 4, del: 1 },
]
const TERMINALS = {
  'j-trm666': terminalOf('4m', [...SESSION, { k: 'cmd', id: 't4', text: 'bun test', at: NOW - ago('2m10s') }], [{ id: 't4', text: 'bun test', at: NOW - ago('2m10s'), stop: true }]),
  'j-stk777': terminalOf('9m', [...SESSION, { k: 'cmd', id: 't4', text: 'bun run dev', at: NOW - ago('7m25s') }], [{ id: 't4', text: 'bun run dev', at: NOW - ago('7m25s'), stop: true }]),
}
/** The same session after its owner took it over: one message, answered. */
const TAKEN_TERMINAL = terminalOf('4m', [
  ...SESSION, { k: 'cmd', id: 't4', text: 'bun run dev' }, { k: 'done', id: 't4', text: '' },
  { k: 'note', text: 'The owner took over: the job was stopped where it was, and does nothing by itself now.' },
  { k: 'owner', text: 'Do not start the site. Which test still fails?' },
  { k: 'say', text: 'Only "ignores a link to another site". The last edit should fix it, and I have not run the tests since.' },
], [])
/** The two made-up screenshots the file route answers with (a gradient each: no real page, nothing to license). */
const SHOTS: Record<string, Buffer> = {
  'sign-in.png': Buffer.from(gradientPng(640, 400, [30, 60, 110], [200, 210, 235], false)),
  'home.png': Buffer.from(gradientPng(640, 400, [40, 110, 80], [235, 220, 170])),
}
const EVENTS: Record<string, { type: string; text: string }[]> = {
  'j-pkg444': [{ type: 'text', text: 'Watered the beds' }],
  'j-run111': [
    { type: 'text', text: 'Reading the failing test in login.test.ts' }, { type: 'tool', text: '$ bun test login' }, { type: 'text', text: 'It fails only on the release branch.' },
    { type: 'tool', text: '$ git log release..main --oneline' }, { type: 'progress', text: 'Waiting for an answer about which branch to fix against' },
  ],
  'j-don222': [
    { type: 'text', text: 'Found the redirect in login.ts' }, { type: 'tool', text: 'Edit login.ts' }, { type: 'tool', text: '$ bun test' }, { type: 'text', text: 'All tests pass. Committed.' },
  ],
  'j-fai333': [{ type: 'text', text: 'Starting' }, { type: 'error', text: 'lost contact with the worker' }],
  'j-trm666': [{ type: 'text', text: 'One case is left: a link to another site must be ignored.' }, { type: 'tool', text: '$ bun test' }],
  'j-tkn888': [{ type: 'tool', text: '$ bun run dev' }, { type: 'progress', text: 'The owner took over: the job was stopped where it was, and does nothing by itself now.' }],
  'j-stk777': [{ type: 'text', text: 'One case is left: a link to another site must be ignored.' }, { type: 'tool', text: '$ bun run dev' }],
  'j-fil555': [{ type: 'text', text: 'Built the site' }, { type: 'tool', text: '$ bun run build' }, { type: 'text', text: 'Saved two screenshots and site.zip.' }],
}
const answer = Object.fromEntries([
  ['**/api/jobs?*', { jobs: JOBS }],
  ...JOBS.map(j => [`**/api/jobs/${j.id}/events?*`, { job: j, events: EVENTS[j.id], next: EVENTS[j.id]!.length }] as [string, unknown]),
  ...Object.entries({ ...TERMINALS, 'j-tkn888': TAKEN_TERMINAL }).map(([id, t]): [string, unknown] => [`**/api/jobs/${id}/terminal*`, t]),
])
const base = { motion: 'reduce', answer, path: '/bot/helperbot/activity' } as const
const drawn = (id: string) => `!!document.querySelector('[data-testid="run-${id}"]')`
const open = (id: string) => `document.querySelector('[data-testid="run-${id}"]').click()`
const shown = `!!document.querySelector('[data-testid="job-detail"]') && document.querySelectorAll('[data-testid="job-event"]').length > 0`
const shown_terminal = `document.querySelectorAll('[data-testid="terminal-cmd"]').length === 3`
const shown_taken = `!!document.querySelector('[data-testid="job-taken-over"]') && document.querySelectorAll('[data-testid="terminal-owner"]').length === 1`
const shown_pkg = `!!document.querySelector('[data-testid="job-package"]')`
const shown_files = `document.querySelectorAll('[data-testid="job-file-image"]').length === 2 && [...document.querySelectorAll('[data-testid="job-file-image"]')].every(i => i.complete && i.naturalWidth > 0)`
/** The file route answers with the made-up screenshots, then the run is opened. */
const openFiles = async (page: Page) => {
  await page.route('**/api/jobs/j-fil555/files/*', r => {
    const name = decodeURIComponent(new URL(r.request().url()).pathname.split('/').pop() ?? '')
    return SHOTS[name] ? r.fulfill({ status: 200, contentType: 'image/png', body: SHOTS[name] }) : r.fulfill({ status: 404, json: { error: 'no such file' } })
  })
  await page.locator('[data-testid="run-j-fil555"]').click()
}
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
  shot('job-detail-package-phone', 'A finished job (phone, light): the package it was given, as a list of files with sizes, the MCP server names, what was cut or left out', 'board', {
    ...base, size: PHONE, storage: LIGHT, ready: drawn('j-pkg444'), act: open('j-pkg444'), then: shown_pkg, final: `${text('seed-catalog')} && !!document.querySelector('[data-testid="job-package"]')`,
  }),
  shot('job-detail-package-desktop', 'A finished job (desktop, dark): the package it was given', 'board', {
    ...base, size: WIDE, ready: drawn('j-pkg444'), act: open('j-pkg444'), then: shown_pkg, final: `${text('watering-days.md')}`,
  }),
  shot('job-detail-files-phone', 'A finished job that brought files back (phone, light): its two screenshots shown, each file with its type, size and a Download link, the `job fetch --files` command, and what was left out', 'board', {
    ...base, size: PHONE, storage: LIGHT, ready: drawn('j-fil555'), act: openFiles, then: shown_files, final: `${text('3 files came back')} && ${text('node_modules')}`,
  }),
  shot('job-detail-files-desktop', 'A finished job that brought files back (desktop, dark)', 'board', {
    ...base, size: WIDE, ready: drawn('j-fil555'), act: openFiles, then: shown_files, final: `!!document.querySelector('[data-testid="job-files-copy"]')`,
  }),
  shot('job-detail-failed-phone', 'A failed job (phone, light): why it failed and its log, no Cancel or Say', 'board', {
    ...base, size: PHONE, storage: LIGHT, ready: drawn('j-fai333'), act: open('j-fai333'), then: shown, final: `${text('the worker disconnected')} && !document.querySelector('[data-testid="job-cancel"]')`,
  }),
  shot('job-terminal-running-desktop', 'A running job (desktop, dark): its terminal in a wider sheet, on top what runs now and for how long with Stop this command, under it Take over, then Say, Cancel and the folded log', 'board', {
    ...base, size: WIDE, ready: drawn('j-trm666'), act: open('j-trm666'), then: shown_terminal, final: `${text('2 min 1')} && !!document.querySelector('[data-testid="job-stop-command"]') && !document.querySelector('[data-testid="job-stuck"]')`,
  }),
  shot('job-terminal-stuck-desktop', 'A job whose command has run over 5 minutes with no output (desktop, dark): the top line says it may be stuck and points at Stop this command', 'board', {
    ...base, size: WIDE, ready: drawn('j-stk777'), act: open('j-stk777'), then: shown_terminal, final: `${text('it may be stuck')} && !!document.querySelector('[data-testid="job-stop-command"]')`,
  }),
  shot('job-terminal-running-phone', 'A running job\'s terminal on a phone (light page, the terminal itself dark)', 'board', {
    ...base, size: PHONE, storage: LIGHT, ready: drawn('j-trm666'), act: open('j-trm666'), then: shown_terminal, final: `${text('2 min 1')} && !!document.querySelector('[data-testid="job-say-box"]') && !!document.querySelector('[data-testid="job-take-over"]')`,
  }),
  shot('job-take-over-desktop', 'A job its owner has taken over (desktop, dark): their message and its answer in the terminal, under it one line on what is happening, the message box and Hand it back', 'board', {
    ...base, size: WIDE, ready: drawn('j-tkn888'), act: open('j-tkn888'), then: shown_taken, final: `${text('You have taken over')} && !!document.querySelector('[data-testid="job-hand-back"]')`,
  }),
  shot('job-take-over-phone', 'A job its owner has taken over, on a phone (light page)', 'board', {
    ...base, size: PHONE, storage: LIGHT, ready: drawn('j-tkn888'), act: open('j-tkn888'), then: shown_taken, final: `${text('You have taken over')} && !!document.querySelector('[data-testid="job-take-over-box"]')`,
  }),
]
