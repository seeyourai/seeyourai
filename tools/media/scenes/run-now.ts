// Run now on a card's page: the one button that hands the card to a job (before anything has run), the card with
// its job queued or running on a computer, and after it ended (the button reads Run again). The job list is
// answered with example records: the stages have no worker to run one.

import { pair, text, until, type Scene, type SceneEnv } from '../scene-kit.ts'
import { ago, NOW } from '../lib/clock.ts'

const job = (o: Record<string, unknown>, id = 'TASK-7') => ({
  id: 'j-5c2e91', worker: 'demo-linux', prompt: 'x', status: 'running', createdAt: NOW - ago('7m'), startedAt: NOW - ago('6m'), timeoutSec: 1800, seq: 1, events: 3, eventBytes: 120,
  agent: 'helperbot', runner: 'claude-code', billing: 'plan', card: { bot: 'helperbot', id, written: 2, noteAt: 0, started: true, closed: false }, ...o,
})
const drawn = `!!document.querySelector('.app') && !/Loading|Inspecting|Looking…/.test(document.body.innerText) && !!document.querySelector('[data-testid="task-page"]')`
const base = { motion: 'reduce' } as const
const jobsOf = (jobs: object[]) => ({ '**/api/jobs?*': { jobs }, '**/api/jobs/placement': { ok: true, computer: 'this-computer', local: true, harness: 'claude', model: null, tier: null, reason: 'this computer can run it' } })
// Where the press would go: this computer has jobs turned off, so the computer that fits is picked (Best available).
const placed = { ok: true, computer: 'demo-linux', local: false, harness: 'claude', model: 'sonnet', tier: 'workhorse', reason: 'this computer has jobs turned off' }
const noFit = { ok: false, why: 'No connected computer has Codex: add a worker that does' }

export const scenes: Scene[] = [
  ...pair('run-now-ready', "A card's page: Run now under the title, Where set to Best available, and the computer it picked and why (demo-linux, this computer has jobs turned off); nothing has run yet", 'board', {
    ...base, path: '/bot/helperbot/task/task-7', answer: { ...jobsOf([]), '**/api/jobs/placement': placed },
    ready: `${drawn} && !!document.querySelector('[data-testid="run-now-button"]')`,
    final: `${text('Runs on demo-linux (Workhorse · sonnet) because this computer has jobs turned off. You hear back once')} && !!document.querySelector('[aria-label="Where"]') && document.querySelector('[data-testid="run-now-button"]')?.textContent === 'Run now'`,
  }),
  ...pair('run-now-no-fit', "A card's page when no connected computer can run what was asked: Where says so in plain words and what to do about it", 'board', {
    ...base, path: '/bot/helperbot/task/task-7', answer: { ...jobsOf([]), '**/api/jobs/placement': noFit },
    ready: `${drawn} && !!document.querySelector('[data-testid="run-now-button"]')`,
    final: `${text('No connected computer has Codex: add a worker that does.')} && document.querySelector('[data-testid="run-now-button"]')?.textContent === 'Run now' && document.querySelector('[data-testid="run-now-button"]')?.hasAttribute('disabled')`,
  }),
  ...pair('run-now-billed', "A card's page for an agent that runs on the Agent SDK: Run now says before the press that an API key pays for it, up to what, and from which key", 'board', {
    ...base, path: '/bot/helperbot/task/task-7', answer: { ...jobsOf([]), '**/api/jobs/terms**': { billed: true, maxBudgetUsd: 5, maxTurns: 100, keyFrom: 'agent' } },
    ready: `${drawn} && !!document.querySelector('[data-testid="run-now-button"]')`,
    final: `${text("Billed to an API key (Agent SDK), not your plan: up to $5, 100 turns, from the agent's key.")} && document.querySelector('[data-testid="run-now-button"]')?.textContent === 'Run now'`,
  }),
  ...pair('run-now-builds', "A card's page for a card whose labels name a repo: Run now says what it builds, from which branch and with which model", 'board', {
    ...base, path: '/bot/helperbot/task/task-7', answer: { ...jobsOf([]), '**/api/jobs/terms**': { billed: false, builds: { repo: 'https://github.com/example-org/demo-app', ref: 'main', model: 'opus' } } },
    ready: `${drawn} && !!document.querySelector('[data-testid="run-now-builds"]')`,
    final: `${text('example-org/demo-app')} && !!document.querySelector('[data-testid="run-now-builds"]')`,
  }),
  // Run with: the tier or model this press asks for, open on a phone. Each tier is one line on what it is good at.
  // Its own steps: the picture's resize after a step would close the list.
  { name: 'run-now-run-with-phone', file: 'run-now-run-with-phone.webp', stage: 'board',
    about: "A card's page with Run with open: the usual model, then each model tier with its one line on what it is good at, then models by name (phone)",
    async shoot(env: SceneEnv) {
      const page = await env.page({ url: `${env.url}/bot/helperbot/task/task-7`, width: 390, height: 844, scale: 2, phone: true, clock: 'fixed', motion: 'reduce', answer: jobsOf([]) })
      await until(page, `${drawn} && !!document.querySelector('[data-testid="run-now-button"]') && !!document.querySelector('[aria-label="Run with"]')`, false, 'Run with')
      const pick = page.getByRole('combobox', { name: 'Run with' })
      await pick.evaluate(e => window.scrollBy(0, e.getBoundingClientRect().top - 200))
      await pick.focus()
      await page.keyboard.press('ArrowDown')
      await until(page, `document.querySelectorAll('[role=option]').length >= 6 && ${text('Workhorse: building to a clear spec')}`, false, 'the Run with list')
      await env.settle(page, { network: false })
      return await page.screenshot({ type: 'png' })
    } },
  // Harness, open on a phone: Claude Code on the plan, or Claude Agent SDK on an API key with its cap.
  { name: 'run-now-harness-phone', file: 'run-now-harness-phone.webp', stage: 'board',
    about: "A card's page with Harness open: Claude Code (your plan) and Claude Agent SDK (API key, billed per token, up to $5) as two separate options, the SDK with its one line (phone)",
    async shoot(env: SceneEnv) {
      const answer = { ...jobsOf([]), '**/api/jobs/terms**': { billed: true, maxBudgetUsd: 5, maxTurns: 100, keyFrom: 'agent' } }
      const page = await env.page({ url: `${env.url}/bot/helperbot/task/task-7`, width: 390, height: 844, scale: 2, phone: true, clock: 'fixed', motion: 'reduce', answer })
      await until(page, `${drawn} && !!document.querySelector('[data-testid="run-now-button"]') && !!document.querySelector('[aria-label="Harness"]')`, false, 'Harness')
      const pick = page.getByRole('combobox', { name: 'Harness' })
      await pick.evaluate(e => window.scrollBy(0, e.getBoundingClientRect().top - 200))
      await pick.focus()
      await page.keyboard.press('ArrowDown')
      await until(page, `document.querySelectorAll('[role=option]').length >= 2 && ${text('Claude Agent SDK — API key, billed per token, up to $5')}`, false, 'the Harness list')
      await env.settle(page, { network: false })
      return await page.screenshot({ type: 'png' })
    } },
  // Where, open on a phone: demo-linux has no credit left on its meter, so it is greyed out with the reason until it has some.
  { name: 'run-now-where-no-credit-phone', file: 'run-now-where-no-credit-phone.webp', stage: 'board',
    about: "A card's page with Where open: This computer, and demo-linux greyed out with 'limit reached, back Dec 15 22:34' because its tool is out of credit (phone)",
    async shoot(env: SceneEnv) {
      const worker = { name: 'demo-linux', createdAt: 1, job: null, connected: true, lastSeen: 1 }
      const answer = { ...jobsOf([]), '**/api/workers': { isOwner: true, legacyWorkers: 0, invites: [], workers: [worker] },
        '**/api/jobs/credit': { tools: [{ computer: 'demo-linux', local: false, harness: 'claude', reason: 'limit reached, back Dec 15 22:34' }] } }
      const page = await env.page({ url: `${env.url}/bot/helperbot/task/task-7`, width: 390, height: 844, scale: 2, phone: true, clock: 'fixed', motion: 'reduce', answer })
      await until(page, `${drawn} && !!document.querySelector('[data-testid="run-now-button"]') && !!document.querySelector('[aria-label="Where"]')`, false, 'Where')
      const pick = page.getByRole('combobox', { name: 'Where' })
      await pick.evaluate(e => window.scrollBy(0, e.getBoundingClientRect().top - 200))
      await pick.focus()
      await page.keyboard.press('ArrowDown')
      await until(page, `document.querySelectorAll('[role=option]').length >= 3 && ${text('limit reached, back Dec 15 22:34')}`, false, 'the Where list')
      await env.settle(page, { network: false })
      return await page.screenshot({ type: 'png' })
    } },
  ...pair('run-now-running', "A card's page (In Progress) while its job runs on demo-linux: its state and the way to the run, and no second button", 'board', {
    ...base, path: '/bot/helperbot/task/task-2', answer: jobsOf([job({}, 'TASK-2')]),
    ready: `${drawn} && !!document.querySelector('[data-testid="run-now-job"]')`,
    final: `${text('Running on demo-linux · 6m')} && !document.querySelector('[data-testid="run-now-button"]') && !!document.querySelector('#run-j-5c2e91')`,
  }),
  ...pair('run-now-ended', "A card's page after its job ended: Done on demo-linux, the way to the run, and Run again", 'board', {
    ...base, path: '/bot/helperbot/task/task-7', answer: jobsOf([job({ status: 'done', outcome: 'done', endedAt: NOW - ago('2m'), runner: 'agent-sdk', billing: 'api-key', costUsd: 0.0421, tokens: { input: 38200, output: 3100 }, modelUsed: 'claude-example-1', tier: 'workhorse', model: 'sonnet', placed: 'Best available: demo-linux (Workhorse · sonnet), because this computer has jobs turned off', card: { bot: 'helperbot', id: 'TASK-7', written: 4, noteAt: 0, started: true, closed: true } })]),
    ready: `${drawn} && !!document.querySelector('[data-testid="run-now-job"]')`,
    final: `${text('Done on demo-linux · 4m')} && ${text('Agent SDK · API key · $0.04 · 41.3k tokens · Workhorse (sonnet) · claude-example-1')} && ${text('Best available: demo-linux (Workhorse · sonnet), because this computer has jobs turned off')} && ${text('Runs on this computer.')} && document.querySelector('[data-testid="run-now-button"]')?.textContent === 'Run again'`,
  }),
]
