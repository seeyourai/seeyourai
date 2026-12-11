// A computer that has gone offline. Three computers: demo-host (this one, helperbot and
// notesbot), demo-mac (online) and demo-linux, seen 3h 5m ago and not answering now, and a
// fourth, demo-lab, hidden. Discovery is a stub (findComputers) that answers with demo-host and
// demo-mac; demo-linux and the hidden demo-lab are in the home's computers.json from earlier.

import type { AiSetup } from '../../../src/lib/ai-setup/types.ts'
import { mkdirSync, writeFileSync } from 'node:fs'
import { createInsightsCache } from '../../../src/lib/insights/computer-insights.ts'
import type { AgentUsage, UsageCategory } from '../../../src/lib/insights/types.ts'
import { join } from 'node:path'
import { authDir, digest, loadAuth, saveAuth } from '../../../src/lib/access/auth-store.ts'
import { createJobService, jobsDir } from '../../../src/lib/jobs/job-files.ts'
import { LOCAL_WORKER, saveLocalJobs } from '../../../src/lib/jobs/local-jobs.ts'
import { newJob } from '../../../src/lib/jobs/job-store.ts'
import { createWorkerCommandService, WORKER_BUSY } from '../../../src/lib/jobs/worker-commands.ts'
import { consumeInvite, createInvite } from '../../../src/lib/jobs/worker-tokens.ts'
import { newWorkerKeys } from '../../../src/lib/jobs/worker-trust.ts'
import { hostStandIns, MIN, psStandIn, standIns, startExample, TAILNET_IP, type StageCtx } from '../lib/serve-kit.ts'

/** Example addresses in the tailnet range; nothing is ever sent to them. */
const IP = { host: TAILNET_IP, mac: '100.64.0.2', linux: '100.64.0.3', lab: '100.64.0.4' }
// What each bot's pane shows: Claude Code waiting at its prompt, so both read as healthy.
const SCREEN = ['────────────────────────────────────────────', '❯ ', '────────────────────────────────────────────']
const LINUX_SEEN = (3 * 60 + 5) * MIN

function exampleMachine(root: string, host: string, now: number): void {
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
  writeFileSync(join(home, 'computers.json'), JSON.stringify({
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

function exampleAiSetup(computer: string, now: number): AiSetup {
  const models = (...ids: string[]) => ids.map(id => ({ id, label: id }))
  const usage = (windowLabel: string, pct: number) => ({
    group: '', window: windowLabel, windowLabel, pct, remainingPct: 100 - pct, resetsAt: null,
  })
  const account = 'someone@example.com'
  return {
    computer, readAt: new Date(now).toISOString(),
    tools: [
      { id: 'claude-code', installed: { version: '2.1.10' }, signedIn: { account, plan: 'Max' },
        usage: [usage('5-hour', 34), usage('7-day', 71)], models: models('opus', 'sonnet', 'haiku'),
        problem: "Channels are turned off by this computer's organization." },
      { id: 'codex', installed: { version: '0.90.0' }, signedIn: { account: null, plan: null },
        usage: [usage('5-hour', 12), usage('7-day', 40)], models: models('gpt-5-codex', 'gpt-5-codex-mini') },
      { id: 'antigravity', installed: { version: '1.2.0' }, signedIn: { account: null, plan: null },
        usage: [usage('5-hour', 8)], models: models('gemini-pro', 'gemini-flash') },
      { id: 'ollama', installed: { version: '0.17.0' }, signedIn: 'unknown', usage: null, models: models('qwen3:8b', 'gemma3:4b') },
      { id: 'grok', installed: null, signedIn: 'unknown', usage: null, models: [] },
    ],
  }
}

export async function serve(ctx: StageCtx): Promise<void> {
  exampleMachine(ctx.root, ctx.host, ctx.now)
  const host = ctx.host
  // Discovery, stubbed: this computer and demo-mac answer; demo-linux does not.
  const findComputers = async () => [
    { name: host, hostname: host, ip: IP.host, os: 'macOS', port: 4300, online: true, reachable: true, self: true, version: 'example', rttMs: 1,
      bots: [{ name: 'helperbot', status: 'RUNNING' }, { name: 'notesbot', status: 'RUNNING' }] },
    { name: 'demo-mac', hostname: 'demo-mac', ip: IP.mac, os: 'macOS', port: 4300, online: true, reachable: true, version: '2026.12.1', rttMs: 9,
      bots: [{ name: 'researchbot', status: 'RUNNING' }] },
  ]
  // The harness this page reports on: a folder of the example machine, not this checkout.
  const harnessDir = join(ctx.root, 'seeyourai')
  mkdirSync(harnessDir, { recursive: true })
  const home = join(ctx.root, '.seeyourai')
  const worker = ctx.arg === 'workers' || ctx.arg === 'worker-busy' ? await exampleWorker(home, ctx.now, ctx.arg === 'worker-busy')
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
      ...(ctx.arg === 'insights' ? { insights: await warmed(exampleInsights(host, ctx.now)) } : {}),
      ...worker,
    },
  })
}

async function warmed<T extends { get(): Promise<unknown> }>(c: T): Promise<T> {
  await c.get()
  await new Promise(r => setTimeout(r, 20))
  return c
}

/** Invented sizes (GB) for the "Space used by See Your AI" list: messages, media, logs, transcripts, brain. */
function exampleInsights(host: string, now: number) {
  const GB = 1024 ** 3
  const agent = (name: string, gb: [number, number, number, number, number], ageH: number): AgentUsage => {
    const keys: UsageCategory[] = ['messages', 'media', 'logs', 'transcripts', 'brain']
    const categories = Object.fromEntries(keys.map((k, i) => [k, { bytes: Math.round(gb[i]! * GB), files: 10, newestMs: now - ageH * 3_600_000, partial: false }])) as AgentUsage['categories']
    return { name, bytes: Math.round(gb.reduce((a, b) => a + b, 0) * GB), newestMs: now - ageH * 3_600_000, partial: false, categories }
  }
  const agents = [agent('helperbot', [3.4, 1.2, 0.1, 2.1, 0.2], 1), agent('notesbot', [0.4, 0.1, 0.02, 0.6, 0.05], 5)]
  return createInsightsCache({
    now: () => now, name: host,
    disk: async () => ({ path: '/', totalBytes: 494 * GB, freeBytes: 41 * GB }),
    specs: async () => ({ model: 'ExampleBook1,1', chip: 'Example Chip', cores: 10, memoryBytes: 32 * GB, os: 'macOS', osVersion: '15.0', arch: 'arm64', uptimeSec: 3 * 86400 + 4 * 3600 }),
    measure: async () => ({ totalBytes: Math.round(8.4 * GB), sharedBytes: Math.round(0.3 * GB), partial: false, agents }),
  })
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

/** Jobs on this computer itself: turned on (two at once), one run finished and one running. */
async function exampleLocalJobs(home: string, now: number) {
  const dir = authDir(home)
  const username = await digest('example-media-owner')
  await saveAuth(dir, { ...await loadAuth(dir), enforce: true, pinHash: await digest('example-pin'), sessions: {
    [username]: { label: 'Example owner', createdAt: now, expiresAt: now + 3650 * 24 * 60 * MIN },
  } })
  await saveLocalJobs(home, { enabled: true, max: 2 })
  mkdirSync(jobsDir(home), { recursive: true })
  const put = (j: { id: string } & Record<string, unknown>) => writeFileSync(join(jobsDir(home), `${j.id}.json`), JSON.stringify(j))
  const done = newJob({ id: 'j-0000000002', worker: LOCAL_WORKER, prompt: 'Tidy the example notes.', harness: 'claude', askedBy: 'helperbot' }, now - 50 * MIN)
  put({ ...done, status: 'done', claimedAt: now - 49 * MIN, startedAt: now - 49 * MIN, endedAt: now - 44 * MIN, outcome: 'done', billing: 'plan', package: { sha256: '3fa9c1d2e4b5'.padEnd(64, '0'), files: 7, bytes: 12_400 } })
  const running = newJob({ id: 'j-0000000003', worker: LOCAL_WORKER, prompt: 'Summarize the example garden notes.', harness: 'claude', askedBy: 'helperbot' }, now - 3 * MIN)
  put({ ...running, status: 'running', claimedAt: now - 2 * MIN, startedAt: now - 2 * MIN, beatAt: now })
  return { jobs: createJobService({ home, authDirPath: dir, botDir: async () => null, now: () => now, localEnabled: async () => true }) }
}

async function exampleWorker(home: string, now: number, busy: boolean) {
  const dir = authDir(home)
  const username = await digest('example-media-owner')
  // Sign-in is required (Add worker asks for it), and the example owner is signed in.
  await saveAuth(dir, { ...await loadAuth(dir), enforce: true, pinHash: await digest('example-pin'), sessions: {
    [username]: { label: 'Example owner', createdAt: now, expiresAt: now + 3650 * 24 * 60 * MIN },
  } })
  const invite = await createInvite(dir, 'demo-linux', now)
  if (!invite.ok) throw new Error(invite.error)
  const joined = await consumeInvite(dir, invite.token, { nodeId: 'example-node', publicKey: newWorkerKeys().publicKey }, now)
  if (!joined.ok) throw new Error(joined.error)
  // A join link made twenty minutes ago and not used yet: listed under the workers, with Revoke.
  const pending = await createInvite(dir, 'demo-spare', now - 20 * MIN)
  if (!pending.ok) throw new Error(pending.error)
  const commands = createWorkerCommandService({ home, authDirPath: dir, now: () => now })
  const GiB = 1024 ** 3
  await commands.reportInfo('demo-linux', {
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
  writeFileSync(join(jobsDir(home), `${job.id}.json`), JSON.stringify({ ...job, status: 'running', claimedAt: now, startedAt: now, beatAt: now }))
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
