// A job's page (/job/<id>): Chat (the task, what it said, what it did folded between, a question with its box, the result with its
// files) and Terminal (the same session as Claude Code draws one). Example jobs, answered here: the stages have no worker to run one.
// And the same Chat / Terminal switch on an agent's own page.

import type { Page } from 'playwright-core'
import { COMPOSER_NOISE, shot, text, type Scene } from '../scene-kit.ts'
import { ago, NOW } from '../lib/clock.ts'
import { gradientPng } from '../lib/placeholder-media.ts'

const rec = (id: string, o: Record<string, unknown>) => ({
  id, worker: 'demo-linux', prompt: 'x', status: 'done', createdAt: NOW - ago('3h'), timeoutSec: 1800, seq: 1, events: 4, eventBytes: 200,
  agent: 'helperbot', runner: 'claude-code', billing: 'plan', ...o,
})
const TASK = `Fix the sign-in page: it sends people back to the home page instead of the page they came from.

What to build
1. Keep the page someone came from when they are asked to sign in, and send them back there.
2. A link to another site must be ignored: only pages of this site count.
3. Add a test for each of the two.

How
Work in the app's own folder. Run the tests before and after. Do not change how the page looks.
Commit in small steps, and say at the end what you did not test.`
const RUNNING = rec('j-run111', {
  prompt: TASK, status: 'running', createdAt: NOW - ago('9m'), startedAt: NOW - ago('8m40s'), steerable: true, terminal: true, takeable: true, card: { bot: 'helperbot', id: 'TASK-41', written: 2, noteAt: 0, started: true, closed: false },
  questions: [{ id: 'q1', text: 'The tests pass on main but fail on the release branch. Which one should I fix against?', askedAt: NOW - ago('1m30s') }],
})
const DONE = rec('j-don222', {
  prompt: TASK, terminal: true, createdAt: NOW - ago('50m'), startedAt: NOW - ago('49m'), endedAt: NOW - ago('41m'), outcome: 'done',
  diffStat: { files: 3, insertions: 58, deletions: 9, top: [] },
  files: [{ name: 'sign-in.png', type: 'image/png', bytes: 214_000, at: NOW - ago('41m') }, { name: 'home.png', type: 'image/png', bytes: 318_000, at: NOW - ago('41m') }], repo: 'https://example.com/demo/app.git',
  result: 'The sign-in page now sends people back to **the page they came from**, and ignores a link to another site.\n\n- `src/login.ts` keeps the page in the address while someone signs in\n- two new tests, all 214 pass\n\nNot tested: signing in on a phone.', bundle: { bytes: 4200, commits: 2, branches: ['job/j-don222'], at: NOW - ago('31m') },
  card: { bot: 'helperbot', id: 'TASK-42', written: 4, noteAt: 0, started: true, closed: true },
})
const FAILED = rec('j-fai333', {
  prompt: 'Check the seed order against the garden calendar.',
  worker: 'demo-mac', status: 'failed', outcome: 'failed', createdAt: NOW - ago('5h'), startedAt: NOW - ago('5h'), endedAt: NOW - ago('4h55m'), reason: 'the worker disconnected', runner: 'codex',
  card: { bot: 'helperbot', id: 'TASK-43', written: 1, noteAt: 0, started: true, closed: true },
})
const PACKAGED = rec('j-pkg444', {
  prompt: 'Water the beds and write it in the garden log.',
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
const WATCHED = rec('j-trm666', {
  prompt: TASK,
  status: 'running', createdAt: NOW - ago('9m'), startedAt: NOW - ago('8m40s'), steerable: true, terminal: true, takeable: true,
  card: { bot: 'helperbot', id: 'TASK-45', written: 1, noteAt: 0, started: true, closed: false },
})
const STUCK = rec('j-stk777', {
  prompt: TASK,
  status: 'running', createdAt: NOW - ago('16m'), startedAt: NOW - ago('15m'), steerable: true, terminal: true, takeable: true,
  card: { bot: 'helperbot', id: 'TASK-46', written: 1, noteAt: 0, started: true, closed: false },
})
const TAKEN = rec('j-tkn888', {
  prompt: TASK,
  status: 'running', createdAt: NOW - ago('12m'), startedAt: NOW - ago('11m'), steerable: true, terminal: true, takeable: true,
  takeOver: { at: NOW - ago('2m'), state: 'waiting', unread: 0 },
  card: { bot: 'helperbot', id: 'TASK-47', written: 1, noteAt: 0, started: true, closed: false },
})
const JOBS = [RUNNING, DONE, FAILED, PACKAGED, WATCHED, STUCK, TAKEN]
/** What the terminal route answers (workers/job-terminal-view.ts TerminalPage): an invented session. */
const terminalOf = (start: string, entries: object[], running: object[]) => {
  const t0 = NOW - ago(start)
  return { entries: entries.map((e, i) => ({ at: t0 + i * 9_000, ...e })), next: entries.length, more: false, earlier: false, running, now: NOW, mayStop: true }
}
const SESSION = [
  { k: 'say', text: 'The sign-in page sends people back to the home page. I will read the redirect first.' },
  { k: 'tool', id: 't1', text: 'Read src/login.ts' },
  { k: 'cmd', id: 't2', text: 'git log --oneline -12' },
  { k: 'done', id: 't2', text: '3f2a91c Keep the page someone came from\n81bd0e4 Tidy the sign-in form\na40c7d2 First version\n77c1f30 Move the form to its own file\n5b0de92 Add the tests\n1c9aa04 Style the buttons\n0e4417b Start' },
  { k: 'edit', path: 'src/login.ts', add: 12, del: 3 },
  { k: 'cmd', id: 't3', text: 'bun test login' },
  { k: 'done', id: 't3', text: 'tests/login.test.ts:\n(pass) keeps the page someone came from\n(fail) ignores a link to another site\n\n 1 pass\n 1 fail', failed: true },
  { k: 'say', text: 'One case is left: a link to another site must be ignored.' },
  { k: 'edit', path: 'src/login.ts', add: 4, del: 1 },
]
/** The same, to its end: committed. */
const ENDING = [
  { k: 'cmd', id: 't4', text: 'bun test' }, { k: 'done', id: 't4', text: ' 214 pass\n 0 fail\nRan 214 tests across 31 files. [18.20s]' },
  { k: 'cmd', id: 't5', text: 'git commit -am "Send people back to the page they came from"' }, { k: 'done', id: 't5', text: '[job/j-don222 9c41d07] Send people back to the page they came from\n 3 files changed, 58 insertions(+), 9 deletions(-)' },
]
const TERMINALS = {
  'j-run111': terminalOf('8m', [...SESSION, { k: 'tool', id: 't4', text: 'ask Which one should I fix against?' }], [{ id: 't4', text: 'ask Which one should I fix against?', at: NOW - ago('1m30s') }]),
  'j-don222': terminalOf('48m', [...SESSION, ...ENDING], []),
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
}
/** The cards the jobs work on: their titles are the pages' titles. */
const CARDS: [string, string][] = [['TASK-41', 'Pick the branch for the sign-in fix'], ['TASK-42', 'Send people back to the page they came from'], ['TASK-43', 'Check the seed order'], ['TASK-45', 'Fix the sign-in page'], ['TASK-46', 'Fix the sign-in page on phones'], ['TASK-47', 'Tidy the sign-in tests']]
const BOARD = {
  exists: true, statuses: ['To Do', 'In Progress', 'Done'], defaultStatus: 'To Do', doneStatus: 'Done', prefix: 'TASK',
  tasks: CARDS.map(([id, title]) => ({ id, title, status: 'In Progress', assignee: ['@helperbot'], labels: [], dependencies: [], created: '', updated: '', description: '', notes: '', comments: [] })),
}
const answer = Object.fromEntries([
  ['**/api/bot/helperbot/board', BOARD],
  ['**/api/jobs?*', { jobs: JOBS }],
  ...JOBS.map(j => [`**/api/jobs/${j.id}/events?*`, { job: j, events: EVENTS[j.id], next: EVENTS[j.id]!.length }] as [string, unknown]),
  ...Object.entries({ ...TERMINALS, 'j-tkn888': TAKEN_TERMINAL }).map(([id, t]): [string, unknown] => [`**/api/jobs/${id}/terminal*`, t]),
])
const PHONE: [number, number] = [390, 844]
const WIDE: [number, number] = [1440, 900]
const LIGHT = { 'sya:theme': 'light' }
const page = (id: string, view = '') => ({ motion: 'reduce', clock: 'fixed', maxChanged: COMPOSER_NOISE, answer, path: `/job/${id}${view}` }) as const
/** The chat holds `words`, the title came from the card or the task, and nothing is wider than the page. */
const inside = '[...document.querySelectorAll(".app *")].every(e => e.closest("[class*=hidden]") || e.getBoundingClientRect().right <= innerWidth + 1)'
const says = (words: string) => `!!document.querySelector('[data-testid="job-page"] .chat-thread') && ${text(words)}`
const ends = (words: string) => `document.querySelector('[data-testid="job-terminal-pane"]')?.innerText.includes(${JSON.stringify(words)})`
const on = (id: string) => `!!document.querySelector('[data-testid="${id}"]')`
/** The file route answers with the made-up screenshots; the page is opened again with it. */
const withFiles = async (p: Page) => {
  await p.route('**/api/jobs/j-don222/files/*', r => {
    const name = decodeURIComponent(new URL(r.request().url()).pathname.split('/').pop() ?? '')
    return SHOTS[name] ? r.fulfill({ status: 200, contentType: 'image/png', body: SHOTS[name] }) : r.fulfill({ status: 404, json: { error: 'no such file' } })
  })
  await p.reload()
}
const pictures = `document.querySelectorAll('[data-testid="job-file-image"]').length === 2 && [...document.querySelectorAll('[data-testid="job-file-image"]')].every(i => i.complete && i.naturalWidth > 0)`

/** The agent's own page: a device that may see terminals, and an invented session. */
const AGENT = {
  '**/api/terminal-access': { allowed: true },
  '**/api/terminal/sessions': { bots: [{ name: 'helperbot', running: true }], adhoc: [] },
  '**/api/terminal/helperbot': { bot: 'helperbot', session: 'helperbot', running: true, adhoc: false, text: ['> Is the tomato order ready?', '', '⏺ Read(notes/seed-order.md)', '  ⎿  Read 18 lines', '', '⏺ Yes: two packets of Roma and one of cherry. I will place it when you', '  say so.', '', '────────────────────────────────', '❯ '].join('\n') },
}
const agent = { motion: 'reduce', clock: 'fixed', maxChanged: COMPOSER_NOISE, answer: AGENT } as const

export const scenes: Scene[] = [
  shot('job-chat-running-desktop', 'A running job as a conversation (desktop, dark): the task folded after a few lines, what the job said, what it did in between as one closed line each, and at the foot what it runs now over the message box', 'board', {
    ...page('j-trm666'), size: WIDE, ready: `${says('One case is left')} && ${on('job-doing')}`, final: `${text('worked')} && ${text('bun test')} && ${inside}`,
  }),
  shot('job-chat-running-phone', 'A running job as a conversation on a phone (light)', 'board', {
    ...page('j-trm666'), size: PHONE, storage: LIGHT, ready: `${says('One case is left')} && ${on('job-doing')}`, final: `${on('job-state')} && ${inside}`,
  }),
  shot('job-chat-work-phone', 'What a job did between two messages, opened (phone, dark): its commands and edits as Claude Code shows them', 'board', {
    ...page('j-trm666'), size: PHONE, ready: says('One case is left'), act: `document.querySelectorAll('[data-testid="job-work"] button')[1].click()`, then: on('terminal-edit'), final: inside,
  }),
  shot('job-chat-question-desktop', 'A running job that asked something (desktop, light): the question where it was asked, with a box to answer it', 'board', {
    ...page('j-run111'), size: WIDE, storage: LIGHT, ready: `${says('Which one should I fix against?')} && ${on('job-answer-q1')}`, final: `${text('Waiting for your answer')} && ${inside}`,
  }),
  shot('job-chat-question-phone', 'A running job that asked something (phone, dark)', 'board', {
    ...page('j-run111'), size: PHONE, ready: `${says('Which one should I fix against?')} && ${on('job-answer-q1')}`, final: inside,
  }),
  shot('job-chat-ended-desktop', 'A finished job (desktop, dark): its result last, then its commits, its two pictures, and the closed line "What it was given"', 'board', {
    ...page('j-don222'), size: WIDE, ready: says('the page they came from'), act: withFiles, then: pictures, final: `${text('2 commits came back')} && ${on('job-given')} && ${inside}`,
  }),
  shot('job-chat-ended-phone', 'A finished job on a phone (light)', 'board', {
    ...page('j-don222'), size: PHONE, storage: LIGHT, ready: says('the page they came from'), act: withFiles, then: pictures, final: inside,
  }),
  shot('job-chat-old-phone', 'A failed job from an older computer that recorded no terminal (phone, light): why it failed, and the little its log has', 'board', {
    ...page('j-fai333'), size: PHONE, storage: LIGHT, ready: says('the worker disconnected'), final: `!document.querySelector('.chat-composer') && ${inside}`,
  }),
  shot('job-chat-given-phone', '"What it was given" opened (phone, dark): how much of what in plain words, and a button for the names', 'board', {
    ...page('j-pkg444'), size: PHONE, ready: says('Watered the beds'), act: `document.querySelector('[data-testid="job-given"] button').click()`, then: on('job-given-names'), final: `${text('1 skill')} && !${text('seed-catalog')} && ${inside}`,
  }),
  shot('job-terminal-running-desktop', 'A running job\'s Terminal (desktop, dark): its session as Claude Code draws one, at the end the running command with its time, under it Stop this command and Take over', 'board', {
    ...page('j-trm666', '?view=terminal'), size: WIDE, ready: `${ends('+3 lines')} && ${on('job-stop-command')}`, final: `${text('2 min 1')} && !${on('job-stuck')} && ${inside}`,
  }),
  shot('job-terminal-running-phone', 'A running job\'s Terminal on a phone (light page, the terminal itself dark)', 'board', {
    ...page('j-trm666', '?view=terminal'), size: PHONE, storage: LIGHT, ready: `${ends('+3 lines')} && ${on('job-stop-command')}`, final: `${on('job-take-over')} && ${inside}`,
  }),
  shot('job-terminal-stuck-desktop', 'A job whose command has run over 5 minutes with no output (desktop, dark): it says so and points at Stop this command', 'board', {
    ...page('j-stk777', '?view=terminal'), size: WIDE, ready: `${ends('bun run dev')} && ${on('job-stuck')}`, final: `${on('job-stop-command')} && ${inside}`,
  }),
  shot('job-take-over-desktop', 'A job its owner has taken over (desktop, dark): their message and its answer in the terminal, under it one line on what is happening, the message box and Hand it back', 'board', {
    ...page('j-tkn888', '?view=terminal'), size: WIDE, ready: `${on('job-taken-over')} && ${on('terminal-owner')}`, final: `${text('You have taken over')} && ${on('job-hand-back')} && ${inside}`,
  }),
  shot('job-take-over-phone', 'A job its owner has taken over, on a phone (light page)', 'board', {
    ...page('j-tkn888', '?view=terminal'), size: PHONE, storage: LIGHT, ready: `${on('job-taken-over')} && ${on('terminal-owner')}`, final: `${on('job-take-over-box')} && ${inside}`,
  }),
  shot('agent-chat-switch-desktop', 'An agent\'s Chat with the Chat / Terminal switch over it (desktop, dark), on a device that may see terminals', 'board', {
    ...agent, path: '/bot/helperbot', size: WIDE, ready: `${on('agent-tab-terminal')} && !!document.querySelector('.chat-thread .chat-bubble')`, final: inside,
  }),
  shot('agent-chat-switch-phone', 'The same on a phone (light)', 'board', {
    ...agent, path: '/bot/helperbot', size: PHONE, storage: LIGHT, ready: `${on('agent-tab-terminal')} && !!document.querySelector('.chat-thread .chat-bubble')`, final: inside,
  }),
  shot('agent-terminal-desktop', 'An agent\'s Terminal on its own page (desktop, dark): what the Terminal page shows for it', 'board', {
    ...agent, path: '/bot/helperbot?view=terminal', size: WIDE, ready: `${on('agent-tab-terminal')} && ${text('two packets of Roma')}`, final: inside,
  }),
  shot('agent-terminal-phone', 'An agent\'s Terminal on its own page on a phone (light)', 'board', {
    ...agent, path: '/bot/helperbot?view=terminal', size: PHONE, storage: LIGHT, ready: `${on('agent-tab-terminal')} && ${text('two packets of Roma')}`, final: inside,
  }),
]
