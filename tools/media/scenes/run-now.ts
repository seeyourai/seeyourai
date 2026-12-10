// Run now on a card's page: the one button that hands the card to a job (before anything has run), the card with
// its job queued or running on a computer, and after it ended (the button reads Run again). The job list is
// answered with example records: the stages have no worker to run one.

import { pair, text, type Scene } from '../scene-kit.ts'
import { ago, NOW } from '../lib/clock.ts'

const job = (o: Record<string, unknown>, id = 'TASK-7') => ({
  id: 'j-5c2e91', worker: 'demo-linux', prompt: 'x', status: 'running', createdAt: NOW - ago('7m'), startedAt: NOW - ago('6m'), timeoutSec: 1800, seq: 1, events: 3, eventBytes: 120,
  agent: 'helperbot', runner: 'claude-code', billing: 'plan', card: { bot: 'helperbot', id, written: 2, noteAt: 0, started: true, closed: false }, ...o,
})
const drawn = `!!document.querySelector('.app') && !/Loading|Inspecting|Looking…/.test(document.body.innerText) && !!document.querySelector('[data-testid="task-page"]')`
const base = { motion: 'reduce' } as const
const jobsOf = (jobs: object[]) => ({ '**/api/jobs?*': { jobs } })

export const scenes: Scene[] = [
  ...pair('run-now-ready', "A card's page: Run now under the title, and where it will run (this computer); nothing has run yet", 'board', {
    ...base, path: '/bot/helperbot/task/task-7', answer: jobsOf([]),
    ready: `${drawn} && !!document.querySelector('[data-testid="run-now-button"]')`,
    final: `${text('Runs on this computer. You hear back once')} && document.querySelector('[data-testid="run-now-button"]')?.textContent === 'Run now'`,
  }),
  ...pair('run-now-billed', "A card's page for an agent that runs on the Agent SDK: Run now says before the press that an API key pays for it, up to what, and from which key", 'board', {
    ...base, path: '/bot/helperbot/task/task-7', answer: { ...jobsOf([]), '**/api/jobs/terms**': { billed: true, maxBudgetUsd: 5, maxTurns: 100, keyFrom: 'agent' } },
    ready: `${drawn} && !!document.querySelector('[data-testid="run-now-button"]')`,
    final: `${text("Billed to an API key (Agent SDK), not your plan: up to $5, 100 turns, from the agent's key.")} && document.querySelector('[data-testid="run-now-button"]')?.textContent === 'Run now'`,
  }),
  ...pair('run-now-running', "A card's page (In Progress) while its job runs on demo-linux: its state and the way to the run, and no second button", 'board', {
    ...base, path: '/bot/helperbot/task/task-2', answer: jobsOf([job({}, 'TASK-2')]),
    ready: `${drawn} && !!document.querySelector('[data-testid="run-now-job"]')`,
    final: `${text('Running on demo-linux · 6m')} && !document.querySelector('[data-testid="run-now-button"]') && !!document.querySelector('#run-j-5c2e91')`,
  }),
  ...pair('run-now-ended', "A card's page after its job ended: Done on demo-linux, the way to the run, and Run again", 'board', {
    ...base, path: '/bot/helperbot/task/task-7', answer: jobsOf([job({ status: 'done', outcome: 'done', endedAt: NOW - ago('2m'), runner: 'agent-sdk', billing: 'api-key', costUsd: 0.0421, tokens: { input: 38200, output: 3100 }, modelUsed: 'claude-example-1', card: { bot: 'helperbot', id: 'TASK-7', written: 4, noteAt: 0, started: true, closed: true } })]),
    ready: `${drawn} && !!document.querySelector('[data-testid="run-now-job"]')`,
    final: `${text('Done on demo-linux · 4m')} && ${text('Agent SDK · API key · $0.04 · 41.3k tokens')} && ${text('Run again goes to this computer')} && document.querySelector('[data-testid="run-now-button"]')?.textContent === 'Run again'`,
  }),
]
