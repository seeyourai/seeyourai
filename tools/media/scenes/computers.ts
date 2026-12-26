// A computer that has gone offline (stages/computers.ts): Home with the offline computer's group,
// "Offline · last seen 3h 5m ago", its last-known bots greyed; the Computers list on the Machines
// page (2 / 3 online) with Forget this computer and Hide, and with its Hidden list open.

import { createHash } from 'node:crypto'
import { pair, shot, text, type Scene, type Shot } from '../scene-kit.ts'
import { WORKER_BUSY } from '../../../src/workers/worker-commands.ts'
import { commandErrorWords } from '../../../src/workers/worker-command-words.ts'
import { formatJoinLink } from '../../../src/workers/worker-trust.ts'
import { exampleAiSetup } from '../lib/ai-setup-example.ts'
import { NOW } from '../lib/clock.ts'

// innerText follows CSS text-transform, so tags read in capitals.
const OFFLINE = `document.body.innerText.toLowerCase().includes('offline · last seen') && !!document.querySelector('[data-testid="host-demo-linux"]')`
const MACHINES = `document.body.innerText.includes('Forget this computer') && document.body.innerText.toLowerCase().includes('2 / 3 online') && !!document.querySelector('[data-testid="hidden-computers"]')`
const still = { motion: 'reduce' } as const

const workers = {
  ...still,
  path: '/machines/demo-linux',
  init: "document.cookie = 'sya_session=example-media-owner; Path=/'",
  ready: `['Stop gardenbot', 'Start helperbot'].every(label => !!document.querySelector('[data-testid="worker-card-demo-linux"] button[aria-label="' + label + '"]'))`,
  clip: '[data-testid="worker-card-demo-linux"]',
}

// Add worker, typed and made. The link's token and pin are fixed example values (the stage would
// make a fresh random token every run): the answer stands in for the dashboard's reply.
const example = (phrase: string) => createHash('sha256').update(phrase).digest('base64url')
export const EXAMPLE_LINK = formatJoinLink({
  url: 'https://100.64.0.1:4303',
  pin: `sha256-${example('example worker certificate')}`,
  token: `syaj_${example('example join token')}`,
  name: 'demo-box',
})
const addWorker: Omit<Shot, 'size'> = {
  ...workers,
  path: '/machines',
  ready: `!!document.querySelector('[data-testid="worker-instances"]')`,
  answer: { '**/api/workers/invite': { ok: true, name: 'demo-box', expiresAt: NOW + 60 * 60_000, link: EXAMPLE_LINK, command: `seeyourai worker join '${EXAMPLE_LINK}'`, warnings: [], version: '2026.12.40', code: 'K7P-4QX', address: '100.64.0.1:4303', fingerprint: '1A2B3-C4D5E' } },
  act: async page => {
    await page.getByRole('button', { name: 'Add worker', exact: true }).click()
    await page.getByLabel('Worker name').fill('demo-box')
    await page.getByRole('button', { name: 'Make the command', exact: true }).click()
  },
  then: `!!document.querySelector('[data-testid="add-worker"] [data-testid="add-worker-code"]')`,
  clip: undefined,
}

// Sign-in not required: Add worker explains why it must be, and offers the one thing to do.
const signInStep = (step: string, init: string): Omit<Shot, 'size'> => ({
  ...still,
  path: '/machines',
  init,
  ready: `!!document.querySelector('[data-testid="worker-instances"]')`,
  act: async page => { await page.getByRole('button', { name: 'Add worker', exact: true }).click() },
  then: `!!document.querySelector('[data-testid="add-worker-signin"][data-step="${step}"]')`,
})
const OWNER = "document.cookie = 'sya_session=example-media-owner; Path=/'"

const busy: Omit<Shot, 'size'> = {
  ...workers,
  act: async page => {
    const update = { name: 'Update', exact: true } as const
    await page.getByTestId('worker-card-demo-linux').getByRole('button', update).click()
    await page.getByRole('dialog').getByRole('button', update).click()
  },
  // The page words the refusal for the owner (commandErrorWords), not the worker's raw error.
  then: text(commandErrorWords(WORKER_BUSY, 'demo-linux')),
  final: text(commandErrorWords(WORKER_BUSY, 'demo-linux')),
}

// Inspect on a worker card: its facts and the tail of its manage log (the answer stands in for the worker's reply).
const inspect: Omit<Shot, 'size'> = {
  ...workers,
  answer: { '**/api/workers/demo-linux/inspect*': {
    worker: 'demo-linux',
    inspect: {
      version: '2026.12.40',
      selfCheck: { status: 'passed', version: '2026.12.40' },
      disk: { totalBytes: 500 * 1024 ** 3, freeBytes: 312 * 1024 ** 3 },
      jobRunning: false, paused: false, uptimeSec: 3 * 86400 + 4 * 3600,
      agents: [{ name: 'helperbot', status: 'RUNNING' }, { name: 'gardenbot', status: 'STOPPED' }],
      log: ['[14:31:02] manage: info ok', '[14:41:07] manage: info ok', '[14:48:19] job j-0000000001 finished', '[14:52:40] self-check passed (v2026.12.40)'],
      collectedAt: NOW - 20_000,
    },
    command: { id: 'c-example', worker: 'demo-linux', kind: 'inspect', status: 'done', createdAt: NOW - 25_000 },
  } },
  act: async page => { await page.getByTestId('worker-card-demo-linux').getByRole('button', { name: 'Inspect', exact: true }).click() },
  then: text('self-check passed'),
  clip: '[data-testid="worker-card-demo-linux"]',
}

// Jobs on this computer itself: on (Auto), trusted, one run done and one running.
const localJobs = {
  ...still,
  path: '/machines/this-computer?section=jobs',
  init: "document.cookie = 'sya_session=example-media-owner; Path=/'",
  ready: `!!document.querySelector('[data-testid="local-runs"] [data-testid="run-j-0000000003"]') && !!document.querySelector('[data-testid="local-runs"] [data-testid="run-j-0000000002"]')`,
  clip: '[data-testid="local-jobs"]',
}

// "Claude Code channels" on this computer: found off by the organization, so all agents here start typed.
const channels: Omit<Shot, 'size'> = {
  ...still,
  path: '/agent-settings',
  init: "document.cookie = 'sya_session=example-media-owner; Path=/'",
  answer: { '**/api/channels-check': { check: { state: 'off', kind: 'policy', reason: 'not enabled by org policy', at: new Date(NOW - 4 * 60_000).toISOString() }, text: 'Turned off by your organization, checked 4 min ago', delivery: 'auto', running: false, isOwner: true } },
  ready: `!!document.querySelector('[data-testid="channels-check"]') && document.body.innerText.includes('Turned off by your organization')`,
  clip: '[data-testid="channels-check"]',
}

// "Defaults for every agent" on this computer: model and effort set once, auto permission checks, Remote Control on.
const defaults: Omit<Shot, 'size'> = {
  ...still,
  path: '/agent-settings',
  init: "document.cookie = 'sya_session=example-media-owner; Path=/'",
  answer: { '**/api/install-defaults': { defaults: { model: 'opus[1m]', effort: 'medium', permissionMode: 'auto', remoteControl: true, startAtLogin: true, stopAccountSync: false, creditAi: null }, isOwner: true, creditFromClaude: null } },
  ready: `!!document.querySelector('[data-testid="install-defaults"]') && document.body.innerText.includes('Defaults for every agent')`,
  clip: '[data-testid="install-defaults"]',
}

// The Steward's switch on Agent settings: on with a Steward running, and off with its memory kept.
const hostSwitch = (state: 'on' | 'off', ready: string): Omit<Shot, 'size'> => ({
  ...still,
  path: '/agent-settings',
  init: "document.cookie = 'sya_session=example-media-owner; Path=/'",
  answer: { '**/api/maintainer': { maintainer: 'steward', off: state === 'off', made: 'steward', state, isOwner: true, open: [] } },
  ready: `!!document.querySelector('[data-testid="host-switch"][data-state="${state}"]') && document.body.innerText.includes('${ready}')`,
  clip: '[data-testid="host-switch"]',
})

// The same machine listed as a computer and as a worker (named laptop-worker): one card when its node id is known, two when not.
const oneMachine = (clip: string): Omit<Shot, 'size'> => ({
  ...still,
  path: '/machines',
  init: "document.cookie = 'sya_session=example-media-owner; Path=/'",
  ready: `document.querySelectorAll('[data-testid^="computer-summary-"]').length >= 1 && document.body.innerText.includes('demo-mac')`,
  clip,
})
// The Computers overview: this computer and two workers, each card with its week of jobs and what runs there now.
const overview: Omit<Shot, 'size'> = {
  ...still,
  path: '/machines',
  init: "document.cookie = 'sya_session=example-media-owner; Path=/'",
  ready: `document.querySelectorAll('[data-testid^="computer-summary-"]').length === 3
    && document.querySelectorAll('[data-testid="computer-trend"]').length === 3 && document.body.innerText.includes('1 job')`,
  clip: '[data-testid="computers"]',
}
// Claude cloud accounts among the computers: their cards, the form that adds one, and one's own page.
const cloud: Omit<Shot, 'size'> = {
  ...still, path: '/machines', init: OWNER,
  ready: `document.querySelectorAll('[data-testid^="cloud-card-"]').length === 2 && document.querySelectorAll('[data-testid="computer-trend"]').length === 3`,
}
const cloudCards: Omit<Shot, 'size'> = { ...cloud, act: async page => { await page.getByTestId('cloud-card-cloud.spare').scrollIntoViewIfNeeded() } }
const cloudAdd: Omit<Shot, 'size'> = {
  ...cloud,
  act: async page => { await page.getByRole('button', { name: 'Add Claude cloud', exact: true }).click() },
  then: `!!document.querySelector('[data-testid="add-cloud-steps"]')`,
}
const cloudPage: Omit<Shot, 'size'> = {
  ...cloud, path: '/machines/cloud.main',
  ready: `!!document.querySelector('[data-testid="cloud-sessions"]') && !!document.querySelector('[data-testid="cloud-repos"]')`,
}
// How busy a computer has been, with invented figures: the CPU was full while six jobs ran.
const howBusy: Omit<Shot, 'size'> = {
  ...overview,
  path: '/machines/demo-linux',
  ready: `!!document.querySelector('[data-testid="busy-graphs"] [data-run]')`,
  clip: '[data-testid="computer-busy"]',
}
// A lone install: no other computer and no worker. This computer is still listed, with its version and its Update.
const lone: Omit<Shot, 'size'> = {
  ...overview,
  answer: {
    '**/api/peers*': { self: null, peers: [] },
    '**/api/workers': { isOwner: true, workers: [], invites: [] },
    '**/api/harness/update*': { dir: '/example/seeyourai', binary: true, version: '2026.12.18', latest: '2026.12.21', target: 'v2026.12.21', available: true, downgrade: false, blocked: null, run: null },
  },
  ready: `document.querySelectorAll('[data-testid^="computer-summary-"]').length === 1 && !!document.querySelector('[data-testid="self-update"] button')`,
}
// Add worker offering the computer's own name.
const ownName: Omit<Shot, 'size'> = {
  ...workers,
  path: '/machines',
  ready: `!!document.querySelector('[data-testid="worker-instances"]')`,
  answer: { '**/api/workers/candidates': { names: ['demo-linux'] } },
  act: async page => { await page.getByRole('button', { name: 'Add worker', exact: true }).click() },
  then: `!!document.querySelector('#worker-name') && document.querySelector('#worker-name').value === 'demo-linux'`,
  clip: undefined,
}

// A computer on another person's Tailscale account presented a valid code: it waits for the owner's Approve (workers/worker-approvals.ts).
const joinRequest: Omit<Shot, 'size'> = {
  ...still,
  path: '/machines',
  init: OWNER,
  answer: {
    '**/api/workers': {
      isOwner: true, autoUpdate: true, workers: [], invites: [{ name: 'demo-laptop', expiresAt: NOW + 50 * 60_000 }],
      requests: [{ name: 'demo-laptop', nodeId: 'nDemoLaptop', machine: 'demo-laptop', login: 'member@example.com', requestedAt: NOW - 2 * 60_000 }],
    },
  },
  ready: `!!document.querySelector('[data-testid="worker-request-demo-laptop"] [data-testid="worker-approve-demo-laptop"]')`,
  act: async page => { await page.getByTestId('worker-requests').scrollIntoViewIfNeeded() },
  clip: '[data-testid="worker-instances"]',
}

// A computer that runs another version than this one (an update under way): its status line says so, and its Trusted switch
// sits under its text on a phone. The answer stands in for /api/peers (this computer on one version, demo-mac on an older one).
const differentVersion: Omit<Shot, 'size'> = {
  ...still, path: '/machines/demo-mac', init: OWNER,
  answer: { '**/api/peers*': { self: 'demo-host', peers: [
    { name: 'demo-host', hostname: 'demo-host', ip: '192.0.2.1', os: 'macOS', port: 4300, online: true, reachable: true, self: true, version: '2026.12.2', rttMs: 1, bots: [] },
    { name: 'demo-mac', hostname: 'demo-mac', ip: '192.0.2.2', os: 'macOS', port: 4300, online: true, reachable: true, version: '2026.12.1', rttMs: 9, bots: [], nodeId: 'n-demo-mac' },
  ] } },
  ready: `document.body.innerText.includes('runs v2026.12.1, this computer v2026.12.2') && !!document.querySelector('[data-testid="trusted-computer-row-laptop-worker"]')`,
}

// A computer that is online but has not listed this one: its card says so, and what to run there.
const notSharing: Omit<Shot, 'size'> = {
  ...still, path: '/machines', init: OWNER,
  answer: {
    '**/api/peers*': { self: 'demo-host', peers: [
      { name: 'demo-host', hostname: 'demo-host', ip: '192.0.2.1', os: 'macOS', port: 4300, online: true, reachable: true, self: true, version: '2026.12.2', rttMs: 1, bots: [{ name: 'helperbot', status: 'RUNNING' }] },
      { name: 'demo-mac', hostname: 'demo-mac', ip: '192.0.2.2', os: 'macOS', port: 4300, online: true, reachable: true, version: '2026.12.2', rttMs: 9, notSharing: 'not-listed' },
    ] },
    '**/api/workers': { isOwner: true, workers: [], invites: [] },
  },
  ready: `!!document.querySelector('[data-testid="computer-not-sharing"]')`,
  clip: '[data-testid="computers"]',
}

// "Tell me if it goes quiet" on another computer's page, as the owner sees it on this computer's dashboard: on for demo-mac,
// with who tells them (this computer, by Telegram), after how long, and that it is meant for a computer that is always on.
// `reach` stands in for how this computer can reach the owner; with none, the row says this computer cannot send a message yet.
const quietWatch = (reach: { telegram: boolean; pushDevices: number; problem?: string }, on: boolean): Omit<Shot, 'size'> => ({
  ...still, path: '/machines/demo-mac', init: OWNER,
  answer: {
    '**/api/peers*': { self: 'demo-host', peers: [
      { name: 'demo-host', hostname: 'demo-host', ip: '192.0.2.1', os: 'macOS', port: 4300, online: true, reachable: true, self: true, version: '2026.12.2', rttMs: 1, bots: [] },
      { name: 'demo-mac', hostname: 'demo-mac', ip: '192.0.2.2', os: 'macOS', port: 4300, online: true, reachable: true, version: '2026.12.2', rttMs: 9, bots: [] },
    ] },
    '**/api/peers/watch': { watching: on ? ['demo-mac'] : [], afterMin: 15, self: 'demo-host', reach },
  },
  ready: `!!document.querySelector('[data-testid="quiet-watch-switch-demo-mac"][data-state="${on ? 'checked' : 'unchecked'}"]')${reach.telegram ? '' : ` && !!document.querySelector('[data-testid="quiet-watch-cannot"]')`}`,
  act: async page => { await page.getByTestId('quiet-watch-demo-mac').scrollIntoViewIfNeeded() },
})
const QUIET_TOLD = { telegram: true, pushDevices: 0 }
const QUIET_NO_WAY = { telegram: false, pushDevices: 0, problem: 'no Telegram id for you is set in this computer\'s config (TELEGRAM_ADMIN_CHAT_ID)' }

// One computer's own page (/machines/<name>): what runs there now, its card, its recent runs.
const computerPage: Omit<Shot, 'size'> = {
  ...still, path: '/machines/demo-linux', init: OWNER,
  ready: `!!document.querySelector('[data-testid="computer-title"]') && !!document.querySelector('[data-testid="computer-now"]')`,
}

// The Claude accounts of this computer, as the owner sees them: three in order, the first one out, so the second is used now, and
// the third switched off. `signIn` opens the second one's sign-in, waiting for the code Claude's page shows.
const claudeAccounts = (signIn = false): Omit<Shot, 'size'> => {
  const meter = (window: string, pct: number, hours: number) => ({ group: '', window, windowLabel: window, pct, remainingPct: 100 - pct, resetsAt: new Date(NOW + hours * 3600_000).toISOString() })
  const readAt = new Date(NOW - 3 * 60_000).toISOString()
  const second = signIn ? { signedIn: false, plan: null, usage: null } : { signedIn: true, plan: 'Max', usage: [meter('5-hour', 4, 3), meter('7-day', 12, 100)], readAt }
  return {
    ...still, path: '/machines/this-computer', init: OWNER,
    answer: { '**/api/claude-accounts': {
      accounts: [
        { id: 'first', name: 'main', first: true, primary: signIn, on: true, signedIn: true, plan: 'Max', usage: [meter('5-hour', 38, 2), meter('7-day', signIn ? 91 : 100, 30)], readAt },
        { id: 'a-00000001', name: 'second', first: false, primary: !signIn, on: true, ...second },
        ...(signIn ? [] : [{ id: 'a-00000002', name: 'account-3', first: false, primary: false, on: false, signedIn: true, plan: 'Pro', usage: [meter('5-hour', 0, 5), meter('7-day', 40, 60)], readAt }]),
      ],
      next: !signIn, emails: { first: 'owner@example.com', ...(signIn ? {} : { 'a-00000001': 'helper@example.com', 'a-00000002': 'spare@example.com' }) },
      max: 4, canChange: true,
      logins: signIn ? { 'a-00000001': { state: 'waiting', url: 'https://claude.ai/oauth/authorize?example=1', endsAt: NOW + 9 * 60_000 } } : {},
    } },
    ready: `!!document.querySelector('[data-testid="claude-account-a-00000001"]') && ${text(signIn ? 'not signed in' : 'Use the next one when one is out')}`,
    clip: '[data-testid="claude-accounts"]',
  }
}

// Computers switched off for jobs: each card's "Takes jobs" switch, off with what still runs.
const switchedOff: Omit<Shot, 'size'> = {
  ...still, path: '/machines', init: OWNER,
  ready: `document.querySelectorAll('[data-testid^="cloud-card-"]').length === 2 && ${text('1 still running')} && !!document.querySelector('[data-testid="takes-jobs-this-computer-switch"]')`,
  clip: '[data-testid="computers"]',
}

export const scenes: Scene[] = [
  shot('machines-switched-off-phone', 'Computers on a phone with some switched off for jobs: "Takes jobs" on every card, off reading "takes no jobs" and how many still run', 'switched-off', { ...switchedOff, size: [390, 844] }),
  shot('machines-switched-off-desktop', 'Computers on desktop with some switched off for jobs: "Takes jobs" on every card, off reading "takes no jobs" and how many still run', 'switched-off', { ...switchedOff, size: [1280, 880] }),
  ...pair('machines-cloud', 'Computers: two Claude cloud accounts among the computers, one with two of five jobs running and sessions to clear, one with nothing running and its plan used up, each with what is used of its plan', 'claude-cloud', cloudCards),
  ...pair('machines-cloud-add', 'Add a Claude cloud account: what to do on GitHub and claude.ai in numbered steps, then the fields', 'claude-cloud', cloudAdd),
  ...pair('machines-cloud-account', 'A Claude cloud account\'s own page: what is used of its plan, its limit, the sessions to clear, what runs there now and its repos', 'claude-cloud', cloudPage),
  ...pair('machines-claude-accounts', 'Computers: the Claude accounts signed in on this computer, in the owner\'s order: email, what is left of each plan, on or off, up and down, and the switch to use the next one when one is out', 'ai-setup', claudeAccounts()),
  shot('machines-claude-account-sign-in-phone', 'Computers on a phone: a second Claude account being signed in, waiting for the code from Claude\'s own page', 'ai-setup', { ...claudeAccounts(true), size: [390, 1000] }),
  ...pair('machines-computer-page', 'One computer\'s page: what runs there now (jobs and clones), its card with version, trust and harnesses, and its recent runs', 'worker-busy', computerPage),
  // Needs a worker that is not also a listed computer: on 'worker-busy' demo-linux is remembered as a computer too, so its page
  // (rightly) offers a dashboard link. The overview stage has demo-linux as a worker only.
  shot('machines-not-sharing-phone', 'The Computers list on a phone: a computer that is online but does not share its agents says so, with the command to run on it', 'one-machine', { ...notSharing, size: [390, 844] }),
  shot('machines-version-differs-phone', 'A computer on another version than this one, on a phone: its status line names both versions, and the Trusted switch sits under its text', 'one-machine', { ...differentVersion, size: [390, 1120] }),
  shot('machines-version-differs-desktop', 'A computer on another version than this one, on desktop: its status line names both versions, and the Trusted switch sits beside its text', 'one-machine', { ...differentVersion, size: [1280, 880] }),
  shot('machines-quiet-watch-phone', 'Another computer\'s page on a phone: "Tell me if it goes quiet" on, saying this computer tells you by Telegram after 15 minutes, that it is meant for a computer that is always on, and that the switch is kept on this computer', 'one-machine', { ...quietWatch(QUIET_TOLD, true), size: [390, 844] }),
  shot('machines-quiet-watch-desktop', 'Another computer\'s page on desktop: "Tell me if it goes quiet" on, its text beside the switch', 'one-machine', { ...quietWatch(QUIET_TOLD, true), size: [1280, 880] }),
  shot('machines-quiet-watch-cannot-phone', 'Another computer\'s page on a phone: "Tell me if it goes quiet" off, on a computer that cannot send the owner a message yet, saying why', 'one-machine', { ...quietWatch(QUIET_NO_WAY, false), size: [390, 844] }),
  shot('machines-no-dashboard-phone', 'A worker\'s page: it runs jobs only, so it says it has no dashboard of its own (a computer that serves a dashboard has an Open its dashboard link)', 'overview', {
    ...still, path: '/machines/demo-linux', init: OWNER, size: [390, 844],
    ready: `!!document.querySelector('[data-testid="computer-no-dashboard"]')`,
    act: async page => { await page.getByTestId('computer-no-dashboard').scrollIntoViewIfNeeded() },
  }),
  shot('machines-one-machine-phone', 'Computers on a phone: a computer that is also a worker is ONE card, whose page holds its worker details', 'one-machine', { ...oneMachine('[data-testid="computers"]'), size: [390, 844] }),
  shot('machines-overview-phone', 'Computers overview on a phone: a summary card for this computer and each worker, with what runs there now and its jobs over the last 7 days', 'overview', { ...overview, size: [390, 844] }),
  shot('machines-overview-desktop', 'Computers overview on desktop: a summary card for this computer and each worker, with what runs there now and its jobs over the last 7 days', 'overview', { ...overview, size: [1280, 880] }),
  shot('machines-busy-phone', 'A computer\'s page on a phone, How busy it is: CPU, memory and jobs now, and a graph of the last 24 hours', 'computers-busy', { ...howBusy, size: [390, 844] }),
  shot('machines-busy-desktop', 'A computer\'s page on desktop, How busy it is: CPU, memory and jobs now, and a graph of the last 24 hours', 'computers-busy', { ...howBusy, size: [1280, 880] }),
  shot('machines-lone-phone', 'Computers on an install with no other computer, on a phone: this computer is listed, online, with its version and an Update button', 'overview', { ...lone, size: [390, 844] }),
  shot('machines-lone-desktop', 'Computers on an install with no other computer, on desktop', 'overview', { ...lone, size: [1280, 880] }),
  shot('machines-two-cards-phone', 'Computers on a phone, a computer that gives no machine id: the same machine shows as a computer card and, apart, as a worker (how it looked before the merge)', 'two-cards', { ...oneMachine('[data-testid="computers"]'), size: [390, 844] }),
  shot('machines-add-worker-own-name-phone', 'Add worker on a phone: the name starts as the computer\'s own tailnet name', 'one-machine', { ...ownName, size: [390, 844] }),
  shot('machines-defaults-phone', 'Computers: Defaults for every agent (model, effort, permission checks, Remote Control, start at login), on a phone', 'local-jobs', { ...defaults, size: [390, 844] }),
  shot('machines-defaults-desktop', 'Computers: Defaults for every agent, on desktop', 'local-jobs', { ...defaults, size: [1280, 880] }),
  shot('host-switch-on-phone', 'Agent settings on a phone: the Steward row with its switch on, what the Steward does and "On. Turning it off ends its current session."', 'local-jobs', { ...hostSwitch('on', 'Turning it off ends its current session'), size: [390, 844] }),
  shot('host-switch-on-desktop', 'Agent settings on desktop: the Steward row with its switch on', 'local-jobs', { ...hostSwitch('on', 'Turning it off ends its current session'), size: [1280, 880] }),
  shot('host-switch-off-phone', 'Agent settings on a phone: the Steward row with its switch off, saying "Off. Its memory is kept; turn it on to bring it back."', 'local-jobs', { ...hostSwitch('off', 'Its memory is kept'), size: [390, 844] }),
  shot('host-switch-off-desktop', 'Agent settings on desktop: the Steward row with its switch off', 'local-jobs', { ...hostSwitch('off', 'Its memory is kept'), size: [1280, 880] }),
  shot('machines-insights-phone', 'Computers: this computer\'s specs, disk, and the space See Your AI uses per agent, on a phone', 'insights', {
    ...still, path: '/machines/this-computer', size: [390, 844],
    init: "document.cookie = 'sya_session=example-media-owner; Path=/'",
    ready: `!!document.querySelector('[data-testid="space-helperbot"]')`,
    clip: '[data-testid="computer-insights"]',
  }),
  shot('machines-insights-desktop', 'Computers: this computer\'s specs, disk, and the space See Your AI uses per agent, on desktop', 'insights', {
    ...still, path: '/machines/this-computer', size: [1280, 880],
    init: "document.cookie = 'sya_session=example-media-owner; Path=/'",
    ready: `!!document.querySelector('[data-testid="space-helperbot"]')`,
    clip: '[data-testid="computer-insights"]',
  }),
  shot('machines-sections-phone', 'This computer\'s own page on a phone: its sections Computer, Jobs and Settings, with Computer open', 'insights', {
    ...still, path: '/machines/this-computer', size: [390, 844],
    init: "document.cookie = 'sya_session=example-media-owner; Path=/'",
    ready: `!!document.querySelector('[data-testid="computer-sections"]') && !!document.querySelector('[data-testid="space-helperbot"]')`,
  }),
  shot('machines-ai-setup-phone', 'Computers: installed AI tools, sign-in, plan usage and model counts, then the model tiers with their one-line notes, on a phone', 'ai-setup', {
    ...still, path: '/machines/this-computer', size: [390, 844],
    ready: `${text('Max plan')} && !!document.querySelector('[data-testid="tier-workhorse"] input')`,
    clip: '[data-testid="ai-setup"]',
  }),
  shot('machines-ai-accounts-phone', 'Computers: which account each AI tool is signed in with, as the Owner sees it, on a phone', 'ai-setup', {
    ...still, path: '/machines/this-computer', size: [390, 844],
    // The Owner's view: a picture's own browser is on localhost, where Owner needs a fresh sign-in.
    answer: { '**/api/ai-setup': exampleAiSetup('demo-host', NOW) },
    ready: text('person@example.com'),
    clip: '[data-testid="ai-setup"]',
  }),
  shot('machines-ai-accounts-desktop', 'Computers: which account each AI tool is signed in with, as the Owner sees it, on desktop', 'ai-setup', {
    ...still, path: '/machines/this-computer', size: [1280, 880],
    // The Owner's view: a picture's own browser is on localhost, where Owner needs a fresh sign-in.
    answer: { '**/api/ai-setup': exampleAiSetup('demo-host', NOW) },
    ready: text('person@example.com'),
    clip: '[data-testid="ai-setup"]',
  }),
  shot('machines-ai-out-of-credit-phone', 'Computers: AI tools with nothing left on their meter shown muted with the reason (Grok out of credit, Antigravity back at a set time), the meter still visible, on a phone', 'ai-setup', {
    ...still, path: '/machines/this-computer', size: [390, 844],
    answer: { '**/api/ai-setup': exampleAiSetup('demo-host', NOW, true) },
    ready: `${text('Out of credit')} && ${text('Limit reached, back')}`,
    clip: '[data-testid="ai-setup"]',
  }),
  shot('machines-channels-check-phone', 'Computers: Claude Code channels turned off by the organization, all agents here Auto, on a phone', 'local-jobs', { ...channels, size: [390, 844] }),
  shot('machines-channels-check-desktop', 'Computers: Claude Code channels turned off by the organization, all agents here Auto, on desktop', 'local-jobs', { ...channels, size: [1280, 880] }),
  shot('machines-local-jobs-phone', 'Jobs on this computer itself, on a phone: the switch, how many at once, and its runs', 'local-jobs', { ...localJobs, size: [390, 1000] }),
  shot('machines-local-jobs-desktop', 'Jobs on this computer itself, on desktop', 'local-jobs', { ...localJobs, size: [1280, 880] }),
  shot('machines-worker-phone', 'A worker\'s own page on a phone', 'worker-management', { ...workers, size: [390, 844] }),
  shot('machines-worker-desktop', 'A worker\'s own page on desktop', 'worker-management', { ...workers, size: [1280, 880] }),
  shot('machines-worker-inspect-phone', 'A worker card with Inspect open on a phone: version, self-check, disk, uptime, agents and its log tail', 'worker-management', { ...inspect, size: [390, 844] }),
  shot('machines-worker-inspect-desktop', 'A worker card with Inspect open on desktop', 'worker-management', { ...inspect, size: [1280, 880] }),
  shot('machines-worker-request-phone', 'Workers on a phone: a computer on another person\'s Tailscale account (its login shown) waits to join, with Approve and Decline', 'worker-management', { ...joinRequest, size: [390, 844] }),
  shot('machines-worker-request-desktop', 'Workers on desktop: a computer on another person\'s Tailscale account waits for the owner\'s Approve', 'worker-management', { ...joinRequest, size: [1280, 880] }),
  shot('machines-add-worker-phone', 'Add worker on a phone: one join link to copy to the new worker', 'worker-management', { ...addWorker, size: [390, 844] }),
  shot('machines-add-worker-desktop', 'Add worker on desktop: one join link to copy to the new worker', 'worker-management', { ...addWorker, size: [1280, 880] }),
  shot('machines-add-worker-require-phone', 'Add worker while sign-in is off, on a phone: why it must be on, and Require sign-in', 'worker-signin-off', { ...signInStep('require', OWNER), size: [390, 844] }),
  shot('machines-add-worker-require-desktop', 'Add worker while sign-in is off, on desktop', 'worker-signin-off', { ...signInStep('require', OWNER), size: [1280, 880] }),
  shot('machines-add-worker-pin-phone', 'Add worker with nothing to sign in with yet, on a phone: the terminal command for a PIN', 'worker-no-pin', { ...signInStep('set-pin', ''), size: [390, 844] }),
  shot('machines-worker-busy-phone', 'A worker refuses maintenance while running a job on a phone', 'worker-busy', { ...busy, size: [390, 844] }),
  shot('machines-worker-busy-desktop', 'A worker refuses maintenance while running a job on desktop', 'worker-busy', { ...busy, size: [1280, 880] }),
  shot('fleet-computer-offline', 'Home with one computer offline', 'computers', { ...still, path: '/', size: [1100, 980], ready: OFFLINE }),
  // The whole page, as it scrolls on a phone: the offline computer comes last.
  shot('fleet-computer-offline-phone', 'Home with one computer offline, on a phone', 'computers', { ...still, path: '/', size: [390, 1100], ready: OFFLINE, clip: '#root' }),
  shot('machines-computers', 'Machines: the computers on the tailnet, one offline', 'computers', { ...still, path: '/machines', size: [1340, 900], ready: MACHINES, clip: '[data-testid="computers"]' }),
  shot('machines-computers-hidden', 'Machines: the computers, with the hidden one shown', 'computers', {
    ...still, path: '/machines', size: [1340, 900], ready: MACHINES,
    act: `document.querySelector('[data-testid="hidden-computers"]').open = true`,
    clip: '[data-testid="computers"]',
  }),
]
