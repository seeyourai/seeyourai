// JOBS ON THIS COMPUTER (workers/local-jobs.ts, workers/local-jobs-service.ts): the primary runs its own
// jobs with no second computer. What the tests prove:
//   - it is off until the owner turns it on, and only the owner (a signed-in session) can;
//   - off, a job "on this computer" is refused; the name can never be enrolled as a worker;
//   - on, a job runs through the SAME sandbox as a worker's: its own folder, no setting source, a short
//     environment, nothing of the home; events and the result land on the job, and on its card;
//   - cancel and timeout kill the whole process group; Auto starts a job only while the machine has room;
//   - the run record names it "this computer"; turning it off ends the jobs still waiting.
// A fake `claude` prints stream-json; a temp home; no real claude, daemon or clock sleeps.

import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { needs } from './helpers/capabilities.ts'
import { chmod, mkdir, readdir, readFile, realpath, rm, symlink, writeFile, utimes, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authDir, createSession, loadAuth, saveAuth } from '../src/access/auth-store.ts'
import { changeBoard, loadBoard } from '../src/board/store.ts'
import { SESSION_COOKIE } from '../src/access/cookie.ts'
import { scopeAllows } from '../src/access/scope-policy.ts'
import { localJobs } from '../src/commands/web-routes.ts'
import { authSetPassword } from '../src/access/auth-cli.ts'
import { createJobService, type JobService } from '../src/workers/job-files.ts'
import {
  autoRoom, availableFromMeminfo, cpuBusyBetween, cpuBusyFromTop, cpuTimesFromProcStat, availableFromVmStat, clampShare, computerLabel, DEFAULT_JOB_COST, loadLocalJobs,
  LOCAL_WORKER, MAX_LOCAL_AT_ONCE, saveLocalJobs, type MachineSample,
} from '../src/workers/local-jobs.ts'
import { saveTrustedComputers } from '../src/workers/trusted-computers.ts'
import { withRunRecord } from '../src/workers/job-store.ts'
import { createInvite } from '../src/workers/worker-tokens.ts'
import { runJobCli } from '../src/workers/job-cli.ts'
import { createLocalJobRunner, defaultGroupMembers } from '../src/workers/local-jobs-service.ts'
import { jobRoutes } from '../src/workers/job-routes.ts'
import { runWorkerCli } from '../src/workers/worker-cli.ts'
import { runsOf, runWhat } from '../src/ui/run-rows.ts'
import { setBoardsRoot } from '../src/board/spaces.ts'
import type { RunDeps } from '../src/workers/worker-types'

const temps: string[] = []
const temp = async (tag: string) => {
  const d = await mkdtemp(join(tmpdir(), `syai-localjobs-${tag}-`))
  temps.push(d)
  return d
}
afterAll(async () => {
  setBoardsRoot(null)
  for (const d of temps) await rm(d, { recursive: true, force: true })
})

async function fakeClaude(dir: string): Promise<string> {
  const p = join(dir, 'fake-claude')
  await writeFile(p, `#!/bin/bash
SEEN=${JSON.stringify(dir)}
PROMPT=$(cat)
prev=; for a in "$@"; do [ "$prev" = --settings ] && cp "$a" "$SEEN/settings.json"; prev=$a; done
{ printf 'ARG:%s\\n' "$@"; echo "PWD:$(pwd)"; env | sed 's/^/ENV:/'; echo "PROMPT:$PROMPT"; } > "$SEEN/seen.tmp" && mv "$SEEN/seen.tmp" "$SEEN/seen.txt"
case "$PROMPT" in
  *HANG*) sleep 600 & echo $! > "$SEEN/child.pid" ;;
esac
echo '{"type":"system","subtype":"init","mcp_servers":[{"name":"job","status":"connected"}],"plugins":[],"tools":["Bash","mcp__job__ask"],"skills":[],"slash_commands":[],"agents":[],"sandbox_enabled":true,"permissionMode":"dontAsk","apiKeySource":"ANTHROPIC_API_KEY","claude_code_version":"2.1.341"}'
echo '{"type":"assistant","message":{"content":[{"type":"text","text":"Reading the card"}]}}'
case "$PROMPT" in *HANG*) wait ;; esac
echo '{"type":"result","subtype":"success","is_error":false,"result":"Done. Opened https://example.com/pr/42 for review."}'
`)
  await chmod(p, 0o755)
  return p
}

const alive = (pid: number) => {
  try { process.kill(pid, 0) } catch { return false }
  const st = Bun.spawnSync(['ps', '-o', 'stat=', '-p', String(pid)]).stdout.toString().trim()
  return st !== '' && !st.startsWith('Z')
}

const yieldTurn = () => new Promise<void>(r => setImmediate(r))
async function until(cond: () => Promise<boolean> | boolean, what: string) {
  // Waits on events (a child exiting, files appearing), yielding between looks; never a timed sleep.
  const deadline = Date.now() + 20_000
  while (Date.now() < deadline) { if (await cond()) return; await yieldTurn() }
  throw new Error(`gave up waiting for ${what}`)
}

const GB = 1024 ** 3
/** A machine with plenty of room: 64 GB, 8 GB in use, 16 cores, load 1. */
const ROOMY: MachineSample = { totalMemBytes: 64 * GB, availableMemBytes: 56 * GB, cores: 16, load1: 1 }

async function setup(ollama?: RunDeps['ollama']) {
  const home = await temp('home')
  const scratch = await temp('scratch')
  const botDir = join(home, 'brains', 'helperbot')
  await mkdir(join(home, 'bots'), { recursive: true })
  await mkdir(botDir, { recursive: true })
  await writeFile(join(botDir, 'CLAUDE.md'), '# helperbot\n')
  await writeFile(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${botDir}\nBOT_CMD=true\n`)
  await changeBoard(botDir, { action: 'add', title: 'Fix the login page', description: 'It fails on a phone.' }, new Date())
  const cardId = (await loadBoard(botDir, 'helperbot')).tasks[0]!.id
  let now = 1_800_000_000_000
  const jobs = createJobService({
    home, authDirPath: authDir(home), now: () => now,
    botDir: async b => (b === 'helperbot' ? botDir : null),
    localEnabled: async () => (await loadLocalJobs(home)).enabled,
  })
  const claude = await fakeClaude(scratch)
  const states: string[] = []
  let beatFn: () => void = () => {}
  let beatSet = false
  let machine = ROOMY
  const runner = createLocalJobRunner({
    home, jobs, waitS: 0, pause: yieldTurn, log: () => {}, botDirs: async () => [botDir], machine: async () => machine,
    deps: {
      claudeBin: claude, userHome: scratch,
      env: { PATH: process.env.PATH, HOME: scratch, TELEGRAM_BOT_TOKEN: 'fake-telegram', SEEYOURAI_HOME: '/nowhere', GH_TOKEN: 'fake-gh', ANTHROPIC_API_KEY: 'fake-key', BOT_NAME: 'helperbot' },
      ollama,
      now: () => now,
      beat: fn => { beatFn = fn; beatSet = true; return () => { beatFn = () => {}; beatSet = false } },
      onState: s => { states.push(`${s.job}:${s.state}`) },
    },
  })
  await saveLocalJobs(home, { enabled: true })
  return {
    home, scratch, botDir, cardId, jobs, runner, states, now: () => now, beat: () => beatFn(), beatReady: () => beatSet, advance: (ms: number) => { now += ms },
    /** No room for another job: the runner stops asking for work (so a clock jump is not taken for a lost job), and waits. */
    full: async () => { machine = { ...ROOMY, availableMemBytes: 0 }; await new Promise(r => setTimeout(r, 50)) },
  }
}

describe('the setting', () => {
  test('two settings saved at once both stay', async () => {
    const home = await mkdtemp(join(tmpdir(), 'syai-localjobs-twice-'))
    await Promise.all([saveLocalJobs(home, { autoRoute: false }), saveLocalJobs(home, { memoryPct: 50 })])
    expect(await loadLocalJobs(home)).toMatchObject({ autoRoute: false, memoryPct: 50 })
  })

  test('off by default; Auto at 80/80; saved, clamped; unreadable files mean off; an old count is ignored', async () => {
    const home = await temp('cfg')
    expect(await loadLocalJobs(home)).toEqual({ enabled: false, enabledByOwner: false, memoryPct: 80, cpuPct: 80, maxAtOnce: 16 })
    expect(await saveLocalJobs(home, { enabled: true, memoryPct: 99 })).toEqual({ enabled: true, enabledByOwner: true, memoryPct: 95, cpuPct: 80, maxAtOnce: 16 })
    expect(await saveLocalJobs(home, { cpuPct: 50 })).toEqual({ enabled: true, enabledByOwner: true, memoryPct: 95, cpuPct: 50, maxAtOnce: 16 })
    expect(clampShare(3)).toBe(10)
    expect(clampShare('x')).toBe(80)
    await writeFile(join(home, 'local-jobs.json'), '{ not json')
    expect(await loadLocalJobs(home)).toEqual({ enabled: false, enabledByOwner: false, memoryPct: 80, cpuPct: 80, maxAtOnce: 16 })
    // A file from before Auto: its count is ignored, its switch kept.
    await writeFile(join(home, 'local-jobs.json'), JSON.stringify({ enabled: true, max: 3 }))
    expect(await loadLocalJobs(home)).toEqual({ enabled: true, enabledByOwner: true, memoryPct: 80, cpuPct: 80, maxAtOnce: 16 })
  })

  test('at most N at once: saved, kept by other changes, and keeps the others', async () => {
    const home = await temp('atonce')
    await saveLocalJobs(home, { enabled: true, memoryPct: 70, cpuPct: 60 })
    expect(await saveLocalJobs(home, { maxAtOnce: 4 })).toEqual({ enabled: true, enabledByOwner: true, memoryPct: 70, cpuPct: 60, maxAtOnce: 4 })
    expect(await saveLocalJobs(home, { memoryPct: 50 })).toMatchObject({ enabled: true, memoryPct: 50, cpuPct: 60, maxAtOnce: 4 })
    expect(await saveLocalJobs(home, { enabled: false })).toMatchObject({ memoryPct: 50, maxAtOnce: 4 })
    // What the file may hold: kept inside 1-16, else not set.
    for (const [held, read] of [[0, 1], [40, 16], ['4', 16], [null, 16]] as const) {
      await writeFile(join(home, 'local-jobs.json'), JSON.stringify({ maxAtOnce: held }))
      expect((await loadLocalJobs(home)).maxAtOnce).toBe(read)
    }
  })

  test('a trusted computer: on by default; the owner\'s own choice still wins', async () => {
    const home = await temp('trusted')
    await saveTrustedComputers(home, [LOCAL_WORKER])
    expect((await loadLocalJobs(home)).enabled).toBe(true)
    // A share change keeps the default (on while trusted).
    await saveLocalJobs(home, { memoryPct: 60 })
    expect(await loadLocalJobs(home)).toMatchObject({ enabled: true, enabledByOwner: false, memoryPct: 60 })
    await saveLocalJobs(home, { enabled: false })
    expect((await loadLocalJobs(home)).enabled).toBe(false)
    // Unmarked, with no choice saved: off, as before.
    const other = await temp('untrusted')
    await saveTrustedComputers(other, ['demo-mac'])
    expect((await loadLocalJobs(other)).enabled).toBe(false)
  })

  test('the name is reserved: no worker can be invited as this computer; pages call it "this computer"', async () => {
    const home = await temp('name')
    expect(await createInvite(authDir(home), LOCAL_WORKER)).toMatchObject({ ok: false })
    expect(computerLabel(LOCAL_WORKER)).toBe('this computer')
    expect(computerLabel('demo-linux')).toBe('demo-linux')
    const [run] = runsOf([{ id: 'j-aaaaaa', worker: LOCAL_WORKER, status: 'done', createdAt: 1, askedBy: 'helperbot' }])
    expect(runWhat(run!, 'agent')).toEqual(['on this computer'])
  })

  test('a job on this computer is refused while it is off, and accepted when it is on', async () => {
    const home = await temp('gate')
    let on = false
    const jobs = createJobService({ home, authDirPath: authDir(home), botDir: async () => null, localEnabled: async () => on })
    expect(await jobs.create({ worker: LOCAL_WORKER, prompt: 'hi' })).toMatchObject({ ok: false, status: 404 })
    on = true
    const made = await jobs.create({ worker: LOCAL_WORKER, prompt: 'hi' })
    expect(made.ok).toBe(true)
    // Switched off with the job still waiting: it ends instead of waiting for ever.
    on = false
    expect(await jobs.get(made.ok ? made.job.id : '')).toMatchObject({ status: 'failed' })
  })
})

describe('the owner switch (/api/local-jobs)', () => {
  const owner = { access: 'full', via: 'session', signIn: true } as const
  async function call(runner: ReturnType<typeof createLocalJobRunner>, jobs: JobService, home: string, ctx: object, method: string, body?: object) {
    const req = new Request('http://x/api/local-jobs', { method, ...(body ? { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } } : {}) })
    const logs: string[] = []
    const res = (await jobRoutes(req, new URL(req.url), ctx, { seeyouraiHome: home, jobs, identify: async () => null, localJobs: runner, log: l => { logs.push(l) } }))!
    return { res, logs }
  }

  test('anyone with full access reads it; only the owner session changes it; bad bodies are refused', async () => {
    const t = await setup()
    await saveLocalJobs(t.home, { enabled: false })
    const read = await call(t.runner, t.jobs, t.home, { access: 'full', via: 'loopback' }, 'GET')
    expect(await read.res.json()).toMatchObject({ enabled: false, memoryPct: 80, cpuPct: 80, worker: LOCAL_WORKER, trusted: false, isOwner: false })
    // A bot on this machine (loopback), the bare network, another computer, a limited device: none may turn it on.
    for (const ctx of [{ access: 'full', via: 'loopback' }, { access: 'full', via: 'perimeter' }, { access: 'limited', via: 'session' }, { access: 'full', via: 'host' }]) {
      expect((await call(t.runner, t.jobs, t.home, ctx, 'POST', { enabled: true })).res.status).toBeGreaterThanOrEqual(403)
    }
    expect((await loadLocalJobs(t.home)).enabled).toBe(false)
    for (const bad of [{ enabled: 'yes' }, { max: 2 }, { memoryPct: 9 }, { memoryPct: 96 }, { cpuPct: 50.5 }, { cpuPct: '80' }, { maxAtOnce: 0 }, { maxAtOnce: 17 }, { maxAtOnce: 2.5 }, { maxAtOnce: '4' }, { maxAtOnce: null }]) {
      expect((await call(t.runner, t.jobs, t.home, owner, 'POST', bad)).res.status).toBe(400)
    }
    const on = await call(t.runner, t.jobs, t.home, owner, 'POST', { enabled: true, memoryPct: 70 })
    expect(await on.res.json()).toMatchObject({ enabled: true, memoryPct: 70, cpuPct: 80, isOwner: true, room: expect.any(Number) })
    expect(on.logs.join('')).toContain('LOCAL JOBS ON (Auto: up to 70% memory, 80% CPU)')
    expect(await loadLocalJobs(t.home)).toEqual({ enabled: true, enabledByOwner: true, memoryPct: 70, cpuPct: 80, maxAtOnce: 16 })
    // The count is the owner's too.
    expect((await call(t.runner, t.jobs, t.home, { access: 'full', via: 'loopback' }, 'POST', { maxAtOnce: 4 })).res.status).toBeGreaterThanOrEqual(403)
    expect((await loadLocalJobs(t.home)).maxAtOnce).toBe(16)
    const limited = await call(t.runner, t.jobs, t.home, owner, 'POST', { maxAtOnce: 4 })
    expect(await limited.res.json()).toMatchObject({ enabled: true, memoryPct: 70, cpuPct: 80, maxAtOnce: 4 })
    expect(limited.logs.join('')).toContain('Auto: at most 4 at once, up to 70% memory, 80% CPU')
    await t.runner.stop()
  })

  test('the owner can hand a job to it by its name, or the word local', async () => {
    const t = await setup()
    for (const on of [LOCAL_WORKER, 'local']) {
      const req = new Request('http://x/api/jobs', { method: 'POST', body: JSON.stringify({ on, prompt: 'hi' }), headers: { 'content-type': 'application/json' } })
      const res = (await jobRoutes(req, new URL(req.url), owner, { seeyouraiHome: t.home, jobs: t.jobs, identify: async () => null }))!
      expect([res.status, ((await res.json()) as { job: { worker: string } }).job.worker]).toEqual([201, LOCAL_WORKER])
    }
  })

  test('a job on this computer needs the owner session: a bot, the network alone, a No Terminal device are refused', async () => {
    const t = await setup()
    const post = async (ctx: object, body: object = { on: LOCAL_WORKER, prompt: 'hi' }) => {
      const req = new Request('http://x/api/jobs', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } })
      return (await jobRoutes(req, new URL(req.url), ctx, { seeyouraiHome: t.home, jobs: t.jobs, identify: async () => null }))!
    }
    for (const ctx of [
      { access: 'full', via: 'loopback' },
      { access: 'full', via: 'perimeter' },
      { access: 'full', via: 'session', signIn: true, scope: 'no-terminal' },
      { access: 'full', via: 'session', signIn: true, scope: 'chat' },
      { access: 'limited', via: 'session' },
    ]) expect([JSON.stringify(ctx), (await post(ctx)).status]).toEqual([JSON.stringify(ctx), 403])
    for (const on of ['local', 'this']) expect((await post({ access: 'full', via: 'loopback' }, { on, prompt: 'hi' })).status).toBe(403)
    expect(await t.jobs.list()).toEqual([])
    expect((await post(owner)).status).toBe(201)
    // Workers keep the old rule: a bot on loopback may hand a job to an enrolled worker.
    expect((await post({ access: 'full', via: 'loopback' }, { on: 'demo-linux', prompt: 'hi' })).status).toBe(404)
  })

  test('no --on: a caller who may not run jobs here is never placed here, and the refusal says why', async () => {
    const t = await setup()
    const req = new Request('http://x/api/jobs', { method: 'POST', body: JSON.stringify({ prompt: 'hi', bot: 'helperbot' }), headers: { 'content-type': 'application/json' } })
    const res = (await jobRoutes(req, new URL(req.url), { access: 'full', via: 'loopback' }, { seeyouraiHome: t.home, jobs: t.jobs, identify: async () => null, fromJob: async () => false }))!
    expect(res.status).toBe(409)
    expect(((await res.json()) as { error: string }).error).toContain('this computer is not open to this caller for jobs')
    expect(await t.jobs.list()).toEqual([])
  })

  test('a trusted computer: the owner\'s agents (on this computer) may start jobs here; other callers are still refused', async () => {
    const t = await setup()
    await saveTrustedComputers(t.home, [LOCAL_WORKER])
    const post = async (ctx: object) => {
      const req = new Request('http://x/api/jobs', { method: 'POST', body: JSON.stringify({ on: LOCAL_WORKER, prompt: 'hi', bot: 'helperbot' }), headers: { 'content-type': 'application/json' } })
      return (await jobRoutes(req, new URL(req.url), ctx, { seeyouraiHome: t.home, jobs: t.jobs, identify: async () => null, fromJob: async () => false }))!
    }
    expect((await post({ access: 'full', via: 'loopback' })).status).toBe(201)
    for (const ctx of [
      { access: 'full', via: 'perimeter' },
      { access: 'full', via: 'session', signIn: true, scope: 'no-terminal' },
      { access: 'limited', via: 'session' },
    ]) expect([JSON.stringify(ctx), (await post(ctx)).status]).toEqual([JSON.stringify(ctx), 403])
    // A job never starts a job, trusted or not.
    const req = new Request('http://x/api/jobs', { method: 'POST', body: JSON.stringify({ on: LOCAL_WORKER, prompt: 'hi' }), headers: { 'content-type': 'application/json' } })
    expect((await jobRoutes(req, new URL(req.url), { access: 'full', via: 'loopback' }, { seeyouraiHome: t.home, jobs: t.jobs, identify: async () => null, fromJob: async () => true }))!.status).toBe(403)
    // The Terminal switch off for the computer: refused for the agent too.
    const dir = authDir(t.home)
    await saveAuth(dir, { ...(await loadAuth(dir)), terminal: false })
    expect((await post({ access: 'full', via: 'loopback' })).status).toBe(403)
  })

  test('also the Terminal switches: off for the computer or for the device, it is refused (job and POST)', async () => {
    const t = await setup()
    const dir = authDir(t.home)
    await saveAuth(dir, { ...(await loadAuth(dir)), profile: 'locked', pinHash: 'x' })
    const cookie = (await createSession(dir, 'example owner'))!
    const noTerm = (await createSession(dir, 'example phone', { meta: { terminal: false } }))!
    const send = async (token: string, path: string, body: object) => {
      const req = new Request(`http://x${path}`, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', cookie: `${SESSION_COOKIE}=${token}` } })
      const ctx = { access: 'full', via: 'session', signIn: true } as const
      return (await jobRoutes(req, new URL(req.url), ctx, { seeyouraiHome: t.home, jobs: t.jobs, identify: async () => null, localJobs: t.runner }))!
    }
    const job = { on: LOCAL_WORKER, prompt: 'hi' }
    expect((await send(noTerm, '/api/jobs', job)).status).toBe(403)
    expect((await send(noTerm, '/api/local-jobs', { enabled: true })).status).toBe(403)
    expect((await send(cookie, '/api/jobs', job)).status).toBe(201)
    await saveAuth(dir, { ...(await loadAuth(dir)), terminal: false })
    const r = await send(cookie, '/api/jobs', job)
    expect([r.status, ((await r.json()) as { reason?: string }).reason]).toEqual([403, 'instance-off'])
    expect((await send(cookie, '/api/local-jobs', { enabled: false })).status).toBe(403)
  })

  test('a home reached through a symlink: the settings deny the REAL paths', async () => {
    const t = await setup()
    const link = join(await temp('link'), 'home-link')
    await symlink(t.home, link)
    const jobs = createJobService({ home: link, authDirPath: authDir(link), botDir: async () => null, localEnabled: async () => true })
    const runner = createLocalJobRunner({ home: link, jobs, waitS: 0, pause: yieldTurn, machine: async () => ROOMY, log: () => {}, botDirs: async () => [], deps: { claudeBin: join(t.scratch, 'fake-claude'), userHome: t.scratch, env: { PATH: process.env.PATH, HOME: t.scratch }, onState: s => { t.states.push(`${s.job}:${s.state}`) } } })
    await saveLocalJobs(link, { enabled: true })
    await runner.startIfReady()
    const made = await jobs.create({ worker: LOCAL_WORKER, prompt: 'hi' })
    if (!made.ok) throw new Error(made.error)
    await until(() => t.states.includes(`${made.job.id}:cleaned`), 'the job to finish')
    const deny = (JSON.parse(await readFile(join(t.scratch, 'settings.json'), 'utf8')) as { sandbox: { filesystem: { denyRead: string[] } } }).sandbox.filesystem.denyRead
    expect(deny).toContain(join(await realpath(t.home), 'jobs'))
    expect(deny).toContain(join(await realpath(t.home), 'local-jobs', 'run-1'))
    await runner.stop()
  }, 30_000)

  test('only claude and ollama run here: codex, grok and antigravity are refused at create and by the runner', async () => {
    const t = await setup()
    for (const harness of ['codex', 'grok', 'antigravity']) {
      const req = new Request('http://x/api/jobs', { method: 'POST', body: JSON.stringify({ on: LOCAL_WORKER, prompt: 'hi', harness }), headers: { 'content-type': 'application/json' } })
      const res = (await jobRoutes(req, new URL(req.url), owner, { seeyouraiHome: t.home, jobs: t.jobs, identify: async () => null }))!
      expect([harness, res.status]).toEqual([harness, 400])
    }
    // A job stored by another route (or an old file) is still not run.
    const made = await t.jobs.create({ worker: LOCAL_WORKER, prompt: 'hi', harness: 'grok' })
    if (!made.ok) throw new Error(made.error)
    await t.runner.startIfReady()
    await until(() => t.states.includes(`${made.job.id}:finished`), 'the job to be refused')
    expect(await t.jobs.get(made.job.id)).toMatchObject({ status: 'failed', result: expect.stringContaining('grok jobs require a worker computer') })
    await t.runner.stop()
  })

  test('Ollama jobs use an installed local model and the Claude sandbox, and fail before launch when unavailable', async () => {
    const url = 'http://127.0.0.1:11435'
    let models: { name: string; remote_host?: string }[] | null = [
      { name: 'qwen-cloud:latest', remote_host: 'https://example.com' },
      { name: 'qwen-small:latest' },
      { name: 'qwen-other:latest' },
    ]
    const probed: string[] = []
    const t = await setup({ url: url + '/', async tags(endpoint) {
      probed.push(endpoint)
      if (!models) throw new Error('connection refused')
      return JSON.stringify({ models })
    } })
    try {
      await writeFile(join(t.home, 'bots', 'helperbot.env'), `BOT_DIR=${t.botDir}\nBOT_HARNESS=claude-agent-sdk\n`)
      await t.runner.startIfReady()
      const submit = async (model?: string, overrides = {}) => {
        const req = new Request('http://x/api/jobs', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ on: LOCAL_WORKER, bot: 'helperbot', prompt: 'Summarize this', harness: 'ollama', model, ...overrides }),
        })
        return (await jobRoutes(req, new URL(req.url), owner, { seeyouraiHome: t.home, botsDir: join(t.home, 'bots'), jobs: t.jobs, now: t.now, identify: async () => null }))!
      }
      const run = async (model?: string) => {
        const response = await submit(model)
        expect(response.status).toBe(201)
        const { job } = await response.json() as { job: { id: string; harness: string } }
        expect(job.harness).toBe('ollama')
        await until(() => t.states.includes(`${job.id}:finished`), 'the Ollama job to finish')
        return (await t.jobs.get(job.id))!
      }

      expect((await submit(undefined, { runner: 'agent-sdk' })).status).toBe(400)
      expect(await run()).toMatchObject({ status: 'done' })
      const seenFile = join(t.scratch, 'seen.txt')
      const seen = await readFile(seenFile, 'utf8')
      expect(seen).toContain(`ENV:ANTHROPIC_BASE_URL=${url}\n`)
      expect(seen).toContain('ARG:--model\nARG:qwen-small:latest\n')
      expect(seen).toContain('ENV:ANTHROPIC_MODEL=qwen-small:latest\n')
      expect(seen).toContain('ARG:--permission-mode\nARG:dontAsk\n')
      const settings = JSON.parse(await readFile(join(t.scratch, 'settings.json'), 'utf8'))
      expect(settings.sandbox).toMatchObject({ enabled: true, failIfUnavailable: true, allowUnsandboxedCommands: false })
      // The job's folder and its commands' temp folder.
      expect(settings.sandbox.filesystem.allowWrite).toHaveLength(2)
      expect(settings.sandbox.filesystem.allowWrite[1]).toMatch(/\/syai-job-\d+\/[0-9a-f]{8}\/j-[a-z0-9]+$/)

      expect(await run('qwen-other')).toMatchObject({ status: 'done' })
      const other = await readFile(seenFile, 'utf8')
      expect(other).toContain('ARG:--model\nARG:qwen-other:latest\n')
      expect(await run('qwen-cloud')).toMatchObject({ status: 'failed', result: expect.stringContaining('is not installed locally') })
      models = []
      expect(await run()).toMatchObject({ status: 'failed', result: expect.stringContaining('has no local models installed') })
      models = null
      expect(await run()).toMatchObject({ status: 'failed', result: expect.stringContaining('Ollama is not running') })
      expect(probed).toEqual([url, url, url, url, url])
      expect(await readFile(seenFile, 'utf8')).toBe(other)
    } finally {
      await t.runner.stop()
    }
  }, 30_000)

  test('route scopes: reading is for No Terminal, turning it on is full scope only', async () => {
    expect(scopeAllows('no-terminal', 'GET', '/api/local-jobs')).toBe(true)
    expect(scopeAllows('no-terminal', 'POST', '/api/local-jobs')).toBe(false)
    expect(scopeAllows('full', 'POST', '/api/local-jobs')).toBe(true)
  })

  test('reserved names: local, this and this-computer cannot be enrolled; a job is not accepted while the runner is not running', async () => {
    const home = await temp('reserved')
    for (const n of ['local', 'this', LOCAL_WORKER]) expect(await createInvite(authDir(home), n)).toMatchObject({ ok: false })
    await saveLocalJobs(home, { enabled: true })
    let running = false
    const jobs = localJobs({ seeyouraiHome: home, localActive: () => running })
    expect(await jobs.create({ worker: LOCAL_WORKER, prompt: 'hi' })).toMatchObject({ ok: false, status: 404 })
    running = true
    expect((await jobs.create({ worker: LOCAL_WORKER, prompt: 'hi' })).ok).toBe(true)
  })

  test('after a crash: leftover folders go, and a leftover process group dies only if its folder is ours', async () => {
    const t = await setup()
    const mine = join(t.home, 'local-jobs', 'run-0', 'j-aaaaaa')
    await mkdir(mine, { recursive: true })
    await writeFile(join(mine, 'x.txt'), 'x')
    const tmps = join(t.home, 'local-jobs', 'run-0', '.tmp')
    await mkdir(join(tmps, 'j-aaaaaa', 'deep'), { recursive: true })
    await mkdir(join(t.home, 'local-jobs', 'pids'), { recursive: true })
    await writeFile(join(t.home, 'local-jobs', 'pids', 'j-aaaaaa.pid'), '4242\n')
    await writeFile(join(t.home, 'local-jobs', 'pids', 'j-bbbbbb.pid'), '4343\n')
    const killed: number[] = []
    const runner = createLocalJobRunner({
      home: t.home, jobs: t.jobs, log: () => {}, waitS: 0,
      groupMembers: async pgid => (pgid === 4242 ? [{ pid: 4250, cwd: await realpath(mine) }] : pgid === 4343 ? [{ pid: 4343, cwd: '/somewhere/else' }] : []),
      killGroup: pid => { killed.push(pid) },
    })
    await runner.sweepLeftovers()
    expect(killed).toEqual([4242])
    // Gone with what was in it, the job's folder and the temp folders' own.
    expect(await readdir(join(t.home, 'local-jobs', 'run-0'))).toEqual([])
    expect(await readdir(join(t.home, 'local-jobs', 'pids'))).toEqual([])
  })

  test('the sweep kills only a RECORDED group (leader gone, a child still in our folder), never a lone process by its folder, never through a symlinked root', async () => {
    const t = await setup()
    const real1 = join(t.home, 'local-jobs', 'run-1')
    await mkdir(real1, { recursive: true })
    const outside = await temp('outside')
    await mkdir(join(outside, 'j-cccccc'), { recursive: true })
    await symlink(outside, join(t.home, 'local-jobs', 'run-2'))
    const inRoot = await realpath(real1)
    await mkdir(join(real1, '.checks', 'j-eeeeee-x', 'work'), { recursive: true }) // a repo's check that was running
    await mkdir(join(t.home, 'local-jobs', 'pids'), { recursive: true })
    await writeFile(join(t.home, 'local-jobs', 'pids', 'j-dddddd.pid'), '7000\n') // leader gone; a child (7001) is still in our folder
    const killed: number[] = []
    // The owner's own shell (pid 7002, its own group) stands in a job folder too: it is in no recorded group.
    const groups: Record<number, { pid: number; cwd: string | null }[]> = { 7000: [{ pid: 7001, cwd: `${inRoot}/j-dddddd/sub` }], 7002: [{ pid: 7002, cwd: `${inRoot}/j-dddddd` }] }
    const runner = createLocalJobRunner({
      home: t.home, jobs: t.jobs, log: () => {}, waitS: 0, botDirs: async () => [],
      groupMembers: async pgid => groups[pgid] ?? [],
      killGroup: pgid => { killed.push(pgid) },
    })
    await runner.sweepLeftovers()
    expect(await readdir(real1)).not.toContain('.checks')
    expect(killed).toEqual([7000])
    expect(await readdir(join(t.home, 'local-jobs', 'pids'))).toEqual([])
    expect(await readdir(join(outside, 'j-cccccc'))).toEqual([])
  })

  needs('ps').test('the real group lookup (ps + lsof) finds a detached group leader and its folder', async () => {
    const dir = await temp('grp')
    const child = Bun.spawn(['sleep', '30'], { cwd: dir, detached: true } as never)
    try {
      const m = await defaultGroupMembers(child.pid)
      expect(m).toEqual([{ pid: child.pid, cwd: await realpath(dir) }])
      expect(await defaultGroupMembers(2_000_000)).toEqual([])
    } finally { child.kill('SIGKILL') }
  })

  test('the CLI: needs the owner signed in; on, off and status say what they did', async () => {
    const t = await setup()
    await saveLocalJobs(t.home, { enabled: false })
    const seen: { path: string; body?: string }[] = []
    let on = false
    const out: string[] = []
    const fetcher = async (url: string, init?: RequestInit) => {
      const path = new URL(url).pathname
      seen.push({ path, body: init?.body as string | undefined })
      if (path === '/auth/pin' || path === '/auth/password') return new Response('{}', { headers: { 'set-cookie': 'sya_session=abc; Path=/' } })
      if (path === '/auth/logout') return Response.json({})
      let asked: { enabled?: boolean; maxAtOnce?: number } = {}
      if (init?.body) { asked = JSON.parse(String(init.body)); on = asked.enabled! }
      return Response.json({ enabled: on, memoryPct: 70, cpuPct: 80, maxAtOnce: asked.maxAtOnce ?? 16, room: 3, running: [] })
    }
    await authSetPassword('correct horse battery', { seeyouraiHome: t.home })
    const cli = (args: string[], env: Record<string, string> = {}) => runWorkerCli(args, {
      home: t.home, port: 4300, tailnet: { whois: async () => null, status: async () => ({ self: null as never, peers: [] }) },
      write: s => { out.push(s) }, fetch: fetcher, owner: async () => 'ours', env, terminal: { isTTY: true, ask: async () => 'correct horse battery' },
    })
    expect(await cli(['local', 'on', '--memory', '70'])).toBe(0)
    expect(seen.find(s => s.path === '/api/local-jobs')?.body).toBe(JSON.stringify({ enabled: true, memoryPct: 70 }))
    expect(out.join('')).toContain('Jobs on this computer: ON, Auto: up to 70% memory, 80% CPU (room for 3 now)')
    out.length = 0
    expect(await cli(['local', 'off'])).toBe(0)
    expect(out.join('')).toContain('OFF')
    out.length = 0
    seen.length = 0
    expect(await cli(['local', 'on', '--max', '4'])).toBe(0)
    expect(seen.find(s => s.path === '/api/local-jobs')?.body).toBe(JSON.stringify({ enabled: true, maxAtOnce: 4 }))
    expect(out.join('')).toContain('Auto: at most 4 at once, up to 70% memory, 80% CPU')
    for (const bad of ['0', '17', '2.5', 'x']) expect(await cli(['local', 'on', '--max', bad])).toBe(1)
    expect(await cli(['local', 'on', '--max'])).toBe(1)
    expect(await cli(['local', 'off', '--max', '2'])).toBe(1)
    expect(await cli(['local', 'on', '--cpu', '99'])).toBe(1)
    expect(await cli(['local', 'off', '--cpu', '50'])).toBe(1)
    expect(await cli(['local', 'bogus'])).toBe(1)
    // A bot may not even try to change it...
    expect(await cli(['local', 'on'], { BOT_NAME: 'helperbot' })).toBe(1)
    expect(await cli(['local', 'off'], { BOT_NAME: 'helperbot' })).toBe(1)
    // ...but it can read it: no sign-in, no prompt, no daemon call.
    await saveLocalJobs(t.home, { enabled: true, cpuPct: 60, maxAtOnce: 4 })
    out.length = 0
    seen.length = 0
    for (const args of [['local'], ['local', 'status']]) {
      expect(await cli(args, { BOT_NAME: 'helperbot' })).toBe(0)
    }
    expect(out.join('')).toContain('Jobs on this computer: ON, Auto: at most 4 at once, up to 80% memory, 60% CPU')
    expect(seen).toEqual([])
  })
})

describe('the job CLI on this computer', () => {
  test('--on this-computer is created as the owner signed in at the terminal, never as a plain loopback call', async () => {
    const out: string[] = []
    const base = { home: '/nowhere', port: 1, env: {}, cwd: '/', write: (x: string) => { out.push(x) }, owner: async () => 'ours' as const, fetch: async () => { throw new Error('no plain call') } }
    expect(await runJobCli(['run', '--on', 'local', '--detach', 'hi'], base)).toBe(1)
    const bodies: object[] = []
    const code = await runJobCli(['run', '--on', LOCAL_WORKER, '--detach', 'hi'], { ...base, createAsOwner: async b => { bodies.push(b); return { ok: true, job: { id: 'j-abcdef', worker: LOCAL_WORKER, status: 'queued' } as never } } })
    expect([code, bodies.length, out.at(-1)]).toEqual([0, 1, 'j-abcdef\n'])
    expect(out[0]).toContain('for the owner')
  })

  test('an agent: on a trusted computer it starts the job itself (a plain call); otherwise it is told the job is for the owner', async () => {
    for (const trusted of [true, false]) {
      const out: string[] = []
      const posts: string[] = []
      const fetch = async (url: string, init?: RequestInit) => {
        const p = new URL(url).pathname
        if (p === '/api/jobs/trusted-computers') return Response.json({ computers: trusted ? [LOCAL_WORKER] : ['demo-mac'] })
        if (p === '/api/jobs' && init?.method === 'POST') { posts.push(String(init.body)); return Response.json({ job: { id: 'j-abcdef', worker: LOCAL_WORKER, status: 'queued' } }, { status: 201 }) }
        return Response.json({})
      }
      const code = await runJobCli(['run', '--on', LOCAL_WORKER, '--detach', 'hi'], { home: '/nowhere', port: 1, env: { BOT_NAME: 'helperbot' }, cwd: '/', write: (x: string) => { out.push(x) }, owner: async () => 'ours' as const, fetch } as never)
      if (trusted) expect([code, posts.length, out.at(-1)]).toEqual([0, 1, 'j-abcdef\n'])
      else { expect([code, posts.length]).toEqual([1, 0]); expect(out.join('')).toContain('for the owner') }
    }
  })
})

describe('running a job here', () => {
  test('same sandbox as a worker: own folder, no setting source, short env; result, run record and card', async () => {
    const t = await setup()
    await t.runner.startIfReady()
    const made = await t.jobs.create({ worker: LOCAL_WORKER, prompt: 'Look at it', card: { bot: 'helperbot', id: t.cardId }, askedBy: 'helperbot' })
    if (!made.ok) throw new Error(made.error)
    const id = made.job.id
    await until(() => t.states.includes(`${id}:cleaned`), 'the job to finish')
    expect(await t.jobs.get(id)).toMatchObject({ status: 'done', exitCode: 0, worker: LOCAL_WORKER, result: expect.stringContaining('Done. Opened') })
    expect(withRunRecord((await t.jobs.get(id))!)).toMatchObject({ runner: 'claude-code', outcome: 'done', agent: 'helperbot' })
    const seen = await readFile(join(t.scratch, 'seen.txt'), 'utf8')
    expect(seen).toContain(`PWD:${join(await realpath(t.home), 'local-jobs', 'run-0', id)}`)
    // The job store and the other slots' folders are unreadable to it; its own folder is not.
    const set = JSON.parse(await readFile(join(t.scratch, 'settings.json'), 'utf8')) as { sandbox: { filesystem: { denyRead: string[]; allowRead?: string[] } } }
    const deny = set.sandbox.filesystem.denyRead
    const rh = await realpath(t.home)
    expect(deny).toContain(join(rh, 'jobs'))
    for (const i of [1, 2, 3]) expect(deny).toContain(join(rh, 'local-jobs', `run-${i}`))
    // Its own slot is closed whole too (a later job there is not on any list), and only its own folder is opened again.
    const own = join(rh, 'local-jobs', 'run-0', id)
    expect(deny).toContain(join(rh, 'local-jobs', 'run-0'))
    expect(deny.some(d => d === own || d.startsWith(`${own}/`) || d.endsWith(id))).toBe(false)
    expect(set.sandbox.filesystem.allowRead).toContain(own)
    for (const a of ['-p', '--strict-mcp-config', '--session-id']) expect(seen).toContain(`ARG:${a}\n`)
    for (const v of ['TELEGRAM_', 'SEEYOURAI_', 'GH_TOKEN', 'ANTHROPIC_', 'BOT_NAME']) expect([v, seen.replace(/ENV:SEEYOURAI_JOB=j-[a-z0-9]+\n/, '').includes(`ENV:${v}`)]).toEqual([v, false])
    expect(seen).not.toContain('fake-')
    // Its folder and settings file are gone (only the job records stay in jobs/).
    expect((await readdir(join(t.home, 'jobs'))).filter(n => !n.startsWith('j-'))).toEqual([])
    expect((await readdir(join(t.home, 'jobs'))).filter(n => !n.endsWith('.json') && !n.endsWith('.jsonl'))).toEqual([])
    expect(await readdir(join(t.home, 'worker', 'run'))).toEqual([])
    const card = JSON.stringify((await loadBoard(t.botDir, 'helperbot')).tasks[0])
    expect(card).not.toContain('Reading the card') // progress stays in the job log
    expect(card).toContain('Full log: seeyourai job logs')
    await t.runner.stop()
  }, 30_000)

  needs('ps').test('cancel kills the whole process group', async () => {
    const t = await setup()
    await t.runner.startIfReady()
    const made = await t.jobs.create({ worker: LOCAL_WORKER, prompt: 'HANG until cancelled' })
    if (!made.ok) throw new Error(made.error)
    await until(() => t.states.includes(`${made.job.id}:started`), 'the job to start')
    await until(async () => (await readFile(join(t.scratch, 'child.pid'), 'utf8').catch(() => '')).trim() !== '', 'the child')
    const child = Number((await readFile(join(t.scratch, 'child.pid'), 'utf8')).trim())
    expect(alive(child)).toBe(true)
    await t.jobs.cancel(made.job.id)
    t.beat()
    await until(() => t.states.includes(`${made.job.id}:cleaned`), 'the job to end')
    expect(await t.jobs.get(made.job.id)).toMatchObject({ status: 'cancelled' })
    await until(() => !alive(child), 'the child to die')
    await t.runner.stop()
  }, 30_000)

  test('the timeout ends it as failed', async () => {
    const t = await setup()
    await t.runner.startIfReady()
    const made = await t.jobs.create({ worker: LOCAL_WORKER, prompt: 'HANG forever', timeoutSec: 60 })
    if (!made.ok) throw new Error(made.error)
    await until(() => t.states.includes(`${made.job.id}:started`), 'the job to start')
    // 'started' is sent when the child spawns, before the run's heartbeat is hooked up and before the child's
    // start-up report is read; a clock jump before both would hit a missing heartbeat or the start-up guard instead.
    await until(() => t.beatReady(), 'the heartbeat')
    await until(() => t.states.includes(`${made.job.id}:reported`), 'the child\'s first report')
    await t.full()
    t.advance(61_000)
    t.beat()
    await until(() => t.states.includes(`${made.job.id}:cleaned`), 'the job to end')
    expect(await t.jobs.get(made.job.id)).toMatchObject({ reason: expect.stringContaining('timed out') })
    await t.runner.stop()
  }, 30_000)

  test('Auto: a job starts only while the machine has room; the rest wait and say why; a job ending frees room', async () => {
    const home = await temp('cap')
    await saveLocalJobs(home, { enabled: true })
    let now = 1_800_000_000_000
    const jobs = createJobService({
      home, authDirPath: authDir(home), now: () => now, botDir: async () => null,
      localEnabled: async () => (await loadLocalJobs(home)).enabled,
    })
    const enqueue = async (prompt: string) => {
      now += 1 // Give jobs distinct creation times so the oldest is always claimed first.
      const made = await jobs.create({ worker: LOCAL_WORKER, prompt })
      if (!made.ok) throw new Error(made.error)
      return { id: made.job.id, started: Promise.withResolvers<void>(), finish: Promise.withResolvers<void>() }
    }
    const runs = [await enqueue('one'), await enqueue('two'), await enqueue('three')] as const
    const [a, b, c] = runs
    // 16 GB, 8 cores. Room for exactly one more job at 80%: 10 GB in use (one more at 2 GB is 12 GB; 12.8 GB is the line).
    let machine: MachineSample = { totalMemBytes: 16 * GB, availableMemBytes: 6 * GB, cores: 8, load1: 1 }
    const idle = Promise.withResolvers<void>()
    let look = Promise.withResolvers<void>()
    let looked = 0
    const runner = createLocalJobRunner({
      home, jobs, waitS: 0, pause: () => idle.promise, botDirs: async () => [], now: () => now,
      machine: async () => machine,
      roomWait: async signal => { looked++; await Promise.race([look.promise, new Promise<void>(r => signal.addEventListener('abort', () => r(), { once: true }))]) },
      runJob: async ({ id }, link) => {
        const run = runs.find(r => r.id === id)!
        run.started.resolve()
        await run.finish.promise
        await link.finish({ status: 'done', result: 'Done', exitCode: 0 })
        return 'ok'
      },
    })
    const again = () => { const l = look; look = Promise.withResolvers<void>(); l.resolve() }
    try {
      await runner.startIfReady()
      await a.started.promise
      // The job just started counts at its estimated cost until the numbers show it: no room for b.
      await until(() => looked > 0, 'the runner to wait for room')
      expect(await jobs.get(b.id)).toMatchObject({ status: 'queued' })
      const st = await runner.status()
      expect(st.running).toEqual([a.id])
      expect(st.room).toBe(0)
      expect(st.waiting).toContain('memory')
      // The waiting job says why, in its status (the jobs API).
      const req = new Request(`http://x/api/jobs/${b.id}`)
      const res = (await jobRoutes(req, new URL(req.url), { access: 'full', via: 'loopback' }, { seeyouraiHome: home, jobs, identify: async () => null, localJobs: runner }))!
      expect(((await res.json()) as { job: { waiting?: string } }).job.waiting).toContain('waiting for room on this computer')

      // The machine has more room (the first job turned out small): room for b with a still counted at its cost; c still waits.
      machine = { ...machine, availableMemBytes: 9 * GB }
      again()
      await b.started.promise
      expect(await jobs.get(c.id)).toMatchObject({ status: 'queued' })
      expect((await runner.status()).running.sort()).toEqual([a.id, b.id].sort())

      // a ends and the machine frees what it held: c starts.
      a.finish.resolve()
      machine = { ...machine, availableMemBytes: 11 * GB }
      let third = false
      void c.started.promise.then(() => { third = true })
      await until(() => { again(); return third }, 'the third job to start')
      expect(await jobs.get(a.id)).toMatchObject({ status: 'done' })
    } finally {
      const stopped = runner.stop()
      idle.resolve()
      look.resolve()
      for (const run of runs) run.finish.resolve()
      await stopped
    }
  })

  test('at most N at once: lowering it stops nothing that runs; new jobs wait and say why until few enough run', async () => {
    const home = await temp('limit')
    await saveLocalJobs(home, { enabled: true })
    let now = 1_800_000_000_000
    const jobs = createJobService({ home, authDirPath: authDir(home), now: () => now, botDir: async () => null, localEnabled: async () => true })
    const enqueue = async (prompt: string) => {
      now += 1
      const made = await jobs.create({ worker: LOCAL_WORKER, prompt })
      if (!made.ok) throw new Error(made.error)
      return { id: made.job.id, started: Promise.withResolvers<void>(), finish: Promise.withResolvers<void>() }
    }
    const runs: Awaited<ReturnType<typeof enqueue>>[] = []
    runs.push(await enqueue('one'), await enqueue('two'))
    const idle = Promise.withResolvers<void>()
    let look = Promise.withResolvers<void>()
    let looked = 0
    const runner = createLocalJobRunner({
      home, jobs, waitS: 0, pause: () => idle.promise, botDirs: async () => [], now: () => now,
      machine: async () => ({ totalMemBytes: 64 * GB, availableMemBytes: 60 * GB, cores: 16, load1: 0 }),
      roomWait: async signal => { looked++; await Promise.race([look.promise, new Promise<void>(r => signal.addEventListener('abort', () => r(), { once: true }))]) },
      runJob: async ({ id }, link) => {
        const run = runs.find(r => r.id === id)!
        run.started.resolve()
        await run.finish.promise
        await link.finish({ status: 'done', result: 'Done', exitCode: 0 })
        return 'ok'
      },
    })
    const again = () => { const l = look; look = Promise.withResolvers<void>(); l.resolve() }
    // Two more waits: at least one whole look made after this call. A look fired before the runner waits is lost, so ask again.
    const nextLook = async () => { const seen = looked; await until(() => { again(); return looked >= seen + 2 }, 'the runner to look again') }
    try {
      await saveLocalJobs(home, { maxAtOnce: 2 })
      await runner.startIfReady()
      const [a, b] = [runs[0]!, runs[1]!]
      await Promise.all([a.started.promise, b.started.promise])
      await until(() => looked > 0, 'the runner to wait')
      // Lowered under what runs: both go on.
      expect(await runner.configure({ maxAtOnce: 1 })).toMatchObject({ maxAtOnce: 1, room: 0 })
      const c = await enqueue('three')
      runs.push(c)
      await nextLook()
      const st = await runner.status()
      expect(st.running.sort()).toEqual([a.id, b.id].sort())
      expect(st.waiting).toBe('waiting: this computer runs at most 1 job at once')
      // One ends: still as many running as allowed.
      a.finish.resolve()
      await until(async () => (await runner.status()).running.length === 1, 'the first job to end')
      await nextLook()
      expect(await jobs.get(c.id)).toMatchObject({ status: 'queued' })
      b.finish.resolve()
      await until(async () => (await runner.status()).running.length === 0, 'the second job to end')
      let third = false
      void c.started.promise.then(() => { third = true })
      await until(() => { again(); return third }, 'the third job to start')
    } finally {
      const stopped = runner.stop()
      idle.resolve()
      look.resolve()
      for (const run of runs) run.finish.resolve()
      await stopped
    }
  })

  test('off by default again (a trusted mark taken away) stops the runner and kills what is running', async () => {
    const t = await setup()
    await rm(join(t.home, 'local-jobs.json'), { force: true })
    await saveTrustedComputers(t.home, [LOCAL_WORKER])
    await t.runner.startIfReady()
    const made = await t.jobs.create({ worker: LOCAL_WORKER, prompt: 'HANG until off' })
    if (!made.ok) throw new Error(made.error)
    await until(() => t.states.includes(`${made.job.id}:started`), 'the job to start')
    await saveTrustedComputers(t.home, [])
    await t.runner.configure({})
    expect((await t.runner.status()).running).toEqual([])
    expect((await t.jobs.get(made.job.id))!.status).not.toBe('running')
  }, 30_000)
})

describe('a trusted this-computer: what each job is handed', () => {
  test('the owner\'s and the owner\'s agents\' jobs get the trust; a job on outside input does not; the setup step\'s group is recorded as a job\'s', async () => {
    const home = await temp('trust-handout')
    await saveLocalJobs(home, { enabled: true })
    await saveTrustedComputers(home, [LOCAL_WORKER])
    const jobs = createJobService({ home, authDirPath: authDir(home), botDir: async () => null, localEnabled: async () => true })
    const seen = new Map<string, { trustedComputer?: true; setup?: unknown; pidFile?: string }>()
    const idle = Promise.withResolvers<void>()
    const runner = createLocalJobRunner({
      home, jobs, waitS: 0, pause: () => idle.promise, botDirs: async () => [], machine: async () => ROOMY, log: () => {},
      runJob: async (job, link, d) => {
        // As runJob does when the setup step is spawned: the runner records its group at once (pid files of job-caller.ts).
        d.onState?.({ job: job.id, state: 'setup-started', pid: 424242 })
        const pidFile = await readFile(join(home, 'local-jobs', 'pids', `${job.id}.pid`), 'utf8').catch(() => '')
        seen.set(job.id, { ...(job.trustedComputer ? { trustedComputer: job.trustedComputer } : {}), ...(job.setup ? { setup: job.setup } : {}), pidFile })
        await link.finish({ status: 'done', result: 'Done', exitCode: 0 })
        return 'ok'
      },
    })
    const mk = async (o: { outside?: string }) => {
      const made = await jobs.create({ worker: LOCAL_WORKER, prompt: 'example task', repo: 'https://github.com/example-org/demo-app', ...o })
      if (!made.ok) throw new Error(made.error)
      return made.job.id
    }
    const byOwner = await mk({})
    const byAgent = await mk({ outside: 'agent' })
    const byMail = await mk({ outside: 'mail' })
    try {
      await runner.startIfReady()
      await until(() => seen.size === 3, 'the three jobs to run')
      expect(seen.get(byOwner)).toMatchObject({ trustedComputer: true, setup: { trusted: true, open: true, hosts: [] } })
      expect(seen.get(byAgent)).toMatchObject({ trustedComputer: true, setup: { trusted: true, open: true, hosts: [] } })
      // Outside input: strict, as on an unmarked computer (the repo is not on the trusted list: no setup at all).
      expect(seen.get(byMail)!.trustedComputer).toBeUndefined()
      expect(seen.get(byMail)!.setup).toEqual({ trusted: false, hosts: [] })
      for (const v of seen.values()) expect(v.pidFile).toBe('424242\n')
    } finally { await runner.stop() }
  }, 30_000)
})

describe('a setup allowed when a job on this computer was made, and not when it starts', () => {
  test('the job fails with the reason before the model starts', async () => {
    const home = await temp('setup-lost')
    await saveLocalJobs(home, { enabled: true })
    await saveTrustedComputers(home, [LOCAL_WORKER])
    const jobs = createJobService({ home, authDirPath: authDir(home), botDir: async () => null, localEnabled: async () => true })
    const made = await jobs.create({ worker: LOCAL_WORKER, prompt: 'example task', repo: 'https://github.com/example-org/demo-app', setupRun: 'make deps' })
    if (!made.ok) throw new Error(made.error)
    await saveTrustedComputers(home, [])
    const states: string[] = []
    const runner = createLocalJobRunner({
      home, jobs, waitS: 0, pause: yieldTurn, log: () => {}, botDirs: async () => [], machine: async () => ROOMY,
      deps: {
        userHome: await temp('setup-lost-user'), env: { PATH: '/usr/bin:/bin' }, claudeBin: '/bin/false', onState: s => { states.push(s.state) },
        gitExec: async cmd => {
          const sub = cmd[1] === '-C' ? cmd[3] : cmd[1]
          if (sub === 'clone' && cmd.includes('--bare')) { await mkdir(cmd.at(-1)!, { recursive: true }); await writeFile(join(cmd.at(-1)!, 'HEAD'), 'ref: refs/heads/main\n') }
          if (sub === 'checkout') Bun.spawnSync(['git', 'init', '-q', cmd[2]!])
          return { code: sub === 'symbolic-ref' ? 1 : 0, stdout: sub === 'rev-parse' ? 'abc1234def' : '', stderr: '' }
        },
      },
    })
    try {
      await runner.startIfReady()
      await until(async () => (await jobs.get(made.job.id))!.status === 'failed', 'the job to fail')
      expect((await jobs.get(made.job.id))!.reason).toContain('allowed when this job was made, not now')
      expect(states).not.toContain('setup-started')
      expect(states).not.toContain('started')
    } finally { await runner.stop() }
  }, 30_000)
})

describe('the leftover sweep never touches a job that runs', () => {
  /** A runner whose jobs make their folder and record their group, then wait for `release`; the sweep's group lookup waits for `lookup`. */
  async function gated(o: { lookupGate?: Promise<void>; others?: Promise<void> } = {}) {
    const home = await temp('sweep-race')
    await saveLocalJobs(home, { enabled: true })
    const jobs = createJobService({ home, authDirPath: authDir(home), botDir: async () => null, localEnabled: async () => true })
    const started = Promise.withResolvers<string>()
    const release = Promise.withResolvers<void>()
    const killed: number[] = []
    const logs: string[] = []
    let dir = ''
    let first = ''
    const runner = createLocalJobRunner({
      home, jobs, waitS: 0, pause: yieldTurn, botDirs: async () => [], machine: async () => ROOMY, log: l => { logs.push(l) },
      groupMembers: async pgid => { await o.lookupGate; return [{ pid: pgid + 1, cwd: dir ? await realpath(dir).catch(() => dir) : null }] },
      killGroup: pgid => { killed.push(pgid) },
      runJob: async (job, link, d) => {
        dir = join(d.jobsRoot!, job.id)
        await mkdir(dir, { recursive: true })
        await writeFile(join(dir, 'work.txt'), 'in progress')
        d.onState?.({ job: job.id, state: 'started', pid: 5151 })
        started.resolve(job.id)
        await (o.others && job.id !== first ? o.others : release.promise)
        // Its folder is still its own: a sweep in the middle would have removed it.
        await readFile(join(dir, 'work.txt'), 'utf8')
        await link.finish({ status: 'done', result: 'Done', exitCode: 0 })
        return 'ok'
      },
    })
    const made = await jobs.create({ worker: LOCAL_WORKER, prompt: 'example task' })
    if (!made.ok) throw new Error(made.error)
    first = made.job.id
    return { home, jobs, runner, id: made.job.id, started, release, killed, logs, dir: () => dir }
  }

  test('starting again while a job runs (the second startIfReady) leaves its folder, pid file and group alone', async () => {
    const t = await gated()
    try {
      await t.runner.startIfReady()
      await t.started.promise
      // Before the fix this sweep removed the running job's folder and killed its recorded group: the job then failed
      // with "the runner on this computer failed before the job could run".
      await t.runner.startIfReady()
      await t.runner.sweepLeftovers()
      expect(t.killed).toEqual([])
      expect(await readFile(join(t.dir(), 'work.txt'), 'utf8')).toBe('in progress')
      expect(await readFile(join(t.home, 'local-jobs', 'pids', `${t.id}.pid`), 'utf8')).toBe('5151\n')
      expect(t.logs).toContain('leftover sweep skipped: a job is running here')
      t.release.resolve()
      await until(async () => (await t.jobs.get(t.id))!.status === 'done', 'the job to end')
    } finally { t.release.resolve(); await t.runner.stop() }
  })

  test('while a job runs, a kept folder past its time and what an ended job left in another slot still go', async () => {
    const others = Promise.withResolvers<void>()
    const t = await gated({ others: others.promise })
    try {
      // One at a time, so that the second job below is still waiting when the runner looks.
      await t.runner.configure({ maxAtOnce: 1 })
      await t.runner.startIfReady()
      await t.started.promise
      const left = join(t.home, 'local-jobs', 'run-3', 'j-leftleftle')
      const old = join(t.home, 'local-jobs', 'run-3', '.kept', 'j-oldoldoldo')
      const queued = join(t.home, 'local-jobs', 'run-3', 'j-waitswaits')
      // The earlier folder of a job that waits to go on stays, whatever its age.
      const waiting = await t.jobs.create({ worker: LOCAL_WORKER, prompt: 'another example task' })
      if (!waiting.ok) throw new Error(waiting.error)
      const earlier = join(t.home, 'local-jobs', 'run-3', '.kept', waiting.job.id)
      for (const d of [left, old, queued, earlier]) { await mkdir(d, { recursive: true }); await writeFile(join(d, 'f'), 'x') }
      await writeFile(join(t.home, 'jobs', 'j-waitswaits.json'), '{"not": "readable as a job')
      const before = new Date(Date.now() - 4 * 24 * 3600_000)
      await utimes(old, before, before)
      await utimes(earlier, before, before)
      // A job's end is what makes the runner look again.
      t.release.resolve()
      await until(async () => !(await stat(left).catch(() => null)) && !(await stat(old).catch(() => null)), 'the tidy')
      expect(await stat(queued).then(() => true, () => false)).toBe(true)
      expect(await stat(earlier).then(() => true, () => false)).toBe(true)
    } finally { t.release.resolve(); others.resolve(); await t.runner.stop() }
  })

  test('a job claimed while a sweep is under way starts only when the sweep is over', async () => {
    const lookup = Promise.withResolvers<void>()
    const t = await gated({ lookupGate: lookup.promise })
    // A leftover from a crash: a folder in a slot and the pid file of its group.
    const left = join(t.home, 'local-jobs', 'run-0', 'j-aaaaaa')
    await mkdir(left, { recursive: true })
    await mkdir(join(t.home, 'local-jobs', 'pids'), { recursive: true })
    await writeFile(join(t.home, 'local-jobs', 'pids', 'j-aaaaaa.pid'), '4242\n')
    try {
      // The sweep is held in its group lookup; meanwhile the runner is turned on and claims the job.
      const sweep = t.runner.sweepLeftovers()
      await t.runner.configure({ enabled: true })
      await until(async () => (await t.jobs.get(t.id))!.status !== 'queued', 'the job to be claimed')
      for (let i = 0; i < 20; i++) await yieldTurn()
      expect(t.dir()).toBe('') // claimed, not started
      lookup.resolve()
      await sweep
      expect(await t.started.promise).toBe(t.id)
      expect(await readdir(join(t.home, 'local-jobs', 'run-0'))).toEqual([t.id])
      t.release.resolve()
      await until(async () => (await t.jobs.get(t.id))!.status === 'done', 'the job to end')
    } finally { lookup.resolve(); t.release.resolve(); await t.runner.stop() }
  })

  test('when the runner fails before the job runs, the job and the log say why, in one line, with no secret or outside path', async () => {
    const home = await temp('runner-fails')
    await saveLocalJobs(home, { enabled: true })
    const jobs = createJobService({ home, authDirPath: authDir(home), botDir: async () => null, localEnabled: async () => true })
    let key = ''
    const logs: string[] = []
    const runner = createLocalJobRunner({
      home, jobs, waitS: 0, pause: yieldTurn, botDirs: async () => [], machine: async () => ROOMY, log: l => { logs.push(l) },
      runJob: async (job, _link, d) => {
        key = job.jobKey!
        throw new Error(`ENOENT: no such file or directory, mkdir '${join(d.jobsRoot!, job.id, '.seeyourai-tmp')}'\n  while using key ${job.jobKey} from /home/demo/secret-project/notes.txt`)
      },
    })
    const made = await jobs.create({ worker: LOCAL_WORKER, prompt: 'example task' })
    if (!made.ok) throw new Error(made.error)
    try {
      await runner.startIfReady()
      await until(async () => (await jobs.get(made.job.id))!.status === 'failed', 'the job to fail')
    } finally { await runner.stop() }
    const job = (await jobs.get(made.job.id))!
    const why = `ENOENT: no such file or directory, mkdir '<home>/local-jobs/run-0/${made.job.id}/.seeyourai-tmp' while using key`
    expect(job.result).toStartWith(`the runner on this computer failed before the job could run: ${why}`)
    expect(job.result).toContain('…/notes.txt')
    expect(withRunRecord(job).reason).toStartWith(why)
    for (const text of [job.result!, job.reason!, ...logs]) {
      expect(text).not.toContain(home)
      expect(text).not.toContain('/home/demo')
      expect(key).not.toBe('')
      expect(text).not.toContain(key)
      expect(text).not.toContain('\n')
    }
    expect(logs.some(l => l.startsWith(`job ${made.job.id}: the runner failed before the job could run: ${why}`))).toBe(true)
  })
})

describe('Auto: the decision, from fake numbers', () => {
  const share = { memoryPct: 80, cpuPct: 80 }
  test('room by memory and by CPU, the smaller of the two', () => {
    // 64 GB, 8 GB in use: 80% is 51.2 GB, so (51.2 - 8) / 2 = 21 by memory; 16 cores at 80% is 12.8, minus load 1: 11 by CPU.
    expect(autoRoom(ROOMY, share)).toEqual({ room: 11, why: null })
    expect(autoRoom({ ...ROOMY, load1: 0 }, { memoryPct: 50, cpuPct: 95 })).toEqual({ room: 12, why: null }) // 32 - 8 = 24 GB / 2
  })
  test('a job just started counts at its cost until the numbers show it', () => {
    expect(autoRoom(ROOMY, share, { starting: 10 }).room).toBe(1)
    expect(autoRoom(ROOMY, share, { starting: 11 }).room).toBe(0)
  })
  test('no room: says which share would be passed', () => {
    const full = autoRoom({ totalMemBytes: 16 * GB, availableMemBytes: 4 * GB, cores: 8, load1: 7 }, share, { running: 1 })
    expect(full.room).toBe(0)
    expect(full.why).toContain('memory: 12.0 GB of 16.0 GB in use')
    expect(full.why).toContain('CPU: load 7.0 on 8 cores')
    const cpuOnly = autoRoom({ totalMemBytes: 64 * GB, availableMemBytes: 60 * GB, cores: 4, load1: 3 }, share, { running: 1 })
    expect(cpuOnly.room).toBe(0)
    expect(cpuOnly.why).not.toContain('memory')
    expect(autoRoom(ROOMY, share, { cost: { memBytes: 40 * GB, cores: 1 } }).room).toBe(1)
    expect(DEFAULT_JOB_COST).toEqual({ memBytes: 2 * GB, cores: 1 })
  })
  test('with no job running, one may always start: a one-core machine at 80% is less than one job, yet never blocks for ever', () => {
    const small: MachineSample = { totalMemBytes: 4 * GB, availableMemBytes: 1 * GB, cores: 1, load1: 0.5 }
    expect(autoRoom(small, share)).toEqual({ room: 1, why: null })
    expect(autoRoom(small, share, { running: 0 })).toEqual({ room: 1, why: null })
    // One running: the shares decide again (no second job on that machine).
    expect(autoRoom(small, share, { running: 1 }).room).toBe(0)
    // A job just started is running too: still only the one.
    expect(autoRoom(small, share, { starting: 1 }).room).toBe(0)
  })
  test('never more than 16 at once, however roomy the machine (a safety net, not a setting)', () => {
    const huge: MachineSample = { totalMemBytes: 1024 * GB, availableMemBytes: 1000 * GB, cores: 256, load1: 0 }
    expect(MAX_LOCAL_AT_ONCE).toBe(16)
    expect(autoRoom(huge, share).room).toBe(16)
    expect(autoRoom(huge, share, { running: 10 }).room).toBe(6)
    expect(autoRoom(huge, share, { running: 15 }).room).toBe(1)
    const at = autoRoom(huge, share, { running: 16 })
    expect(at.room).toBe(0)
    expect(at.why).toContain('16 jobs running here')
    expect(autoRoom(huge, share, { running: 40 }).room).toBe(0)
  })
  test('the owner\'s count: the room never passes it, and at it the reason says so', () => {
    expect(autoRoom(ROOMY, { ...share, maxAtOnce: 4 }, { running: 1 })).toEqual({ room: 3, why: null })
    expect(autoRoom(ROOMY, { ...share, maxAtOnce: 4 }, { running: 4 })).toEqual({ room: 0, why: 'waiting: this computer runs at most 4 jobs at once' })
    expect(autoRoom(ROOMY, { ...share, maxAtOnce: 4 }, { running: 7 }).room).toBe(0)
    // Jobs started moments ago that have ended again take no place.
    expect(autoRoom(ROOMY, { ...share, maxAtOnce: 1 }, { starting: 2, running: 0 }).room).toBe(1)
  })
  test('the readers: vm_stat and /proc/meminfo', () => {
    const vm = 'Mach Virtual Memory Statistics: (page size of 16384 bytes)\nPages free:                               1000.\nPages active:                            5000.\nPages inactive:                           2000.\nPages speculative:                         500.\nPages wired down:                         3000.\n'
    expect(availableFromVmStat(vm)).toBe(3500 * 16384)
    expect(availableFromVmStat('nothing here')).toBeNull()
    expect(availableFromMeminfo('MemTotal:       16000000 kB\nMemFree:         1000000 kB\nMemAvailable:    8000000 kB\n')).toBe(8000000 * 1024)
    expect(availableFromMeminfo('MemTotal: 1 kB\n')).toBeNull()
  })
  test('the page\'s words', async () => {
    const { atOnceOf, autoWords, shareOf } = await import('../src/ui/local-jobs-words.ts')
    expect(autoWords({ memoryPct: 80, cpuPct: 80, room: 2 })).toBe('Auto: up to 80% memory, 80% CPU (room for 2 now)')
    expect(autoWords({ memoryPct: 80, cpuPct: 70, room: null })).toContain('one at a time')
    expect(autoWords({ memoryPct: 80, cpuPct: 80, maxAtOnce: 16, room: 2 })).toBe('Auto: up to 80% memory, 80% CPU (room for 2 now)')
    expect(autoWords({ memoryPct: 80, cpuPct: 80, maxAtOnce: 4, room: 2 })).toBe('Auto: at most 4 at once, up to 80% memory, 80% CPU (room for 2 now)')
    expect([atOnceOf('4'), atOnceOf('0'), atOnceOf('17'), atOnceOf('2.5'), atOnceOf('')]).toEqual([4, null, null, null, null])
    expect(shareOf('75')).toBe(75)
    for (const bad of ['', '5', '96', '7.5', 'x']) expect(shareOf(bad)).toBeNull()
  })
})

describe('Auto: CPU measured, not the load average', () => {
  const share = { memoryPct: 80, cpuPct: 80 }
  // Two samples, as `top -l 2 -n 0` prints them: the first covers no interval, the second is the real one.
  const TOP = [
    'Processes: 812 total, 4 running, 808 sleeping, 4120 threads',
    '2026/12/17 16:40:01',
    'Load Avg: 18.90, 20.10, 17.50',
    'CPU usage: 12.50% user, 8.25% sys, 79.25% idle',
    'SharedLibs: 700M resident, 120M data, 80M linkedit.',
    '',
    'Processes: 812 total, 3 running, 809 sleeping, 4118 threads',
    '2026/12/17 16:40:03',
    'Load Avg: 18.90, 20.10, 17.50',
    'CPU usage: 21.10% user, 10.40% sys, 68.50% idle',
    'SharedLibs: 700M resident, 120M data, 80M linkedit.',
  ].join('\n')

  test('macOS top: the last sample\'s idle share', () => {
    expect(cpuBusyFromTop(TOP)).toBeCloseTo(0.315, 5)
    expect(cpuBusyFromTop('CPU usage: 0.0% user, 0.0% sys, 100.0% idle')).toBe(0)
    expect(cpuBusyFromTop('')).toBeNull()
    expect(cpuBusyFromTop('Load Avg: 3.1, 2.0, 1.0')).toBeNull()
  })

  test('Linux /proc/stat: busy share between two readings (idle and iowait count as idle)', () => {
    const a = cpuTimesFromProcStat('cpu  1000 0 500 8000 500 0 0 0 0 0\ncpu0 500 0 250 4000 250 0 0 0 0 0\nintr 1')
    const b = cpuTimesFromProcStat('cpu  1600 0 800 8300 600 0 0 0 0 0\ncpu0 800 0 400 4150 300 0 0 0 0 0\nintr 2')
    expect(a).toEqual({ idle: 8500, total: 10000 })
    expect(b).toEqual({ idle: 8900, total: 11300 })
    // 1300 ticks passed, 400 of them idle: 69% busy.
    expect(cpuBusyBetween(a!, b!)).toBeCloseTo(900 / 1300, 5)
    expect(cpuBusyBetween(a!, a!)).toBeNull()
    expect(cpuTimesFromProcStat('intr 1')).toBeNull()
    expect(cpuTimesFromProcStat('cpu  x y z')).toBeNull()
  })

  test('a Mac with load 18.9 on 10 cores but 31% CPU in use has room; the load average is only the fallback', () => {
    const mac: MachineSample = { totalMemBytes: 64 * GB, availableMemBytes: 40 * GB, cores: 10, load1: 18.9, cpuBusy: 0.315 }
    // 80% of 10 cores is 8; 3.15 in use: room for 4 more by CPU.
    expect(autoRoom(mac, share, { running: 3 })).toEqual({ room: 4, why: null })
    // Without a measurement the load decides, as before: no room.
    const { cpuBusy: _c, ...unmeasured } = mac
    expect(autoRoom(unmeasured, share, { running: 3 }).why).toContain('CPU: load 18.9 on 10 cores')
  })

  test('measured CPU over the share still holds, and says so in per cent', () => {
    const busy: MachineSample = { totalMemBytes: 64 * GB, availableMemBytes: 40 * GB, cores: 10, load1: 4, cpuBusy: 0.75 }
    const r = autoRoom(busy, share, { running: 2 })
    expect(r.room).toBe(0)
    expect(r.why).toBe('waiting for room on this computer (CPU: 75% in use on 10 cores, and one more job would pass 80%)')
    expect(autoRoom(busy, share, { running: 2, where: 'demo-host' }).why).toContain('waiting for room on demo-host (')
  })
})

describe('this computer switched off while the runner works', () => {
  test('its running job goes on to its end, and a waiting one starts only when it is on again', async () => {
    const t = await setup()
    const release = join(t.scratch, 'release')
    await writeFile(join(t.scratch, 'fake-claude'), `#!/bin/bash
cat > /dev/null
echo '{"type":"system","subtype":"init","mcp_servers":[{"name":"job","status":"connected"}],"plugins":[],"tools":["Bash","mcp__job__ask"],"skills":[],"slash_commands":[],"agents":[],"sandbox_enabled":true,"permissionMode":"dontAsk","apiKeySource":"ANTHROPIC_API_KEY","claude_code_version":"2.1.341"}'
while [ ! -f ${JSON.stringify(release)} ]; do sleep 0.05; done
echo '{"type":"result","subtype":"success","is_error":false,"result":"Done."}'
`)
    const owner = { access: 'full', via: 'session', signIn: true } as const
    const post = async (path: string, body: object) => {
      const req = new Request(`http://x${path}`, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } })
      return (await jobRoutes(req, new URL(req.url), owner, { seeyouraiHome: t.home, jobs: t.jobs, identify: async () => null, localJobs: t.runner, log: () => {} }))!
    }
    await t.runner.startIfReady()
    const first = await t.jobs.create({ worker: LOCAL_WORKER, prompt: 'one' })
    if (!first.ok) throw new Error(first.error)
    await until(() => t.states.includes(`${first.job.id}:started`), 'the first job to start')
    expect(await (await post('/api/local-jobs', { enabled: false })).json()).toMatchObject({ enabled: false, off: true, stillRunning: 1 })
    const second = await t.jobs.create({ worker: LOCAL_WORKER, prompt: 'two' })
    if (!second.ok) throw new Error(second.error)
    expect(['claimed', 'running']).toContain((await t.jobs.get(first.job.id))!.status)
    await writeFile(release, '')
    await until(async () => (await t.jobs.get(first.job.id))?.status === 'done', 'the first job to finish')
    expect((await t.jobs.get(second.job.id))!.status).toBe('queued')
    await post('/api/local-jobs', { enabled: true })
    await until(async () => (await t.jobs.get(second.job.id))?.status === 'done', 'the second job to run')
    await t.runner.stop()
  })
})
