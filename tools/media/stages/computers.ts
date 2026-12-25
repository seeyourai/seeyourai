// A computer that has gone offline. Three computers: demo-host (this one, helperbot and
// notesbot), demo-mac (online) and demo-linux, seen 3h 5m ago and not answering now, and a
// fourth, demo-lab, hidden. Discovery is a stub (findComputers) that answers with demo-host and
// demo-mac; demo-linux and the hidden demo-lab are in the home's computers.json from earlier.

import { exampleAiSetup } from '../lib/ai-setup-example.ts'
import { mkdirSync, writeFileSync } from 'node:fs'
import { exampleAgentUsage, exampleInsights, warmed } from '../lib/example-machine.ts'
import { join } from 'node:path'
import { authDir, loadAuth, saveAuth } from '../../../src/access/auth-store.ts'
import { digest } from '../../../src/lib/core/secrets.ts'
import { createJobService, jobsDir } from '../../../src/workers/job-files.ts'
import { LOCAL_WORKER, saveLocalJobs } from '../../../src/workers/local-jobs.ts'
import { saveTrustedComputers } from '../../../src/workers/trusted-computers.ts'
import { newJob } from '../../../src/workers/job-store.ts'
import { busyHistoryDir, busyHistoryPath, createBusyHistory } from '../../../src/workers/busy-history.ts'
import { BUSY_SLOT_MS, type BusyPoint } from '../../../src/workers/busy-view.ts'
import { addCloudRoutine, changeCloudAccount } from '../../../src/workers/cloud/index.ts'
import { addToClear } from '../../../src/workers/cloud/to-clear.ts'
import { createWorkerCommandService, WORKER_BUSY } from '../../../src/workers/worker-commands.ts'
import { consumeInvite, createInvite, loadWorkers, setWorkerTakesJobs } from '../../../src/workers/worker-tokens.ts'
import { newWorkerKeys } from '../../../src/workers/worker-trust.ts'
import { hostStandIns, MIN, psStandIn, standIns, startExample, TAILNET_IP, type StageCtx } from '../lib/serve-kit.ts'

/** Example addresses in the tailnet range; nothing is ever sent to them. */
const IP = { host: TAILNET_IP, mac: '100.64.0.2', linux: '100.64.0.3', lab: '100.64.0.4' }
// What each bot's pane shows: Claude Code waiting at its prompt, so both read as healthy.
const SCREEN = ['────────────────────────────────────────────', '❯ ', '────────────────────────────────────────────']
/** What the overview's computers say they run (a release number, as a real one reads). */
const OVERVIEW_VERSION = '2026.12.99'
/** The variants with this computer and its workers only: no other computer on the network. */
const OVERVIEWS = new Set(['overview', 'busy', 'claude-cloud', 'switched-off'])
const LINUX_SEEN = (3 * 60 + 5) * MIN

function exampleMachine(root: string, host: string, now: number, overview = false): void {
  const home = join(root, '.seeyourai')
  const botsDir = join(home, 'bots')
  mkdirSync(botsDir, { recursive: true })
  const { sh } = standIns(root)
  const bot = (name: string) => {
    const dir = join(root, 'bots', name)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'AGENTS.md'), `# ${name}\n`)
    writeFileSync(join(dir, '.mcp.json'), JSON.stringify({ mcpServers: { web: { command: 'seeyourai', args: ['internal', 'channel', 'web'] } } }))
    writeFileSync(join(botsDir, `${name}.env`), [`BOT_DIR=${dir}`, "BOT_CMD='claude --dangerously-load-development-channels server:mail server:web'"].join('\n') + '\n')
  }
  bot('helperbot')
  bot('notesbot')

  // Seen before: demo-mac a minute ago (it still answers), demo-linux 3h 5m ago (it does not),
  // and demo-lab, hidden two days ago.
  const seen = (ago: number) => new Date(now - ago).toISOString()
  // The overview stage has only this computer and its two workers: nothing remembered from earlier.
  if (!overview) writeFileSync(join(home, 'computers.json'), JSON.stringify({
    computers: [
      { name: 'demo-linux', hostname: 'demo-linux', ip: IP.linux, port: 4300, os: 'linux', version: '2026.12.1', lastSeen: seen(LINUX_SEEN),
        bots: [{ name: 'buildbot', status: 'RUNNING' }, { name: 'testbot', status: 'stopped' }] },
      { name: 'demo-mac', hostname: 'demo-mac', ip: IP.mac, port: 4300, os: 'macOS', version: '2026.12.1', lastSeen: seen(MIN),
        bots: [{ name: 'researchbot', status: 'RUNNING' }] },
      { name: 'demo-lab', hostname: 'demo-lab', ip: IP.lab, port: 4300, os: 'linux', version: '2026.12.1', lastSeen: seen(2 * 24 * 60 * MIN),
        bots: [{ name: 'labbot', status: 'RUNNING' }], hidden: true },
    ],
  }, null, 2))

  const epoch = (ago: number) => Math.floor((now - ago) / 1000)
  // tmux: the pane of each bot, and when its session started. Anything else: no server.
  sh('tmux', `args="$*"
case "$args" in
  *=helperbot:*pane_pid*) echo 1000 ;;
  *=notesbot:*pane_pid*) echo 2000 ;;
  *=helperbot:*session_created*) echo ${epoch(5 * 60 * MIN)} ;;
  *=notesbot:*session_created*) echo ${epoch(42 * MIN)} ;;
  *capture-pane*) printf '%s\\n' ${SCREEN.map(l => `'${l}'`).join(' ')} ;;
  *) exit 1 ;;
esac`)
  // ps: under each pane, claude and its channels.
  psStandIn(sh, [
    [1000, 1, '-zsh'], [1001, 1000, 'claude'], [1003, 1001, 'seeyourai internal channel mail'], [1004, 1001, 'seeyourai internal channel web'],
    [2000, 1, '-zsh'], [2001, 2000, 'claude'], [2003, 2001, 'seeyourai internal channel mail'], [2004, 2001, 'seeyourai internal channel web'],
  ], now - 7 * 60 * MIN)
  hostStandIns(sh, host)
}

export async function serve(ctx: StageCtx): Promise<void> {
  exampleMachine(ctx.root, ctx.host, ctx.now, OVERVIEWS.has(ctx.arg ?? ''))
  const host = ctx.host
  // Discovery, stubbed: this computer and demo-mac answer; demo-linux does not.
  // The same machine: demo-mac is also a worker the owner named laptop-worker. 'one-machine' knows the machine by its node id
  // (one card); 'two-cards' is what a computer that gives no id shows (the worker is listed apart).
  const sameMachine = ctx.arg === 'one-machine' || ctx.arg === 'two-cards'
  const MAC_NODE = 'n-demo-mac'
  const findComputers = async () => [
    { name: host, hostname: host, ip: IP.host, os: 'macOS', port: 4300, online: true, reachable: true, self: true, version: OVERVIEWS.has(ctx.arg ?? '') ? OVERVIEW_VERSION : '2026.12.1', rttMs: 1,
      bots: [{ name: 'helperbot', status: 'RUNNING' }, { name: 'notesbot', status: 'RUNNING' }] },
    ...(OVERVIEWS.has(ctx.arg ?? '') ? [] : [{ name: 'demo-mac', hostname: 'demo-mac', ip: IP.mac, os: 'macOS', port: 4300, online: true, reachable: true, version: '2026.12.1', rttMs: 9,
      ...(ctx.arg === 'one-machine' ? { nodeId: MAC_NODE } : {}),
      bots: [{ name: 'researchbot', status: 'RUNNING' }] }]),
  ]
  // The harness this page reports on: a folder of the example machine, not this checkout.
  const harnessDir = join(ctx.root, 'seeyourai')
  mkdirSync(harnessDir, { recursive: true })
  const home = join(ctx.root, '.seeyourai')
  const worker = ctx.arg === 'overview' ? await exampleOverview(home, ctx.now)
    : ctx.arg === 'busy' ? await exampleBusy(home, ctx.now)
    : ctx.arg === 'claude-cloud' ? await exampleCloud(home, ctx.now)
    : ctx.arg === 'switched-off' ? await exampleSwitchedOff(home, ctx.now)
    : ctx.arg === 'workers' || ctx.arg === 'worker-busy' ? await exampleWorker(home, ctx.now, ctx.arg === 'worker-busy')
    : sameMachine ? await exampleWorker(home, ctx.now, false, { name: 'laptop-worker', nodeId: MAC_NODE })
    : ctx.arg === 'worker-signin-off' || ctx.arg === 'worker-no-pin' ? await exampleSignInOff(home, ctx.now, ctx.arg === 'worker-signin-off')
    : ctx.arg === 'local-jobs' ? await exampleLocalJobs(home, ctx.now) : {}
  await startExample({
    ctx,
    harnessDir,
    hasSession: () => true,
    capture: () => SCREEN.join('\n'),
    extra: {
      findComputers,
      ...(ctx.arg === 'ai-setup' ? { readAiSetup: async () => exampleAiSetup(host, ctx.now) } : {}),
      // The AI setup pictures sit under this computer's specs: those must be the example's too, never this machine's.
      ...(ctx.arg === 'insights' || ctx.arg === 'ai-setup' ? { insights: await warmed(exampleUsage(host, ctx.now)) } : {}),
      ...worker,
    },
  })
}

/** Invented sizes for the "Space used by See Your AI" list (the disk and specs are the shared example's, lib/example-machine.ts). */
function exampleUsage(host: string, now: number) {
  const agents = [exampleAgentUsage('helperbot', [3.4, 1.2, 0.1, 2.1, 0.2], 1, now), exampleAgentUsage('notesbot', [0.4, 0.1, 0.02, 0.6, 0.05], 5, now)]
  return exampleInsights(host, now, agents)
}

/** Sign-in is not required here (Add worker asks for it first): with a PIN set and an owner session to use, or with nothing to sign in with yet. */
async function exampleSignInOff(home: string, now: number, hasPin: boolean) {
  const dir = authDir(home)
  const username = await digest('example-media-owner')
  await saveAuth(dir, { ...await loadAuth(dir), enforce: false, pinHash: hasPin ? await digest('example-pin') : null, sessions: hasPin ? {
    [username]: { label: 'Example owner', createdAt: now, expiresAt: now + 3650 * 24 * 60 * MIN },
  } : {} })
  return {}
}

/** Jobs on this computer itself: turned on (Auto at 80/80), trusted, one run finished and one running. */
async function exampleLocalJobs(home: string, now: number) {
  const dir = authDir(home)
  const username = await digest('example-media-owner')
  await saveAuth(dir, { ...await loadAuth(dir), enforce: true, pinHash: await digest('example-pin'), sessions: {
    [username]: { label: 'Example owner', createdAt: now, expiresAt: now + 3650 * 24 * 60 * MIN },
  } })
  await saveLocalJobs(home, { enabled: true })
  await saveTrustedComputers(home, [LOCAL_WORKER])
  mkdirSync(jobsDir(home), { recursive: true })
  const put = (j: { id: string } & Record<string, unknown>) => writeFileSync(join(jobsDir(home), `${j.id}.json`), JSON.stringify(j))
  const done = newJob({ id: 'j-0000000002', worker: LOCAL_WORKER, prompt: 'Tidy the example notes.', harness: 'claude', askedBy: 'helperbot' }, now - 50 * MIN)
  put({ ...done, status: 'done', claimedAt: now - 49 * MIN, startedAt: now - 49 * MIN, endedAt: now - 44 * MIN, outcome: 'done', billing: 'plan', package: { sha256: '3fa9c1d2e4b5'.padEnd(64, '0'), files: 7, bytes: 12_400 } })
  const running = newJob({ id: 'j-0000000003', worker: LOCAL_WORKER, prompt: 'Summarize the example garden notes.', harness: 'claude', askedBy: 'helperbot' }, now - 3 * MIN)
  put({ ...running, status: 'running', claimedAt: now - 2 * MIN, startedAt: now - 2 * MIN, beatAt: now })
  return { jobs: createJobService({ home, authDirPath: dir, botDir: async () => null, now: () => now, localEnabled: async () => true }) }
}

async function exampleWorker(home: string, now: number, busy: boolean, as: { name: string; nodeId: string } = { name: 'demo-linux', nodeId: 'example-node' }) {
  const dir = authDir(home)
  const username = await digest('example-media-owner')
  // Sign-in is required (Add worker asks for it), and the example owner is signed in.
  await saveAuth(dir, { ...await loadAuth(dir), enforce: true, pinHash: await digest('example-pin'), sessions: {
    [username]: { label: 'Example owner', createdAt: now, expiresAt: now + 3650 * 24 * 60 * MIN },
  } })
  const invite = await createInvite(dir, as.name, now)
  if (!invite.ok) throw new Error(invite.error)
  const joined = await consumeInvite(dir, invite.token, { nodeId: as.nodeId, publicKey: newWorkerKeys().publicKey }, now)
  if (!joined.ok) throw new Error(joined.error)
  // A join link made twenty minutes ago and not used yet: listed under the workers, with Revoke.
  const pending = await createInvite(dir, 'demo-spare', now - 20 * MIN)
  if (!pending.ok) throw new Error(pending.error)
  const commands = createWorkerCommandService({ home, authDirPath: dir, now: () => now })
  const GiB = 1024 ** 3
  await commands.reportInfo(as.name, {
    version: '2026.12.1',
    os: { platform: 'Ubuntu', release: '24.04', arch: 'x64' },
    cpuCores: 8,
    memory: { freeBytes: 14 * GiB, totalBytes: 24 * GiB },
    disk: { freeBytes: 128 * GiB, totalBytes: 256 * GiB },
    uptimeSec: 2 * 86400 + 3 * 3600,
    collectedAt: now,
    harnesses: { claude: true, antigravity: false, grok: false, codex: true, ollama: true },
    agents: [{ name: 'gardenbot', status: 'RUNNING' }, { name: 'helperbot', status: 'stopped' }],
  }, joined.worker.tokenHash)
  if (!busy) return { workerCommands: commands }

  const jobs = createJobService({ home, authDirPath: dir, botDir: async () => null, now: () => now })
  const job = newJob({ id: 'j-0000000001', worker: 'demo-linux', prompt: 'Summarize the example garden notes.' }, now)
  mkdirSync(jobsDir(home), { recursive: true })
  writeFileSync(join(jobsDir(home), `${job.id}.json`), JSON.stringify({ ...job, card: { bot: 'gardenbot', id: 'GB-12' }, agent: 'gardenbot', status: 'running', claimedAt: now - 4 * MIN, startedAt: now - 4 * MIN, beatAt: now }))
  const enrollment = joined.worker.tokenHash
  const workerCommands = {
    ...commands,
    enqueue: async (spec: Parameters<typeof commands.enqueue>[0]) => {
      const queued = await commands.enqueue(spec)
      if (queued.ok && (spec.kind === 'update' || spec.kind === 'restart')) {
        const offer = await commands.claimNext(spec.worker, enrollment)
        if (!offer?.deliveryNonce) throw new Error('no example maintenance offer')
        await commands.authorize(spec.worker, enrollment, { id: offer.id, kind: spec.kind }, offer.deliveryNonce)
        await commands.finish(offer.id, spec.worker, enrollment, { nonce: offer.deliveryNonce, ok: false, error: WORKER_BUSY })
      }
      return queued
    },
  }
  return { jobs, workerCommands }
}

/**
 * The Computers overview: this computer and two workers, each with jobs over the last week (so each card has a
 * trend line). demo-linux is busy with a job now; demo-laptop is online and idle.
 */
async function exampleOverview(home: string, now: number, busy = false) {
  const dir = authDir(home)
  const username = await digest('example-media-owner')
  await saveAuth(dir, { ...await loadAuth(dir), enforce: true, pinHash: await digest('example-pin'), sessions: {
    [username]: { label: 'Example owner', createdAt: now, expiresAt: now + 3650 * 24 * 60 * MIN },
  } })
  await saveLocalJobs(home, { enabled: true })
  await saveTrustedComputers(home, [LOCAL_WORKER])
  const commands = createWorkerCommandService({ home, authDirPath: dir, now: () => now })
  const GiB = 1024 ** 3
  const join_ = async (name: string, nodeId: string, platform: string, cores: number, freeGiB: number, totalGiB: number, agents: { name: string; status: string }[]) => {
    const invite = await createInvite(dir, name, now)
    if (!invite.ok) throw new Error(invite.error)
    const joined = await consumeInvite(dir, invite.token, { nodeId, publicKey: newWorkerKeys().publicKey }, now)
    if (!joined.ok) throw new Error(joined.error)
    await commands.reportInfo(name, {
      version: OVERVIEW_VERSION,
      os: { platform, release: '24.04', arch: 'x64' },
      cpuCores: cores,
      memory: { freeBytes: freeGiB * GiB, totalBytes: totalGiB * GiB },
      disk: { freeBytes: 128 * GiB, totalBytes: 256 * GiB },
      uptimeSec: 2 * 86400 + 3 * 3600,
      collectedAt: now,
      harnesses: { claude: true, antigravity: false, grok: false, codex: true, ollama: false },
      agents,
    }, joined.worker.tokenHash)
  }
  await join_('demo-linux', 'n-demo-linux', 'Ubuntu', 8, busy ? 21 : 14, busy ? 64 : 24, [{ name: 'gardenbot', status: 'RUNNING' }])
  await join_('demo-laptop', 'n-demo-laptop', 'Ubuntu', 4, 6, 16, [{ name: 'notesbot', status: 'stopped' }])
  if (busy) await join_('demo-new', 'n-demo-new', 'Ubuntu', 4, 10, 16, [])
  mkdirSync(jobsDir(home), { recursive: true })
  const put = (j: { id: string } & Record<string, unknown>) => writeFileSync(join(jobsDir(home), `${j.id}.json`), JSON.stringify(j))
  const DAY = 24 * 60 * MIN
  // Finished jobs over the last week, then one running now on demo-linux.
  const past: [string, number, number][] = [
    [LOCAL_WORKER, 6 * DAY, 9], [LOCAL_WORKER, 4 * DAY, 14], [LOCAL_WORKER, 2 * DAY, 6], [LOCAL_WORKER, 1 * DAY, 11],
    ['demo-linux', 6 * DAY + 3 * 60 * MIN, 42], ['demo-linux', 5 * DAY, 35], ['demo-linux', 3 * DAY, 58], ['demo-linux', 2 * DAY, 27], ['demo-linux', 1 * DAY + 5 * 60 * MIN, 49], ['demo-linux', 4 * 60 * MIN, 31],
    ['demo-laptop', 3 * DAY, 18], ['demo-laptop', 1 * DAY, 12],
  ]
  past.forEach(([worker, ago, minutes], n) => {
    const id = `j-${String(100 + n).padStart(10, '0')}`
    const started = now - ago
    const job = newJob({ id, worker, prompt: 'Tidy the example notes.', harness: 'claude', askedBy: 'helperbot' }, started - MIN)
    put({ ...job, status: 'done', claimedAt: started, startedAt: started, endedAt: started + minutes * MIN, outcome: 'done', billing: 'plan' })
  })
  const running = newJob({ id: 'j-0000000001', worker: 'demo-linux', prompt: 'Summarize the example garden notes.', harness: 'claude', askedBy: 'helperbot' }, now - 5 * MIN)
  put({ ...running, status: 'running', claimedAt: now - 4 * MIN, startedAt: now - 4 * MIN, beatAt: now })
  return { workerCommands: commands, jobs: createJobService({ home, authDirPath: dir, botDir: async () => null, now: () => now, localEnabled: async () => true }) }
}

/**
 * The overview, with invented figures of how busy each computer has been: demo-linux had its CPU full while six jobs ran,
 * demo-laptop was off for a night, demo-new joined 25 minutes ago, and this computer had an ordinary week.
 */
async function exampleBusy(home: string, now: number) {
  const has = await exampleOverview(home, now, true)
  const dir = authDir(home)
  const GiB = 1024 ** 3
  // Five more jobs on demo-linux: with the overview's one, six.
  for (let n = 2; n <= 6; n++) {
    const job = newJob({ id: `j-000000001${n}`, worker: 'demo-linux', prompt: `Check example page ${n}.`, harness: 'claude', askedBy: 'helperbot' }, now - 30 * MIN)
    writeFileSync(join(jobsDir(home), `${job.id}.json`), JSON.stringify({ ...job, status: 'running', claimedAt: now - 29 * MIN, startedAt: now - 29 * MIN, beatAt: now }))
  }
  mkdirSync(busyHistoryDir(home), { recursive: true })
  const HOUR = 60 * MIN
  const clamp = (v: number) => Math.round(Math.max(1, Math.min(100, v)))
  // The same wobble on every run.
  const wave = (i: number, size: number) => size * (Math.sin(i * 0.9) * 0.6 + Math.sin(i * 0.37 + 1) * 0.4)
  const history = (name: string, ago: number, at: (hoursAgo: number, i: number) => Omit<BusyPoint, 't' | 'h'> & { h?: number } | null) => {
    const lines: string[] = []
    const from = Math.floor((now - ago) / BUSY_SLOT_MS) * BUSY_SLOT_MS
    for (let t = from + BUSY_SLOT_MS, i = 0; t < Math.floor(now / BUSY_SLOT_MS) * BUSY_SLOT_MS; t += BUSY_SLOT_MS, i++) {
      const p = at((now - t) / HOUR, i)
      if (p) lines.push(JSON.stringify({ t: t / 1000, c: clamp(p.c!), h: clamp(p.h ?? p.c! + 9), m: clamp(p.m!), j: p.j }))
    }
    writeFileSync(busyHistoryPath(home, name), lines.map(l => `${l}\n`).join(''))
  }
  const WEEK = 7 * 24 * HOUR
  history('demo-linux', WEEK, (h, i) => {
    const today = h < 3.1 || (h > 13 && h < 16.9)
    const before = h > 24 && Math.floor(h / 24) % 2 === 1 && h % 24 > 5 && h % 24 < 9
    if (today || before) return { c: 98 + wave(i, 1.5), m: 66 + wave(i, 3), j: 6 }
    const some = h % 24 > 9 && h % 24 < 12
    return some ? { c: 58 + wave(i, 14), m: 48 + wave(i, 3), j: 2 + (i % 24 < 12 ? 1 : 0) } : { c: 9 + wave(i, 5), m: 31 + wave(i, 1.5), j: 0 }
  })
  history('demo-laptop', WEEK, (h, i) => h % 24 > 5.5 && h % 24 < 14.2 ? null : { c: 34 + wave(i, 16), m: 61 + wave(i, 4), j: i % 40 < 14 ? 1 : 0 })
  history('demo-new', 25 * MIN, (_h, i) => ({ c: 22 + wave(i, 8), m: 38, j: 1 }))
  history(LOCAL_WORKER, WEEK, (h, i) => ({ c: 30 + wave(i, 12) + (h % 24 > 16 ? 25 : 0), m: 72 + wave(i, 3), j: h % 24 > 16 && i % 50 < 30 ? 1 + (i % 50 < 12 ? 1 : 0) : 0 }))
  const busyHistory = createBusyHistory({ home, authDirPath: dir, now: () => now })
  const tokens = Object.fromEntries((await loadWorkers(dir)).workers.map(w => [w.name, w.tokenHash]))
  const says = (name: string, cores: number, total: number, used: number, cpuBusy: number, jobs: number) =>
    busyHistory.note(name, { machine: { totalMemBytes: total * GiB, availableMemBytes: (total - used) * GiB, cores, load1: 1, cpuBusy }, jobs }, tokens[name])
  await says('demo-linux', 8, 64, 43, 0.99, 6)
  await says('demo-laptop', 4, 16, 10, 0.31, 0)
  await says('demo-new', 4, 16, 6, 0.24, 0)
  await says(LOCAL_WORKER, 10, 32, 23.4, 0.37, 0)
  return { ...has, busyHistory }
}

/** The overview with cloud accounts, where the owner switched off a worker with a job running, the idle worker and one account. */
async function exampleSwitchedOff(home: string, now: number) {
  const has = await exampleCloud(home, now)
  const dir = authDir(home)
  await setWorkerTakesJobs(dir, 'demo-linux', false)
  const changed = await changeCloudAccount(dir, 'spare', { takesJobs: false })
  if (!changed.ok) throw new Error(changed.error)
  return has
}

/** The overview with two Claude cloud accounts. No runner: nothing here starts a session, and GitHub's answers are stand-ins. */
async function exampleCloud(home: string, now: number) {
  const has = await exampleOverview(home, now)
  const dir = authDir(home)
  const github = async (url: string) => Response.json(url.includes('/branches/') ? { protected: true } : { private: true, default_branch: 'main' })
  const add = async (account: string, label: string, repo: string, model: string) => {
    const r = await addCloudRoutine(dir, { account, label, repo: `https://github.com/example/${repo}`, address: 'https://api.anthropic.com/v1/claude_code/routines/trig_EXAMPLE/fire', token: 'example-routine-token', model }, { fetch: github, githubToken: null, now })
    if (!r.ok) throw new Error(r.error)
  }
  await add('main', 'you@example.com', 'shop', 'opus')
  await add('main', 'you@example.com', 'garden', 'sonnet')
  await add('spare', 'club@example.com', 'club-site', 'sonnet')
  // What the runner keeps of each plan's last reading (workers/cloud/credit.ts): one with room, one used up.
  const reading = (email: string, five: number, week: number) => ({ email, at: now - 2 * MIN, triedAt: now - 2 * MIN, windows: ([['5-hour', five, 2], ['7-day', week, 72]] as const).map(([w, pct, hours]) => ({ group: '', window: w, windowLabel: w, pct, remainingPct: 100 - pct, resetsAt: new Date(now + hours * 60 * MIN).toISOString() })) })
  mkdirSync(join(home, 'cloud'), { recursive: true })
  writeFileSync(join(home, 'cloud', 'credit.json'), JSON.stringify({ main: reading('you@example.com', 42, 61), spare: reading('club@example.com', 100, 80) }))
  const jobs: [string, string, number][] = [['Fix the total in the cart', 'shop', 12], ['Add a planting calendar', 'garden', 4]]
  jobs.forEach(([prompt, repo, minutes], n) => {
    const id = `j-000000020${n}`, started = now - minutes * MIN
    const job = newJob({ id, worker: 'cloud.main', prompt, repo: `https://github.com/example/${repo}`, harness: 'claude', askedBy: 'helperbot' }, started - MIN)
    writeFileSync(join(jobsDir(home), `${id}.json`), JSON.stringify({ ...job, billing: 'plan', status: 'running', claimedAt: started, startedAt: started, beatAt: now }))
  })
  await addToClear(home, [
    { session: 'session_EXAMPLE1', account: 'main', job: 'j-0000000210', title: 'Show the delivery date at checkout', endedAt: now - 25 * MIN },
    { session: 'session_EXAMPLE2', account: 'main', job: 'j-0000000211', title: 'Sort the seed list by month', endedAt: now - 3 * 60 * MIN, mayRun: true },
    { session: 'session_EXAMPLE3', account: 'main', job: 'j-0000000212', title: 'Update the opening hours', endedAt: now - 26 * 60 * MIN, notBack: { repo: 'https://github.com/example/shop', branch: 'claude/sya-j-0000000212-1' } },
  ])
  return { ...has, cloudRunner: false }
}
