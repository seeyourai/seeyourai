// The Jobs tab of Activity: every job on one page. The answer is made by the dashboard's own function from example records (the
// stages have no worker to run a job): a busy afternoon on this computer, three workers and a Claude cloud account, one job that waits for an answer, and nothing at all.

import { shot, text, type Scene } from '../scene-kit.ts'
import { ago, NOW } from '../lib/clock.ts'
import { jobsOverview, type JobsOverview, type OverviewComputer, type QueuedJob, type QueueGroup, type TableRow } from '../../../src/workers/job-overview.ts'
import type { RunRecordJob } from '../../../src/workers/run-record.ts'

const rec = (id: string, card: string, title: string, o: Record<string, unknown> = {}): RunRecordJob => {
  const agent = card.startsWith('GARD') ? 'gardenbot' : 'helperbot'
  return { id, worker: 'demo-linux', status: 'running', createdAt: NOW - ago('30m'), agent, runner: 'claude-code', billing: 'plan', tier: 'workhorse', model: 'sonnet', card: { bot: agent, id: card }, prompt: `Task ${card}: ${title}`, ...o } as RunRecordJob
}
const running = (id: string, card: string, title: string, forMin: string, o: Record<string, unknown> = {}) => rec(id, card, title, { startedAt: NOW - ago(forMin), ...o })
const queued = (id: string, card: string, title: string, sinceMin: string, o: Record<string, unknown> = {}) => rec(id, card, title, { status: 'queued', worker: 'demo-mac', createdAt: NOW - ago(sinceMin), ...o })
const ended = (id: string, card: string, title: string, at: string, took: string, o: Record<string, unknown> = {}) =>
  rec(id, card, title, { status: 'done', outcome: 'done', createdAt: NOW - ago(at) - ago(took), startedAt: NOW - ago(at) - ago(took), endedAt: NOW - ago(at), equivCostUsd: 0.84, tokens: { input: 21_000, output: 9_400, cacheRead: 310_000 }, ...o })
const BUSY = [
  running('j-run001', 'HELP-31', 'The calendar page opens on the day you left it', '48m', { worker: 'demo-mac' }),
  running('j-run002', 'GARD-8', 'A watering plan for the dry weeks', '22m', { worker: 'demo-mac', tier: 'frontier', model: 'opus' }),
  running('j-run003', 'HELP-34', 'Pictures in a report load as you scroll to them', '6m', { worker: 'demo-mac' }),
  running('j-run004', 'HELP-29', 'Search finds a word with an accent', '1h12m'),
  running('j-run005', 'HELP-36', 'Tell a slow answer from a lost one', '3m', { worker: 'this-computer', tier: 'small', model: 'haiku' }),
  running('j-run006', 'GARD-10', 'Compare three rain barrels', '9m', { worker: 'cloud.main' }),
  queued('j-wai001', 'GARD-9', 'Seeds to order before March, with prices', '14m'),
  queued('j-wai002', 'HELP-37', 'The settings page keeps its place when you go back', '9m'),
  queued('j-wai004', 'HELP-39', 'A test for the date picker', '6m'),
  queued('j-wai003', 'HELP-38', 'A printed page has no menu on it', '4m', { worker: 'demo-old', workerAway: { lastSeen: NOW - ago('3h') } }),
  ended('j-end001', 'HELP-30', 'A long name no longer pushes the date off the row', '12m', '26m'),
  ended('j-end002', 'HELP-28', 'Move the photo import to the new format', '40m', '9m', { status: 'failed', outcome: 'failed', reason: 'the tests did not start: the image library is missing on demo-linux', worker: 'demo-linux', equivCostUsd: 0.21 }),
  ended('j-end003', 'GARD-7', 'Which beds had blight last year', '2h', '14m', { worker: 'demo-mac', billing: 'api-key', runner: 'agent-sdk', costUsd: 0.37 }),
  ended('j-end004', 'HELP-27', 'The phone keeps your draft', '1d', '31m'),
  ended('j-end005', 'HELP-26', 'Fewer steps to add a photo', '1d2h', '18m'),
]
const STEPS: Record<string, string> = {
  'j-run001': 'Bash: bun test tests/calendar.test.ts', 'j-run002': 'The rain figures for July are missing, so I use the five-year average instead.',
  'j-run003': 'Edit: src/report/pictures.tsx', 'j-run004': 'Bash: bun run typecheck', 'j-run005': 'Read: src/chat/deadline.ts',
}
const ASKING = [
  running('j-ask001', 'HELP-33', 'Clean up the old exports', '19m', { questions: [{ id: 'q1', text: 'Two exports from last spring are still linked from the garden page. Keep those two, or remove them and the links?', askedAt: NOW - ago('7m') }] }),
  ...BUSY.filter(j => ['j-run001', 'j-run004', 'j-end001'].includes(j.id)),
  ended('j-ask002', 'GARD-6', 'Pick the paint for the shed', '1h', '5m', { outcome: 'blocked', worker: 'demo-mac' }),
]
const COMPUTERS: OverviewComputer[] = [
  { name: 'demo-mac', busy: 0, slots: 6, auto: true, usage: 'memory 71% · CPU 94%' }, { name: 'demo-linux', busy: 0, slots: 4, auto: true, usage: 'memory 38% · CPU 22%' }, { name: 'this-computer', busy: 0, slots: 16, auto: true }, { name: 'cloud.main', busy: 0, slots: 5 },
]
// The table and the queue as workers/job-computers.ts words them; it reads files, so the example states its answer.
const ROOM: Record<string, Pick<TableRow, 'slots' | 'free' | 'why'>> = {
  'demo-mac': { slots: 6, free: 0, why: 'CPU 94%' }, 'demo-old': { slots: 4, free: 0, why: 'away 3h' }, 'cloud.main': { slots: 5, free: 5 }, 'demo-linux': { slots: 4, free: 4 }, 'this-computer': { slots: 16, free: 5 },
}
const table = (jobs: RunRecordJob[]): TableRow[] => Object.entries(ROOM).map(([name, room]) => {
  const running = jobs.filter(j => j.worker === name && j.status === 'running').length
  return { name, ...room, running, free: room.why ? 0 : Math.min(room.free, room.slots! - running), waiting: jobs.filter(j => j.worker === name && j.status === 'queued').length }
}).sort((a, b) => Number(!a.waiting) - Number(!b.waiting) || a.name.replace('this-', 'this ').localeCompare(b.name.replace('this-', 'this ')))
const ROWS: Record<string, Omit<QueuedJob, 'id'>> = {
  'j-wai001': { place: 1, only: ['needs a Mac'] }, 'j-wai002': { place: 2, only: ['sent there by name'] },
  'j-wai004': { place: 3, only: ['any computer'], on: 'demo-linux', moves: true }, 'j-wai003': { place: 1, only: ['sent there by name'] },
}
const WHY: Record<string, string> = { 'demo-mac': 'CPU 94%, takes the next job when one more fits under 80%', 'demo-old': 'away 3h, starts when it is back' }
const queue = (jobs: RunRecordJob[]): QueueGroup[] => Object.entries(WHY).flatMap(([computer, why]) => {
  const mine = jobs.filter(j => j.worker === computer && j.status === 'queued')
  return mine.length ? [{ computer, for: '{c}', why, total: mine.length, jobs: mine.map(j => ({ id: j.id, ...ROWS[j.id]! })) }] : []
})
const page = (jobs: RunRecordJob[], o: { agent?: string; finished?: number } = {}): JobsOverview => {
  const p = jobsOverview(jobs, COMPUTERS.map(c => ({ ...c, busy: jobs.filter(j => j.worker === c.name && j.status === 'running').length })), { since: NOW - ago('14h'), ...o })
  for (const g of p.running) for (const j of g.jobs) if (STEPS[j.id]) j.step = STEPS[j.id]!
  return { ...p, table: table(jobs), queue: queue(jobs.filter(j => !o.agent || j.agent === o.agent)) }
}
const jobs = (answer: JobsOverview, path = '/activity?view=jobs') => ({ motion: 'reduce', clock: 'fixed', path, answer: { '**/api/jobs/overview?*': answer } }) as const
/** The example machine's own answer: no job was ever asked for there. */
const real = { motion: 'reduce', clock: 'fixed', path: '/activity?view=jobs' } as const
const ready = `!!document.querySelector('[data-testid="jobs-page"]')`
/** Nothing is wider than the page. */
const fits = 'document.documentElement.scrollWidth <= innerWidth'

export const scenes: Scene[] = [
  shot('jobs-page-desktop', 'Activity, Jobs: a table of every computer with what it runs, what it has room for and what waits there, the queue by what it waits for, and what finished today (desktop)', 'board', {
    ...jobs(page(BUSY)), size: [1280, 1970], ready: `${ready} && ${text('HELP-31')}`, final: `${fits} && ${text('3 wait for demo-mac')} && ${text('Show more')}`,
  }),
  shot('jobs-page-phone', 'The same page on a phone', 'board', {
    ...jobs(page(BUSY)), size: [390, 2300], ready: `${ready} && ${text('HELP-31')}`, final: `${fits} && ${text('moves to demo-linux by itself')}`,
  }),
  shot('jobs-page-asking-desktop', 'Activity, Jobs: under the table of computers, a job that asks something comes first, with its question; under it one that stopped on a question today (desktop)', 'board', {
    ...jobs(page(ASKING)), size: [1280, 1100], ready: `${ready} && ${text('Needs an answer')}`, final: `${fits} && ${text('Keep those two')}`,
  }),
  shot('jobs-page-asking-phone', 'The same on a phone', 'board', {
    ...jobs(page(ASKING)), size: [390, 1250], ready: `${ready} && ${text('Needs an answer')}`, final: `${fits} && ${text('Keep those two')}`,
  }),
  shot('jobs-page-empty-desktop', 'Activity, Jobs before any job was asked for: the counts at 0 and what a job is (desktop)', 'board', {
    ...real, size: [1280, 500], ready: `${ready} && ${text('No jobs yet')}`, final: fits,
  }),
  shot('jobs-page-empty-phone', 'The same on a phone', 'board', {
    ...real, size: [390, 600], ready: `${ready} && ${text('No jobs yet')}`, final: fits,
  }),
  shot('jobs-page-agent-phone', "One agent's own Activity, Jobs: only its jobs, and a way to every agent's (phone)", 'board', {
    ...jobs(page(BUSY, { agent: 'helperbot' }), '/bot/helperbot/activity?view=jobs'), size: [390, 1900], ready: `${ready} && ${text('HELP-31')}`, final: `${fits} && ${text('Jobs of every agent')}`,
  }),
]
