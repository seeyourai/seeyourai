// CLAUDE CLOUD ACCOUNTS AS COMPUTERS (workers/cloud): the owner's routes, the limit and the switch the runner follows, what a waiting
// job says, the sessions to clear, and what the pages draw. A fake start call and a fake GitHub answer, a local bare repo as the
// remote. No network, no real home.

import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createElement as h, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { chmod, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtemp } from './tmp.ts'
import { authDir } from '../src/access/auth-store.ts'
import { execCapture } from '../src/lib/core/proc.ts'
import { cloudLabelsKey, computerLabel, onCloudLabels, setCloudLabels } from '../src/lib/core/local-worker.ts'
import { loadCloudAccounts } from '../src/workers/cloud/accounts.ts'
import { STARTS_PER_ACCOUNT_HOUR, STARTS_PER_ROUTINE_HOUR, startsFile } from '../src/workers/cloud/limits.ts'
import { createCloudRunner } from '../src/workers/cloud/runner.ts'
import { addToClear, loadToClear } from '../src/workers/cloud/to-clear.ts'
import { CLOUD_SET_UP, CLOUD_TEST_TASK, type CloudAccountRow, cloudJobsWords } from '../src/workers/cloud/view.ts'
import { createJobService } from '../src/workers/job-files.ts'
import { waitStateOf } from '../src/workers/job-route-kit.ts'
import { jobRoutes } from '../src/workers/job-routes.ts'
import { notTakenWords, waitingWords } from '../src/workers/job-wait-words.ts'
import { statusLine } from '../src/workers/job-words.ts'
import { runWorkerCli } from '../src/workers/worker-cli.ts'
import type { Job } from '../src/workers/job-store.ts'
import { awayLine } from '../src/ui/run-rows.ts'

/** The address of an invented session, put together so it does not read as a real one. */
const link = (n: number): string => ['https://claude.ai', 'code', `session_EXAMPLE${n}`].join('/')

setDefaultTimeout(60_000)

const temps: string[] = []
const temp = async (tag: string) => { const d = await mkdtemp(join(tmpdir(), `syai-cloudacc-${tag}-`)); temps.push(d); return d }
afterAll(async () => { setCloudLabels({}); for (const d of temps) await rm(d, { recursive: true, force: true }) })

const TOKEN = 'sk-ant-oat01-EXAMPLE0000000000000000000000000000000000'
const REPO = 'https://github.com/example/shop', OTHER = 'https://github.com/example/garden'
const ADDRESS = 'https://api.anthropic.com/v1/claude_code/routines/trig_EXAMPLE/fire'
const LABEL = 'you@example.com'

const OWNER = { access: 'full', via: 'session', scope: 'owner', signIn: true }
const NOT_OWNER: Record<string, object> = {
  'an agent or a program here': { access: 'full', via: 'loopback', signIn: true },
  'a Full device': { access: 'full', via: 'session', scope: 'full', signIn: true },
  'a member': { access: 'full', via: 'session', scope: 'member', person: 'p-example', signIn: true },
  'an agent session': { access: 'bot', via: 'session', signIn: true },
  'a worker': { access: 'worker', via: 'worker', signIn: true, worker: { name: 'demo-linux', tokenHash: 'x' } },
  'another computer': { access: 'full', via: 'host', signIn: true },
  'the network with sign-in off': { access: 'full', via: 'perimeter', signIn: false },
}

async function rig() {
  const home = await temp('home'), dir = authDir(home)
  const github = { private: true, protected: true }
  let now = 1_800_000_000_000, fired = 0
  /** true: the start call is answered with "too many", and no session starts. */
  const claude = { limited: false }
  const logs: string[] = [], answers: string[] = []
  const fetch = async (url: string): Promise<Response> => url.startsWith('https://api.github.com/')
    ? Response.json(url.includes('/branches/') ? { protected: github.protected } : { private: github.private, default_branch: 'main' })
    : claude.limited ? new Response('slow down', { status: 429, headers: { 'retry-after': '30' } }) : Response.json({ claude_code_session_id: `session_EXAMPLE${++fired}` })
  const log = (l: string) => { logs.push(l) }
  const service = () => createJobService({ home, authDirPath: dir, botDir: async () => null, now: () => now, log })
  let jobs = service()
  const opts = () => ({ seeyouraiHome: home, jobs, identify: async () => null, localJobs: { status: async () => ({ enabled: false, running: [], max: 1 }) } as never, now: () => now, log, fromJob: async () => false, fromInstance: async () => false, cloud: { fetch, githubToken: async () => null, signInEmails: async () => [LABEL] } })
  const call = async (ctx: object, path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST') => {
    const req = new Request(`http://127.0.0.1:4300${path}`, { method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) })
    const res = await jobRoutes(req, new URL(req.url), ctx as never, opts())
    const text = await res!.text()
    answers.push(text)
    return { status: res!.status, body: JSON.parse(text) as Record<string, any> }
  }
  const add = (more: object = {}, name = 'main') => call(OWNER, `/api/workers/cloud.${name}/routine`, { repo: REPO, address: ADDRESS, token: TOKEN, label: LABEL, model: 'opus', ...more })
  const rows = async (ctx: object = OWNER) => (await call(ctx, '/api/workers')).body.cloud as CloudAccountRow[]
  // A bare repo with one commit stands for GitHub.
  const gitHome = await temp('git'), bare = join(gitHome, 'shop.git'), seed = join(gitHome, 'seed')
  const env = { PATH: process.env.PATH!, HOME: gitHome, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 'helperbot', GIT_AUTHOR_EMAIL: 'helperbot@example.com', GIT_COMMITTER_NAME: 'helperbot', GIT_COMMITTER_EMAIL: 'helperbot@example.com' }
  await mkdir(seed)
  for (const args of [['init', '-q', '--bare', '-b', 'main', bare], ['init', '-q', '-b', 'main'], ['commit', '-q', '--allow-empty', '-m', 'first'], ['push', '-q', bare, 'main']]) {
    const r = await execCapture(['git', ...args], { cwd: seed, env })
    if (r.code !== 0) throw new Error(r.stderr)
  }
  const makeRunner = () => createCloudRunner({ home, jobs, fetch, remote: () => bare, githubToken: async () => null, names: async () => ['demo-host'], now: () => now, log })
  let runner = makeRunner()
  const make = async (prompt = 'Fix the cart total', repo = REPO) => {
    const m = await jobs.create({ worker: 'cloud.main', prompt, repo, asked: ['host'], timeoutSec: 7200 })
    if (!m.ok) throw new Error(m.error)
    now += 1000
    return m.job.id
  }
  return {
    home, dir, github, claude, logs, answers, call, add, rows, make, opts,
    tick: async () => { now += 20_000; await runner.tick() },
    advance: (ms: number) => { now += ms }, now: () => now, fired: () => fired,
    jobs: () => jobs,
    restart: () => { runner.stop(); jobs = service(); runner = makeRunner() },
    states: async () => (await jobs.list()).sort((a, b) => a.createdAt - b.createdAt).map(j => j.status),
  }
}
type Rig = Awaited<ReturnType<typeof rig>>
const setLimit = (r: Rig, maxAtOnce: unknown) => r.call(OWNER, '/api/workers/cloud.main/settings', { maxAtOnce })
const setRepo = (r: Rig, on: boolean, repo = REPO) => r.call(OWNER, '/api/workers/cloud.main/repo', { repo, on })

describe('the owner\'s routes', () => {
  test('nobody but the owner may change anything; whoever may read sees the row without its repos and sessions', async () => {
    const r = await rig()
    expect((await r.add()).status).toBe(200)
    await addToClear(r.home, [{ session: 'session_EXAMPLE9', account: 'main', job: 'j-0000000009', title: 'Tidy the shop', endedAt: 5 }])
    const before = await readFile(join(r.dir, 'cloud-accounts.json'), 'utf8')
    const changes: [string, object][] = [
      ['routine', { repo: OTHER, address: ADDRESS, token: TOKEN }], ['settings', { maxAtOnce: 9 }], ['settings', { label: 'x' }], ['repo', { repo: REPO, on: false }], ['cleared', { session: 'session_EXAMPLE9' }], ['remove', {}],
    ]
    for (const [who, ctx] of Object.entries(NOT_OWNER)) {
      for (const [path, body] of changes) expect((await r.call(ctx, `/api/workers/cloud.main/${path}`, body)).status, `${who}: ${path}`).toBe(403)
      const read = await r.call(ctx, '/api/workers')
      expect(JSON.stringify(read.body), who).not.toContain('example/shop')
      expect(JSON.stringify(read.body), who).not.toContain('session_EXAMPLE9')
      if (read.status === 200) expect(read.body.cloud, who).toEqual([{ name: 'cloud.main', label: LABEL, running: 0, waiting: 0, maxAtOnce: 5, repoCount: 1, toClearCount: 1 }])
    }
    expect(await readFile(join(r.dir, 'cloud-accounts.json'), 'utf8')).toBe(before)
    expect((await loadToClear(r.home)).length).toBe(1)
    // From inside a job, whoever it says it is.
    const req = new Request('http://127.0.0.1:4300/api/workers/cloud.main/remove', { method: 'POST', body: '{}' })
    expect((await jobRoutes(req, new URL(req.url), NOT_OWNER['an agent or a program here'] as never, { ...r.opts(), fromJob: async () => true }))!.status).toBe(403)
    expect((await r.call(OWNER, '/api/workers/cloud.main/remove')).status).toBe(405)
  })

  test('add, change and remove; the same refusals as the command, the unprotected branch only with a yes', async () => {
    const r = await rig()
    r.github.private = false
    expect(await r.add({ mainNotProtected: true })).toMatchObject({ status: 409, body: { error: expect.stringContaining('public') } })
    r.github.private = true
    r.github.protected = false
    const no = await r.add()
    expect(no).toMatchObject({ status: 409, body: { reason: 'branch-not-protected' } })
    expect(no.body.error).not.toContain('--main')
    expect(await r.rows()).toEqual([])
    expect((await r.add({ mainNotProtected: true })).status).toBe(200)
    r.github.protected = true
    expect((await r.add({ repo: OTHER, label: '', model: '' })).status).toBe(200)
    expect(await r.rows()).toEqual([{
      name: 'cloud.main', label: LABEL, running: 0, waiting: 0, maxAtOnce: 5, repoCount: 2, toClearCount: 0, toClear: [], credit: {},
      repos: [{ repo: REPO, model: 'opus', on: true, mainNotProtected: true }, { repo: OTHER, on: true }],
    }])
    expect(computerLabel('cloud.main')).toBe(`Claude cloud · ${LABEL}`)
    for (const bad of [-1, 21, 2.5, '3', null]) expect((await setLimit(r, bad)).status, String(bad)).toBe(400)
    // 0 switches the account off and keeps its number.
    expect((await setLimit(r, 0)).status).toBe(200)
    expect(await r.rows()).toMatchObject([{ off: true, maxAtOnce: 5 }])
    expect((await setLimit(r, 2)).status).toBe(200)
    expect((await setRepo(r, false, 'https://github.com/example/none')).status).toBe(404)
    expect((await r.call(OWNER, '/api/workers/cloud.none/settings', { maxAtOnce: 2 })).status).toBe(404)
    expect((await r.call(OWNER, '/api/workers/cloud.main/settings', { label: 'work plan' })).status).toBe(200)
    expect((await r.rows())[0]).toMatchObject({ label: 'work plan', maxAtOnce: 2 })
    expect((await r.call(OWNER, '/api/workers/cloud.main/settings', { label: '' })).status).toBe(200)
    expect((await r.rows())[0]!.label).toBe('main')
    expect((await stat(join(r.dir, 'cloud-accounts.json'))).mode & 0o777).toBe(0o600)
    // Changes that come together: none is lost.
    await Promise.all([setLimit(r, 7), setRepo(r, false), r.call(OWNER, '/api/workers/cloud.main/settings', { label: LABEL })])
    expect((await r.rows())[0]).toMatchObject({ label: LABEL, maxAtOnce: 7, repos: [{ on: false }, { on: true }] })
    // Removing ends what waits there.
    await setRepo(r, true)
    await r.make()
    expect((await r.call(OWNER, '/api/workers/cloud.main/remove', {})).status).toBe(200)
    expect(await r.rows()).toEqual([])
    expect(await r.states()).toEqual(['failed'])
  })

  test('the token is in no answer, error or log line, also when it is pasted into another box', async () => {
    const r = await rig()
    for (const more of [{ address: TOKEN }, { repo: TOKEN }, { model: TOKEN }, { label: TOKEN }, { token: `${TOKEN} x` }, { address: `${ADDRESS}?token=${TOKEN}` }]) expect((await r.add(more)).status, JSON.stringify(Object.keys(more))).toBe(409)
    expect((await r.call(OWNER, `/api/workers/cloud.${TOKEN}/routine`, { repo: REPO, address: ADDRESS, token: TOKEN })).status).toBe(400)
    expect((await r.add()).status).toBe(200)
    await r.make()
    await r.tick()
    await r.call(OWNER, '/api/jobs')
    await r.call(OWNER, '/api/jobs/overview')
    await r.rows()
    await setLimit(r, 3)
    expect((await loadCloudAccounts(r.dir))![0]!.routines[0]!.token).toBe(TOKEN)
    expect([...r.answers, ...r.logs].join('\n')).not.toContain(TOKEN)
    expect(r.answers.join('\n')).not.toContain('trig_EXAMPLE')
  })
})

describe('the limit and the switch', () => {
  test('the runner takes as many as the owner set, at the next look; a waiting job names its limit', async () => {
    const r = await rig()
    await r.add()
    await setLimit(r, 1)
    const first = await r.make(), second = await r.make('Paint the sign')
    await r.make('Count the plants')
    await r.tick()
    expect(await r.states()).toEqual(['running', 'queued', 'queued'])
    expect((await r.rows())[0]).toMatchObject({ running: 1, waiting: 2 })
    const waiting = (await r.call(OWNER, `/api/jobs/${second}`)).body.job as Job & { waitsFor: string }
    expect(waiting.waitsFor).toBe(`waits for a free place on Claude cloud · ${LABEL}: 1 of 1 job runs, the most set for it`)
    expect(awayLine(waiting as never, r.now())).toBe(`Waits for a free place on Claude cloud · ${LABEL}: 1 of 1 job runs, the most set for it`)
    expect(statusLine(waiting, { now: r.now() })).toContain('waits for a free place')
    // The Jobs page: how full it is, and the label its names are drawn with.
    const page = (await r.call(OWNER, '/api/jobs/overview')).body
    expect(page.running).toMatchObject([{ computer: { name: 'cloud.main', busy: 1, slots: 1 }, jobs: [{ id: first }] }])
    expect(page.cloudLabels).toEqual({ 'cloud.main': LABEL })
    await setLimit(r, 2)
    await r.tick()
    expect(await r.states()).toEqual(['running', 'running', 'queued'])
    // Lower than what runs: those go on, and nothing new starts.
    await setLimit(r, 1)
    await r.tick()
    expect(await r.states()).toEqual(['running', 'running', 'queued'])
  })

  test('a repo switched off: no new job, one that waits stays, one that runs goes on', async () => {
    const r = await rig()
    await r.add()
    const running = await r.make()
    await r.tick()
    await setRepo(r, false)
    const waits = await r.make('Paint the sign')
    await r.tick()
    await r.tick()
    expect(await r.states()).toEqual(['running', 'queued'])
    expect((await r.jobs().get(running))!.status).toBe('running')
    expect((await r.call(OWNER, `/api/jobs/${waits}`)).body.job.waitsFor).toContain('its repo is switched off on Claude cloud')
    const start = await r.call(OWNER, '/api/jobs', { on: 'cloud.main', repo: REPO, prompt: 'One more' })
    expect(start.status).toBe(400)
    expect(start.body.error).toContain('switched it off')
    // An agent that names a repo that is not there is not told which are.
    const agent = await r.call(NOT_OWNER['an agent or a program here']!, '/api/jobs', { on: 'cloud.main', repo: OTHER, prompt: 'One more', bot: 'helperbot' })
    expect(agent.status).toBe(400)
    expect(agent.body.error).toContain('switched on for this account')
    expect(agent.body.error).not.toContain('example/shop')
    await setRepo(r, true)
    await r.tick()
    expect(await r.states()).toEqual(['running', 'running'])
  })

  test('Claude\'s starts an hour are a limit of their own, for the repo or the account', async () => {
    const r = await rig()
    await r.add()
    await mkdir(join(r.home, 'cloud'), { recursive: true })
    const starts = (n: number, repo: string) => Array.from({ length: n }, () => ({ at: r.now(), account: 'main', repo }))
    const id = await r.make()
    const why = async () => (await r.call(OWNER, `/api/jobs/${id}`)).body.job.waitsFor as string | undefined
    expect(await why()).toBeUndefined()
    await writeFile(startsFile(r.home), JSON.stringify(starts(STARTS_PER_ROUTINE_HOUR, REPO)))
    expect(await why()).toContain('28 jobs an hour start for one repo')
    await r.tick()
    expect(await r.states()).toEqual(['queued'])
    await writeFile(startsFile(r.home), JSON.stringify(starts(STARTS_PER_ACCOUNT_HOUR, OTHER)))
    expect(await why()).toContain('95 jobs an hour start on')
    // What a job that nobody took ends with says it too.
    const state = await waitStateOf(r.opts(), 'cloud.main', 0, REPO)
    expect(notTakenWords(state)).toBe('had no room for it (Claude starts at most 95 an hour)')
    expect(waitingWords('cloud.main', await waitStateOf(r.opts(), 'cloud.main', 5, REPO), r.now())).toBe(`waiting for a free place on Claude cloud · ${LABEL} (all 5 taken)`)
  })
})

describe('the accounts file', () => {
  test('one from before labels and switches still loads, and is used', async () => {
    const r = await rig()
    await mkdir(r.dir, { recursive: true })
    await writeFile(join(r.dir, 'cloud-accounts.json'), JSON.stringify({ accounts: [{ name: 'main', maxAtOnce: 5, routines: [{ repo: REPO, address: ADDRESS, token: TOKEN, addedAt: 1 }] }] }))
    expect(await r.rows()).toMatchObject([{ name: 'cloud.main', label: 'main', maxAtOnce: 5, repos: [{ repo: REPO, on: true }], toClear: [] }])
    expect(computerLabel('cloud.main')).toBe('Claude cloud · main')
    await r.make()
    await r.tick()
    expect(await r.states()).toEqual(['running'])
  })
})

describe('sessions to clear', () => {
  test('listed once the job has ended, there after a restart, and gone when the owner says done', async () => {
    const r = await rig()
    await r.add()
    const id = await r.make('Fix the cart total\n\nMore words.')
    await r.tick()
    expect((await r.rows())[0]!.toClear).toEqual([])
    await r.jobs().cancel(id)
    r.restart()
    await r.tick()
    r.restart()
    const row = (await r.rows())[0]!
    expect(row.toClear).toMatchObject([{ session: 'session_EXAMPLE1', url: link(1), job: id, title: 'Fix the cart total', mayRun: true }])
    expect(row.toClearCount).toBe(1)
    expect((await r.call(OWNER, '/api/workers/cloud.main/cleared', { session: 'session_NONE' })).status).toBe(404)
    expect((await r.call(OWNER, '/api/workers/cloud.main/cleared', { session: 'session_EXAMPLE1' })).status).toBe(200)
    expect((await r.rows())[0]!.toClear).toEqual([])
    r.restart()
    await r.tick()
    expect(await loadToClear(r.home)).toEqual([])
  })

  test('a job that ended without its run, with nothing on its branch: its session is listed, once', async () => {
    const r = await rig()
    await r.add()
    const id = await r.make()
    await r.tick()
    expect((await r.call(OWNER, '/api/workers/cloud.main/remove', {})).status).toBe(200)
    expect(await r.states()).toEqual(['failed'])
    r.restart()
    await r.tick()
    await r.tick()
    expect(await loadToClear(r.home)).toMatchObject([{ session: 'session_EXAMPLE1', job: id, title: 'Fix the cart total', mayRun: true }])
    expect((await loadToClear(r.home))[0]!.notBack).toBeUndefined()
  })

  test('a job whose session claimed nothing leaves both its sessions; a damaged list is an empty one', async () => {
    const r = await rig()
    await r.add()
    await r.make()
    await r.tick()
    for (let i = 0; i < 34; i++) { r.advance(40_000); await r.tick() }
    expect(await r.states()).toEqual(['failed'])
    expect(r.fired()).toBe(2)
    expect((await loadToClear(r.home)).map(s => [s.session, s.mayRun]).sort()).toEqual([['session_EXAMPLE1', true], ['session_EXAMPLE2', true]])
    await writeFile(join(r.home, 'cloud', 'to-clear.json'), '{')
    expect(await loadToClear(r.home)).toEqual([])
  })
})

const accountsFile = (r: Rig) => join(r.dir, 'cloud-accounts.json')
const cli = (r: Rig) => {
  let out = ''
  return async (args: string[], env: NodeJS.ProcessEnv = {}) => {
    out = ''
    const code = await runWorkerCli(['cloud', ...args], { home: r.home, env, write: s => { out += s }, tailnet: { status: async () => null } as never, ownerCheck: async () => null, terminal: { isTTY: true, ask: async () => TOKEN } as never, githubToken: async () => null })
    return { code, out }
  }
}

describe('a file that cannot be read', () => {
  const damage: [string, (r: Rig) => Promise<void>][] = [
    ['cut short', async r => writeFile(accountsFile(r), (await readFile(accountsFile(r), 'utf8')).slice(0, 60))],
    ['empty', r => writeFile(accountsFile(r), '')],
    ['not a list', r => writeFile(accountsFile(r), '{"accounts":{}}')],
    // Root reads it whatever its mode says.
    ...(process.getuid?.() === 0 ? [] : [['not readable', (r: Rig) => chmod(accountsFile(r), 0o000)] as [string, (r: Rig) => Promise<void>]]),
  ]
  for (const [how, hurt] of damage) {
    test(`${how}: every change refuses and writes nothing, and the page and the command say so`, async () => {
      const r = await rig()
      await r.add()
      await r.add({}, 'spare')
      await hurt(r)
      const bytes = async () => { const mode = (await stat(accountsFile(r))).mode & 0o777; await chmod(accountsFile(r), 0o600); const text = await readFile(accountsFile(r), 'utf8'); await chmod(accountsFile(r), mode); return text }
      const before = await bytes()
      for (const res of [await r.add({}, 'third'), await setLimit(r, 2), await setRepo(r, false), await r.call(OWNER, '/api/workers/cloud.main/remove', {})]) {
        expect(res.status).toBe(409)
        expect(res.body.error).toContain('cloud-accounts.json cannot be read')
        expect(res.body.error).not.toContain(r.dir)
      }
      const page = (await r.call(OWNER, '/api/workers')).body
      expect(page.cloudUnreadable).toBe(true)
      expect(page.cloud).toBeUndefined()
      const run = cli(r)
      expect((await run(['list'])).out).toContain('cannot be read')
      expect((await run(['list'])).out).not.toContain('No Claude cloud accounts')
      for (const args of [['add', 'third', '--repo', REPO, '--address', ADDRESS], ['remove', 'main']]) {
        const got = await run(args)
        expect([got.code, got.out]).toEqual([1, expect.stringContaining('cloud-accounts.json cannot be read')])
      }
      const start = await r.call(OWNER, '/api/jobs', { on: 'cloud.main', repo: REPO, prompt: 'One more' })
      expect([start.status, start.body.error]).toEqual([503, expect.stringContaining('cannot be read')])
      expect(await bytes()).toBe(before)
    })
  }

  test('running and queued jobs wait: not ended, not called revoked, not started; they go on once it reads again', async () => {
    const r = await rig()
    await r.add()
    await setLimit(r, 1)
    const first = await r.make(), second = await r.make('Paint the sign')
    await r.tick()
    const good = await readFile(accountsFile(r), 'utf8')
    await writeFile(accountsFile(r), '{')
    for (let i = 0; i < 5; i++) { r.advance(40_000); await r.tick() }
    r.restart()
    // Longer than a job waits in the queue.
    r.advance(25 * 60 * 60_000 - 3_000_000)
    await r.jobs().sweepAll()
    expect((await r.jobs().get(second))!.status).toBe('queued')
    expect((await r.jobs().get(first))!.reason ?? '').not.toContain('revoked')
    expect((await r.call(OWNER, `/api/jobs/${second}`)).body.job.waitsFor).toContain('cannot be read')
    expect(r.fired()).toBe(1)
    await writeFile(accountsFile(r), good)
    await r.tick()
    expect((await r.jobs().get(second))!.reason ?? '').not.toContain('revoked')
  })

  for (const hours of [1, 7, 25]) {
    test(`a job that waited ${hours} h for it starts once it is mended`, async () => {
      const r = await rig()
      await r.add()
      const id = await r.make()
      const good = await readFile(accountsFile(r), 'utf8')
      await writeFile(accountsFile(r), '{')
      for (let h = 0; h < hours; h++) { r.advance(60 * 60_000); await r.jobs().sweepAll() }
      r.restart()
      await writeFile(accountsFile(r), good)
      await r.jobs().sweepAll()
      await r.tick()
      expect([(await r.jobs().get(id))!.status, r.fired()]).toEqual(['running', 1])
    })
  }

  test('mended, and still nobody takes it: its wait counts from then, and ends', async () => {
    const r = await rig()
    await r.add()
    const id = await r.make()
    const good = await readFile(accountsFile(r), 'utf8')
    await writeFile(accountsFile(r), '{')
    r.advance(25 * 60 * 60_000)
    await r.jobs().sweepAll()
    await writeFile(accountsFile(r), good)
    r.advance(2 * 60 * 60_000)
    await r.jobs().sweepAll()
    expect((await r.jobs().get(id))!.status).toBe('queued')
    r.advance(2 * 60 * 60_000)
    await r.jobs().sweepAll()
    expect(await r.jobs().get(id)).toMatchObject({ status: 'failed', reason: expect.stringContaining('no worker took it') })
  })

  test('the sessions to clear: a list that cannot be used is kept beside the new one, and the account goes on taking jobs', async () => {
    const r = await rig()
    await r.add()
    await setLimit(r, 1)
    const s = (n: number) => ({ account: 'main', session: `session_OLD${n}`, job: `j-00000${n}`, title: 'Paint the sign', endedAt: n }) as Parameters<typeof addToClear>[1][number]
    const folder = join(r.home, 'cloud'), list = join(folder, 'to-clear.json')
    const kept = async () => (await readdir(folder)).filter(f => f.startsWith('to-clear.unusable-')).sort()
    await addToClear(r.home, [s(1), s(2), s(3)])
    const whole = await readFile(list, 'utf8')
    if (process.getuid?.() === 0) await writeFile(list, whole.slice(0, 90)) // root reads it whatever its mode says
    else await chmod(list, 0o000)
    expect((await r.call(OWNER, '/api/workers/cloud.main/cleared', { session: 'session_OLD1' })).status).toBe(404)
    expect(await kept()).toEqual([])
    const first = await r.make()
    await r.tick()
    await r.jobs().cancel(first)
    await r.tick()
    const second = await r.make('Paint the sign')
    await r.tick()
    expect([(await r.jobs().get(first))!.status, (await r.jobs().get(second))!.status, r.fired()]).toEqual(['cancelled', 'running', 2])
    expect((await loadToClear(r.home)).map(x => x.session)).toEqual(['session_EXAMPLE1'])
    const [aside, ...more] = await kept()
    expect(more).toEqual([])
    if (process.getuid?.() !== 0) { await chmod(join(folder, aside!), 0o600); expect(await readFile(join(folder, aside!), 'utf8')).toBe(whole) }
    // Damaged: the same, and it is said once.
    await writeFile(list, '{"half')
    const said: string[] = []
    await addToClear(r.home, [s(5)], l => said.push(l))
    await addToClear(r.home, [s(4)], l => said.push(l))
    expect((await loadToClear(r.home)).map(x => x.session)).toEqual(['session_OLD5', 'session_OLD4'])
    expect((await kept()).length).toBe(2)
    expect(said).toEqual([expect.stringContaining('to-clear.unusable-')])
  })

  test('a job that may only wait half a minute is not ended by the mending either', async () => {
    const r = await rig()
    await r.add()
    const made = await r.jobs().create({ worker: 'cloud.main', prompt: 'Fix the cart total', repo: REPO, asked: ['host'], timeoutSec: 7200, queueTimeoutSec: 30 })
    if (!made.ok) throw new Error(made.error)
    const wait = made.job.queueTimeoutSec! * 1000
    const good = await readFile(accountsFile(r), 'utf8')
    await writeFile(accountsFile(r), '{')
    for (let i = 0; i < 8; i++) { r.advance(wait / 2); await r.jobs().sweepAll() }
    await writeFile(accountsFile(r), good)
    r.advance(wait / 3)
    await r.jobs().sweepAll()
    expect((await r.jobs().get(made.job.id))!.status).toBe('queued')
  })

  test('a running job is not ended by it', async () => {
    const r = await rig()
    await r.add()
    await r.make()
    await r.tick()
    await writeFile(accountsFile(r), '{')
    for (let i = 0; i < 5; i++) { r.advance(40_000); await r.tick() }
    await r.jobs().sweepAll()
    expect(await r.states()).toEqual(['running'])
  })

  test('an entry or routine that cannot be used is kept as it was, and shown as such', async () => {
    const r = await rig()
    await mkdir(r.dir, { recursive: true })
    const badRoutine = { repo: OTHER, address: ADDRESS, note: 'no token' }, badEntry = { name: 'spare', routines: 'none' }
    const good = { repo: REPO, address: ADDRESS, token: TOKEN, addedAt: 1, extra: 'kept' }
    await writeFile(accountsFile(r), JSON.stringify({ accounts: [{ name: 'main', maxAtOnce: 5, routines: [good, badRoutine] }, badEntry] }))
    expect((await setLimit(r, 2)).status).toBe(200)
    expect((await setRepo(r, false)).status).toBe(200)
    expect((await r.add({ repo: 'https://github.com/example/third' })).status).toBe(200)
    const kept = JSON.parse(await readFile(accountsFile(r), 'utf8')).accounts
    expect(kept[0].routines.slice(0, 2)).toEqual([{ ...good, off: true }, badRoutine])
    expect(kept[1]).toEqual(badEntry)
    const page = (await r.call(OWNER, '/api/workers')).body
    expect(page.cloud[0].unusableRepos).toEqual(['example/garden'])
    expect(page.cloudUnusable).toEqual(['the account spare'])
    const out = (await cli(r)(['list'])).out
    expect(out).toContain('example/garden  · cannot be used')
    expect(out).toContain('the account spare')
    // An account of that name is not made a second time.
    expect((await r.add({}, 'spare')).status).toBe(409)
  })
})

describe('what is typed', () => {
  const PLAIN = 'exampleplaintoken0000111122223333444455556666'

  test('a label or model that holds the token, and a name the token starts with, are refused and not logged', async () => {
    const r = await rig()
    for (const [name, more] of [['main', { label: `plan ${PLAIN}` }], ['main', { model: `x${PLAIN}` }], [PLAIN.slice(0, 30), {}], ['exampleplain', {}]] as const) {
      expect((await r.add({ token: PLAIN, ...more }, name)).status, `${name} ${Object.keys(more)}`).toBe(409)
    }
    expect(r.answers.join('\n')).not.toContain('exampleplain')
    expect(r.logs.join('\n')).not.toContain('exampleplain')
    expect((await r.add({ token: PLAIN })).status).toBe(200)
    expect((await r.call(OWNER, '/api/workers/cloud.main/settings', { label: `old ${PLAIN}` })).status).toBe(400)
    expect(r.logs.join('\n')).not.toContain('exampleplain')
  })

  test('adding a repo again keeps it switched off, and asks about its branch anew', async () => {
    const r = await rig()
    r.github.protected = false
    await r.add({ mainNotProtected: true })
    await setRepo(r, false)
    expect((await r.add()).status).toBe(409)
    r.github.protected = true
    expect((await r.add()).status).toBe(200)
    expect((await r.rows())[0]!.repos).toEqual([{ repo: REPO, model: 'opus', on: false }])
  })

  test('nothing that looks like a secret, or holds the token, is kept in the browser', async () => {
    const kept = new Map<string, string>()
    const before = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage')
    Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) } })
    try {
      const { cloudDraft } = await import(`../src/ui/${'cloud-draft.ts'}`)
      const draft = { name: 'main', label: LABEL, repo: TOKEN, address: `x${PLAIN}`, model: PLAIN }
      cloudDraft.set(undefined, draft, PLAIN)
      expect(cloudDraft.get(undefined)).toEqual({ name: 'main', label: LABEL })
      expect([...kept.values()].join()).not.toContain(PLAIN)
      expect([...kept.values()].join()).not.toContain(TOKEN)
      // One already there is not shown.
      kept.set('sya-add-cloud:', JSON.stringify({ label: LABEL, address: TOKEN }))
      expect(cloudDraft.get(undefined)).toEqual({ label: LABEL })
    } finally {
      if (before) Object.defineProperty(globalThis, 'sessionStorage', before)
      else delete (globalThis as { sessionStorage?: unknown }).sessionStorage
    }
  })
})

describe('a few taps', () => {
  test('only the owner is told the sign-ins of this computer', async () => {
    const r = await rig()
    expect((await r.call(OWNER, '/api/workers/cloud-sign-ins')).body).toEqual({ emails: [LABEL] })
    for (const [who, ctx] of Object.entries(NOT_OWNER)) {
      const res = await r.call(ctx, '/api/workers/cloud-sign-ins')
      expect(res.status, who).toBeGreaterThanOrEqual(401)
      expect(JSON.stringify(res.body), who).not.toContain(LABEL)
    }
  })

  test('the test job is an ordinary job the owner starts, and it starts on the account', async () => {
    const r = await rig()
    await r.add()
    const res = await r.call(OWNER, '/api/jobs', { on: 'cloud.main', repo: REPO, prompt: CLOUD_TEST_TASK })
    expect(res.status).toBe(201)
    expect(res.body.job).toMatchObject({ worker: 'cloud.main', repo: REPO })
    await r.tick()
    expect(r.fired()).toBe(1)
  })

  test('a pasted curl example gives the address, and the token only when it is a real one', async () => {
    const { fromPasted } = await import(`../src/ui/${'cloud-draft.ts'}`)
    const curl = (token: string) => `curl -X POST ${ADDRESS} \\\n  -H "Authorization: Bearer ${token}" \\\n  -d '{"text": "hello"}'`
    expect(fromPasted(curl(TOKEN.replace(/0/g, '7')))).toEqual({ address: ADDRESS, token: TOKEN.replace(/0/g, '7') })
    for (const stand of ['sk-ant-oat01-xxxxxxxxxxxxxxxxxxxxxxxxx', 'sk-ant-oat01-…', 'sk-ant-oat01-YOUR_TOKEN_GOES_RIGHT_HERE', 'sk-ant-oat01-abcdefghijklmnopqrstuvwxyz...', '$ROUTINE_TOKEN']) expect(fromPasted(curl(stand)), stand).toEqual({ address: ADDRESS })
    expect(fromPasted(ADDRESS)).toEqual({ address: ADDRESS })
    for (const no of [TOKEN, 'https://example.com/v1/claude_code/routines/trig_EXAMPLE/fire', '']) expect(fromPasted(no), no).toBeNull()
  })

  test('the address field: a new address replaces the old, and text without one is not kept', async () => {
    const { intoAddress } = await import(`../src/ui/${'cloud-draft.ts'}`)
    const NEW = ADDRESS.replace('/fire', '2/fire'), REAL = TOKEN.replace(/0/g, '7')
    const curl = (address: string) => `curl -X POST ${address} -H "Authorization: Bearer ${REAL}" -d '{}'`
    // A paste behind the address that is there, and one over it.
    expect(intoAddress(ADDRESS, ADDRESS + curl(NEW))).toEqual({ address: NEW, token: REAL, took: 'both' })
    expect(intoAddress(ADDRESS, curl(ADDRESS))).toEqual({ address: ADDRESS, token: REAL, took: 'both' })
    expect(intoAddress(ADDRESS, ADDRESS + NEW)).toEqual({ address: NEW })
    // No address in it: neither the token nor anything around it stays in a field that is shown.
    for (const junk of [REAL, `curl -H "Authorization: Bearer ${REAL}" https://example.com/x`, 'some-other-kind-of-token', `Bearer abc ${'k'.repeat(40)}`]) {
      expect(intoAddress('', junk), junk).toEqual({ address: '', took: 'none' })
      expect(intoAddress(ADDRESS, junk), junk).toEqual({ address: ADDRESS, took: 'none' })
    }
    // A token pasted into the middle of the address, and other text behind it.
    const at = ADDRESS.indexOf('/fire') - 3
    expect(intoAddress(ADDRESS, ADDRESS.slice(0, at) + REAL + ADDRESS.slice(at))).toEqual({ address: ADDRESS, took: 'none' })
    expect(intoAddress(ADDRESS, ADDRESS.slice(0, at) + 'k'.repeat(101) + ADDRESS.slice(at))).toEqual({ address: ADDRESS, took: 'none' })
    for (const tail of ['some-other-kind-of-token', '?token=some-other-kind']) {
      expect(intoAddress(ADDRESS, ADDRESS + tail).address, tail).toBe(ADDRESS)
      expect(intoAddress('', ADDRESS + tail).address, tail).toBe(ADDRESS)
    }
    // Typed letter by letter, and taken away again.
    let v = ''
    for (const c of ADDRESS) v = intoAddress(v, v + c).address
    expect(v).toBe(ADDRESS)
    while (v) v = intoAddress(v, v.slice(0, -1)).address
    expect(v).toBe('')
    // A line's end lost in a field: the token ran into the next word, so it is asked for.
    expect(intoAddress('', `TOKEN=${REAL}curl -X POST ${ADDRESS}`)).toEqual({ address: ADDRESS, took: 'address' })
    expect(intoAddress(ADDRESS, REAL + ADDRESS).token).toBeUndefined()
  })

  test('a short name is made from the email, and is not one that is taken', async () => {
    const { nameFromEmail } = await import(`../src/ui/${'cloud-draft.ts'}`)
    expect(nameFromEmail('Some.One+x@example.com', [])).toBe('some-one-x')
    expect(nameFromEmail(LABEL, ['you', 'you-2'])).toBe('you-3')
    expect(nameFromEmail(`${'a'.repeat(26)}.bcd@example.com`, [])).toBe('a'.repeat(26))
    for (const none of ['', 'a label', '@example.com']) expect(nameFromEmail(none, [])).toBe('')
  })
})

describe('a repo switched off before a start', () => {
  test('a job taken and not started waits, saying why, and starts when it is switched on', async () => {
    const r = await rig()
    await r.add()
    const id = await r.make()
    r.claude.limited = true
    await r.tick()
    await setRepo(r, false)
    r.claude.limited = false
    for (let i = 0; i < 5; i++) { r.advance(40_000); await r.tick() }
    expect(r.fired()).toBe(0)
    const said = JSON.stringify(await r.jobs().events(id, 0))
    expect(said.match(/switched off/g)?.length).toBe(1)
    expect(said).toContain('if that is within its time limit of')
    await setRepo(r, true)
    await r.tick()
    expect(r.fired()).toBe(1)
  })

  test('no second start either while it is off', async () => {
    const r = await rig()
    await r.add()
    await r.make()
    await r.tick()
    await setRepo(r, false)
    for (let i = 0; i < 30; i++) { r.advance(40_000); await r.tick() }
    expect([r.fired(), await r.states()]).toEqual([1, ['running']])
    await setRepo(r, true)
    for (let i = 0; i < 3; i++) { r.advance(40_000); await r.tick() }
    expect(r.fired()).toBe(2)
  })
})

describe('the command', () => {
  test('control characters in a title never reach the terminal', async () => {
    const r = await rig()
    await r.add()
    await addToClear(r.home, [{ session: 'session_EXAMPLE9', account: 'main', job: 'j-0000000009', title: 'Tidy\u001b[2J\u009b31m\rthe shop', endedAt: 5 }])
    const { out } = await cli(r)(['list'])
    expect(out).toContain('Tidy[2J31mthe shop')
    expect(out).not.toMatch(/[\u001b\u009b\r]/)
  })

  test('list says the label, the limit, what runs and the sessions to clear; an agent gets numbers only', async () => {
    const r = await rig()
    await r.add()
    await r.make()
    await r.tick()
    await setRepo(r, false)
    await addToClear(r.home, [{ session: 'session_EXAMPLE9', account: 'main', job: 'j-0000000009', title: 'Tidy the shop', endedAt: 5, notBack: { repo: REPO, branch: 'claude/sya-j-0000000009-1' } }])
    let out = ''
    const run = (args: string[], env: NodeJS.ProcessEnv = {}) => { out = ''; return runWorkerCli(['cloud', ...args], { home: r.home, env, write: s => { out += s }, tailnet: { status: async () => null } as never, ownerCheck: async () => null }) }
    expect(await run(['list'])).toBe(0)
    for (const s of ['cloud.main', LABEL, '1 of 5 jobs', '1 session to clear', REPO, 'opus', 'switched off', 'Tidy the shop', link(9), 'Its commits did not come back', `claude/sya-j-0000000009-1 of ${REPO}`, 'archive each on claude.ai']) expect(out).toContain(s)
    expect(out).not.toContain(TOKEN)
    expect(await run(['list'], { BOT_NAME: 'helperbot' })).toBe(0)
    expect(out).toContain('1 of 5 jobs')
    expect(out).toContain('1 repo')
    expect(out).not.toContain('example/shop')
    expect(out).not.toContain('session_EXAMPLE9')
  })
})

describe('the pages', () => {
  const ui = (f: string) => import(`../src/ui/${f}`)
  const account: CloudAccountRow = { name: 'cloud.main', label: LABEL, running: 2, waiting: 1, maxAtOnce: 5, repoCount: 1, toClearCount: 1, repos: [{ repo: REPO, model: 'opus', on: false }], toClear: [{ session: 'session_EXAMPLE9', url: link(9), job: 'j-0000000009', title: 'Tidy the shop', endedAt: 5, mayRun: true }, { session: 'session_EXAMPLE8', url: link(8), job: 'j-0000000008', title: 'Paint the sign', endedAt: 4, notBack: { repo: REPO, branch: 'claude/sya-j-0000000008-1' } }] }

  test('the card says what runs and what is to clear, and nothing a cloud account does not have', async () => {
    const { CloudCard, SessionsToClear } = (await ui('components/CloudAccounts.tsx')) as Record<string, (p: Record<string, unknown>) => ReactElement>
    setCloudLabels({ 'cloud.main': LABEL })
    const card = renderToStaticMarkup(h(CloudCard!, { account, isOwner: true, onChanged: () => {} }))
    for (const s of [`Claude cloud · ${LABEL}`, '2 of 5 jobs · 1 waiting', 'example/shop · opus · switched off', '1 session to clear', 'href="/machines/cloud.main"']) expect(card).toContain(s)
    expect(card.replace(/<[^>]*>/g, ' ')).not.toMatch(/CPU|RAM|memory|offline|online|version/i)
    const reader = renderToStaticMarkup(h(CloudCard!, { account: { ...account, repos: undefined, toClear: undefined }, isOwner: false, onChanged: () => {} }))
    expect(reader).toContain('Only the owner can change this')
    expect(reader).toContain('disabled')
    const list = renderToStaticMarkup(h(SessionsToClear!, { account, onChanged: () => {} }))
    for (const s of ['Archive each session on claude.ai', `href="${link(9)}"`, 'It may still be running', 'Its commits did not come back: look at the branch first.', `href="${REPO}/tree/claude/sya-j-0000000008-1"`, 'Done']) expect(list).toContain(s)
    // What was drawn before the labels were known is told when they change, and only then.
    let told = 0
    const stop = onCloudLabels(() => { told++ })
    const key = cloudLabelsKey()
    setCloudLabels({ 'cloud.main': 'another name' }); setCloudLabels({ 'cloud.main': 'another name' })
    stop()
    setCloudLabels({ 'cloud.main': LABEL })
    expect([told, cloudLabelsKey() === key]).toEqual([1, true])
    expect(cloudJobsWords({ running: 0, waiting: 0, maxAtOnce: 5 })).toBe('Nothing running')
  })

  test('the steps are the words of docs/WORKERS.md', async () => {
    const docs = (await readFile(join(import.meta.dir, '../docs/WORKERS.md'), 'utf8')).replace(/\s+/g, ' ')
    CLOUD_SET_UP.forEach((step, i) => expect(docs).toContain(`${i + 1}. ${step}`))
  })
})
