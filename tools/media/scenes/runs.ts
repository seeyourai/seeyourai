// Runs: what ran, where and what it cost, on an agent's Activity, a card's page and a computer's
// card. The job list is answered with example records (the stages have no worker to run one):
// one cost reported, one not known, one failed, one stopped on a question, one old record from
// before the fields existed.

import { shot, text, type Scene } from '../scene-kit.ts'
import { ago, NOW } from '../lib/clock.ts'

const done = (id: string, o: Record<string, unknown>) => ({
  id, worker: 'demo-linux', prompt: 'x', status: 'done', createdAt: NOW - ago('3h'), timeoutSec: 1800, seq: 1, events: 4, eventBytes: 200,
  agent: 'helperbot', runner: 'claude-code', ...o,
})
const JOBS = [
  done('j-a1b2c3', { createdAt: NOW - ago('25m'), startedAt: NOW - ago('24m'), endedAt: NOW - ago('10m'), outcome: 'done', billing: 'plan', card: { bot: 'helperbot', id: 'TASK-3', written: 4, noteAt: 0, started: true, closed: true } }),
  done('j-d4e5f6', { createdAt: NOW - ago('2h'), startedAt: NOW - ago('2h'), endedAt: NOW - ago('1h50m'), outcome: 'done', billing: 'api-key', costUsd: 0.37, card: { bot: 'helperbot', id: 'TASK-3', written: 2, noteAt: 0, started: true, closed: true } }),
  done('j-071829', { worker: 'demo-mac', createdAt: NOW - ago('5h'), startedAt: NOW - ago('5h'), endedAt: NOW - ago('4h55m'), status: 'failed', outcome: 'failed', reason: 'the worker disconnected', runner: 'codex', card: { bot: 'helperbot', id: 'TASK-2', written: 1, noteAt: 0, started: true, closed: true } }),
  done('j-3a4b5c', { createdAt: NOW - ago('1d'), startedAt: NOW - ago('1d'), endedAt: NOW - ago('23h40m'), outcome: 'blocked', billing: 'plan' }),
  // Written before the run record: no agent, runner, billing, cost or outcome of its own.
  { id: 'j-0ld123', worker: 'demo-linux', prompt: 'x', status: 'done', createdAt: NOW - ago('3d'), startedAt: NOW - ago('3d'), endedAt: NOW - ago('2d23h'), timeoutSec: 1800, seq: 1, events: 1, eventBytes: 20, askedBy: 'helperbot' },
]
const answer = { '**/api/jobs?*': { jobs: JOBS } }
const still = { motion: 'reduce', answer } as const
const drawn = `!!document.querySelector('.app') && !/Loading|Inspecting|Looking…/.test(document.body.innerText)`
const rows = (testid: string, n: number) => `document.querySelectorAll('[data-testid="${testid}"] [data-testid^="run-j-"]').length === ${n}`

export const scenes: Scene[] = [
  shot('runs-agent-phone', "An agent's Activity: Runs, each with its outcome, computer, runner, billing, cost (unknown when no runner reported one) and time (phone)", 'board', {
    ...still, path: '/bot/helperbot/activity', size: [390, 900],
    ready: `${drawn} && ${rows('agent-runs', 5)} && ${text('cost unknown')}`,
    final: `${text('$0.37')} && ${text('billing unknown')}`,
  }),
  shot('runs-card-phone', "A card's page: the runs linked to this card (phone)", 'board', {
    ...still, path: '/bot/helperbot/task/task-3', size: [390, 1900],
    ready: `${drawn} && !!document.querySelector('[data-testid="task-page"]') && ${rows('task-runs', 2)}`,
    final: `${text('Claude Code · API key · $0.37')}`,
  }),
  shot('runs-computer-phone', "A computer's card on Machines: the runs that ran on it (phone)", 'worker-management', {
    ...still, path: '/machines/demo-linux', size: [390, 1300],
    init: "document.cookie = 'sya_session=example-media-owner; Path=/'",
    ready: `!!document.querySelector('[data-testid="worker-card-demo-linux"]') && ${rows('computer-runs-demo-linux', 4)}`,
    clip: '[data-testid="worker-card-demo-linux"]',
    final: `${text('Claude Code · plan · cost unknown')}`,
  }),
]
