// JOBS ON THIS COMPUTER (lib/jobs/local-jobs.ts, commands/local-jobs.ts): the primary runs its own
// jobs with no second computer. What the tests prove:
//   - it is off until the owner turns it on, and only the owner (a signed-in session) can;
//   - off, a job "on this computer" is refused; the name can never be enrolled as a worker;
//   - on, a job runs through the SAME sandbox as a worker's: its own folder, no setting source, a short
//     environment, nothing of the home; events and the result land on the job, and on its card;
//   - cancel and timeout kill the whole process group; the cap on jobs at once holds;
//   - the run record names it "this computer"; turning it off ends the jobs still waiting.
// A fake `claude` prints stream-json; a temp home; no real claude, daemon or clock sleeps.

import { afterAll, describe, expect, test } from 'bun:test'
import { chmod, mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authDir, createSession, loadAuth, saveAuth } from '../src/lib/access/auth-store.ts'
import { changeBoard, loadBoard } from '../src/lib/bot/board.ts'
import { createJobService, type JobService } from '../src/lib/jobs/job-files.ts'
import { clampLocalMax, computerLabel, loadLocalJobs, LOCAL_WORKER, saveLocalJobs, MAX_LOCAL_JOBS } from '../src/lib/jobs/local-jobs.ts'
import { withRunRecord } from '../src/lib/jobs/job-store.ts'
import { createInvite } from '../src/lib/jobs/worker-tokens.ts'
import { SESSION_COOKIE } from '../src/commands/auth-routes.ts'
import { scopeAllows } from '../src/lib/access/scope-policy.ts'
import { localJobs } from '../src/commands/web-routes.ts'
import { runJobCli } from '../src/commands/job-cli.ts'
import { createLocalJobRunner, defaultGroupMembers } from '../src/commands/local-jobs.ts'
import { jobRoutes } from '../src/commands/job-routes.ts'
import { authSetPassword } from '../src/commands/auth.ts'
import { runWorkerCli } from '../src/commands/worker-cli.ts'
import { runsOf, runWhat } from '../src/ui/run-rows.ts'
import { setBoardsRoot } from '../src/lib/bot/board-spaces.ts'
import type { RunDeps } from '../src/commands/worker-agent.ts'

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

async function setup(max = 1, ollama?: RunDeps['ollama']) {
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
  const runner = createLocalJobRunner({
    home, jobs, waitS: 0, pause: yieldTurn, log: () => {}, botDirs: async () => [botDir],
    deps: {
      claudeBin: claude, userHome: scratch,
      env: { PATH: process.env.PATH, HOME: scratch, TELEGRAM_BOT_TOKEN: 'fake-telegram', SEEYOURAI_HOME: '/nowhere', GH_TOKEN: 'fake-gh', ANTHROPIC_API_KEY: 'fake-key', BOT_NAME: 'helperbot' },
      ollama,
      now: () => now,
      beat: fn => { beatFn = fn; return () => { beatFn = () => {} } },
      onState: s => { states.push(`${s.job}:${s.state}`) },
    },
  })
  await saveLocalJobs(home, { enabled: true, max })
  return { home, scratch, botDir, cardId, jobs, runner, states, now: () => now, beat: () => beatFn(), advance: (ms: number) => { now += ms } }
}

describe('the setting', () => {
  test('off by default; saved, clamped, and unreadable files mean off', async () => {
    const home = await temp('cfg')
    expect(await loadLocalJobs(home)).toEqual({ enabled: false, max: 1 })
    expect(await saveLocalJobs(home, { enabled: true, max: 99 })).toEqual({ enabled: true, max: MAX_LOCAL_JOBS })
    expect(await saveLocalJobs(home, { max: 2 })).toEqual({ enabled: true, max: 2 })
    expect(clampLocalMax(0)).toBe(1)
    expect(clampLocalMax('x')).toBe(1)
    await writeFile(join(home, 'local-jobs.json'), '{ not json')
    expect(await loadLocalJobs(home)).toEqual({ enabled: false, max: 1 })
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
    await saveLocalJobs(t.home, { enabled: false, max: 1 })
    const read = await call(t.runner, t.jobs, t.home, { access: 'full', via: 'loopback' }, 'GET')
    expect(await read.res.json()).toMatchObject({ enabled: false, max: 1, worker: LOCAL_WORKER, maxAllowed: MAX_LOCAL_JOBS, isOwner: false })
    // A bot on this machine (loopback), the bare network, another computer, a limited device: none may turn it on.
    for (const ctx of [{ access: 'full', via: 'loopback' }, { access: 'full', via: 'perimeter' }, { access: 'limited', via: 'session' }, { access: 'full', via: 'host' }]) {
      expect((await call(t.runner, t.jobs, t.home, ctx, 'POST', { enabled: true })).res.status).toBeGreaterThanOrEqual(403)
    }
    expect(await loadLocalJobs(t.home)).toEqual({ enabled: false, max: 1 })
    for (const bad of [{ enabled: 'yes' }, { max: 0 }, { max: 9 }, { max: 1.5 }]) {
      expect((await call(t.runner, t.jobs, t.home, owner, 'POST', bad)).res.status).toBe(400)
    }
    const on = await call(t.runner, t.jobs, t.home, owner, 'POST', { enabled: true, max: 2 })
    expect(await on.res.json()).toMatchObject({ enabled: true, max: 2, isOwner: true })
    expect(on.logs.join('')).toContain('LOCAL JOBS ON (up to 2 at once)')
    expect(await loadLocalJobs(t.home)).toEqual({ enabled: true, max: 2 })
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
    const runner = createLocalJobRunner({ home: link, jobs, waitS: 0, pause: yieldTurn, log: () => {}, botDirs: async () => [], deps: { claudeBin: join(t.scratch, 'fake-claude'), userHome: t.scratch, env: { PATH: process.env.PATH, HOME: t.scratch }, onState: s => { t.states.push(`${s.job}:${s.state}`) } } })
    await saveLocalJobs(link, { enabled: true, max: 1 })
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
    const t = await setup(1, { url: url + '/', async tags(endpoint) {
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
      expect(settings.sandbox.filesystem.allowWrite).toHaveLength(1)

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
    await saveLocalJobs(home, { enabled: true, max: 1 })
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
    expect(killed).toEqual([7000])
    expect(await readdir(join(t.home, 'local-jobs', 'pids'))).toEqual([])
    expect(await readdir(join(outside, 'j-cccccc'))).toEqual([])
  })

  test('the real group lookup (ps + lsof) finds a detached group leader and its folder', async () => {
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
    await saveLocalJobs(t.home, { enabled: false, max: 1 })
    const seen: { path: string; body?: string }[] = []
    let on = false
    const out: string[] = []
    const fetcher = async (url: string, init?: RequestInit) => {
      const path = new URL(url).pathname
      seen.push({ path, body: init?.body as string | undefined })
      if (path === '/auth/pin' || path === '/auth/password') return new Response('{}', { headers: { 'set-cookie': 'sya_session=abc; Path=/' } })
      if (path === '/auth/logout') return Response.json({})
      if (init?.body) on = JSON.parse(String(init.body)).enabled
      return Response.json({ enabled: on, max: 2, running: [] })
    }
    await authSetPassword('correct horse battery', { seeyouraiHome: t.home })
    const cli = (args: string[], env: Record<string, string> = {}) => runWorkerCli(args, {
      home: t.home, port: 4300, tailnet: { whois: async () => null, status: async () => ({ self: null as never, peers: [] }) },
      write: s => { out.push(s) }, fetch: fetcher, owner: async () => 'ours', env, terminal: { isTTY: true, ask: async () => 'correct horse battery' },
    })
    expect(await cli(['local', 'on', '--max', '2'])).toBe(0)
    expect(seen.find(s => s.path === '/api/local-jobs')?.body).toBe(JSON.stringify({ enabled: true, max: 2 }))
    expect(out.join('')).toContain('Jobs on this computer: ON, up to 2 at once')
    out.length = 0
    expect(await cli(['local', 'off'])).toBe(0)
    expect(out.join('')).toContain('OFF')
    expect(await cli(['local', 'on', '--max', '9'])).toBe(1)
    expect(await cli(['local', 'bogus'])).toBe(1)
    // A bot may not even try to change it...
    expect(await cli(['local', 'on'], { BOT_NAME: 'helperbot' })).toBe(1)
    expect(await cli(['local', 'off'], { BOT_NAME: 'helperbot' })).toBe(1)
    // ...but it can read it: no sign-in, no prompt, no daemon call.
    await saveLocalJobs(t.home, { enabled: true, max: 2 })
    out.length = 0
    seen.length = 0
    for (const args of [['local'], ['local', 'status']]) {
      expect(await cli(args, { BOT_NAME: 'helperbot' })).toBe(0)
    }
    expect(out.join('')).toContain('Jobs on this computer: ON, up to 2 at once')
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
    for (const a of ['-p', '--strict-mcp-config', '--no-session-persistence']) expect(seen).toContain(`ARG:${a}\n`)
    for (const v of ['TELEGRAM_', 'SEEYOURAI_', 'GH_TOKEN', 'ANTHROPIC_', 'BOT_NAME']) expect([v, seen.replace(/ENV:SEEYOURAI_JOB=j-[a-z0-9]+\n/, '').includes(`ENV:${v}`)]).toEqual([v, false])
    expect(seen).not.toContain('fake-')
    // Its folder and settings file are gone (only the job records stay in jobs/).
    expect((await readdir(join(t.home, 'jobs'))).filter(n => !n.startsWith('j-'))).toEqual([])
    expect((await readdir(join(t.home, 'jobs'))).filter(n => !n.endsWith('.json') && !n.endsWith('.jsonl'))).toEqual([])
    expect(await readdir(join(t.home, 'worker', 'run'))).toEqual([])
    expect(JSON.stringify((await loadBoard(t.botDir, 'helperbot')).tasks[0])).toContain('Reading the card')
    await t.runner.stop()
  }, 30_000)

  test('cancel kills the whole process group', async () => {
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
    t.advance(61_000)
    t.beat()
    await until(() => t.states.includes(`${made.job.id}:cleaned`), 'the job to end')
    expect(await t.jobs.get(made.job.id)).toMatchObject({ reason: expect.stringContaining('timed out') })
    await t.runner.stop()
  }, 30_000)

  test('at most `max` run at once; the rest wait their turn', async () => {
    const home = await temp('cap')
    await saveLocalJobs(home, { enabled: true, max: 1 })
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
    const idle = Promise.withResolvers<void>()
    const runner = createLocalJobRunner({
      home, jobs, waitS: 0, pause: () => idle.promise, botDirs: async () => [],
      runJob: async ({ id }, link) => {
        const run = runs.find(r => r.id === id)!
        run.started.resolve()
        await run.finish.promise
        await link.finish({ status: 'done', result: 'Done', exitCode: 0 })
        return 'ok'
      },
    })
    try {
      await runner.startIfReady()
      await a.started.promise
      expect(await jobs.get(b.id)).toMatchObject({ status: 'queued' })
      expect((await runner.status()).running).toEqual([a.id])

      await runner.configure({ max: 2 })
      await b.started.promise
      expect(await jobs.get(c.id)).toMatchObject({ status: 'queued' })
      expect((await runner.status()).running.sort()).toEqual([a.id, b.id].sort())

      a.finish.resolve()
      await c.started.promise
      expect(await jobs.get(a.id)).toMatchObject({ status: 'done' })
      expect((await runner.status()).running.sort()).toEqual([b.id, c.id].sort())
    } finally {
      const stopped = runner.stop()
      idle.resolve()
      for (const run of runs) run.finish.resolve()
      await stopped
    }
  })

  test('turning it off stops the runner and kills what is running', async () => {
    const t = await setup()
    await t.runner.startIfReady()
    const made = await t.jobs.create({ worker: LOCAL_WORKER, prompt: 'HANG until off' })
    if (!made.ok) throw new Error(made.error)
    await until(() => t.states.includes(`${made.job.id}:started`), 'the job to start')
    await t.runner.configure({ enabled: false })
    expect((await t.runner.status()).running).toEqual([])
    expect((await t.jobs.get(made.job.id))!.status).not.toBe('running')
  }, 30_000)
})
