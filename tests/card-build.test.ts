// A card that says what to build: the labels repo:, ref: and model: (workers/card-build.ts), read by the queue, Run now and
// `job run --card` alike. And what a label may never do: an agent can write it, so its job stays at the agent's own level.
// Temp homes, a real job service, nothing sent, no worker, no network.

import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authDir } from '../src/access/auth-store.ts'
import { changeBoard, loadBoard } from '../src/board/store.ts'
import type { AiSetup } from '../src/ai-setup/types.ts'
import { buildWords } from '../src/ui/run-now.ts'
import { saveAllowedHosts } from '../src/workers/allow-hosts.ts'
import { cardBuild } from '../src/workers/card-build.ts'
import { runJobCli } from '../src/workers/job-cli.ts'
import { createJobService } from '../src/workers/job-files.ts'
import { jobRoutes } from '../src/workers/job-routes.ts'
import { startQueuedJob } from '../src/workers/job-start.ts'
import type { Job } from '../src/workers/job-store.ts'
import { LOCAL_WORKER, saveLocalJobs } from '../src/workers/local-jobs.ts'
import { weekUsedOf } from '../src/workers/placement-signals.ts'
import { parseQueueOptions } from '../src/workers/work-queue.ts'
import { localWorkQueue } from '../src/commands/web-routes.ts'
import { saveTrustedComputers } from '../src/workers/trusted-computers.ts'
import { consumeInvite, createInvite } from '../src/workers/worker-tokens.ts'
import { newWorkerKeys } from '../src/workers/worker-trust.ts'

const temps: string[] = []
afterAll(async () => { for (const d of temps) await rm(d, { recursive: true, force: true }) })

const REPO = 'https://github.com/example-org/demo-app'
const owner = { access: 'full', via: 'session', scope: 'owner', signIn: true } as const
const agent = { access: 'full', via: 'loopback' } as const
const grant = { queue: 'q-1', apiKey: false }

async function setup(labels: string[], o: { trusted?: boolean; worker?: boolean } = {}) {
  const home = await mkdtemp(join(tmpdir(), 'syai-cardbuild-'))
  temps.push(home)
  const botDir = join(home, 'brains', 'helperbot')
  await mkdir(botDir, { recursive: true })
  await mkdir(join(home, 'bots'), { recursive: true })
  await writeFile(join(botDir, 'CLAUDE.md'), '# helperbot\n')
  await writeFile(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${botDir}\nBOT_CMD=true\n`)
  await changeBoard(botDir, { action: 'add', title: 'Fix the call button', labels: ['ready', ...labels] }, new Date())
  const card = (await loadBoard(botDir, 'helperbot')).tasks[0]!.id
  await saveLocalJobs(home, { enabled: true })
  if (o.trusted) await saveTrustedComputers(home, [LOCAL_WORKER])
  if (o.worker) {
    const invite = await createInvite(authDir(home), 'demo-linux', Date.now())
    if (!invite.ok) throw new Error(invite.error)
    const got = await consumeInvite(authDir(home), invite.token, { nodeId: 'demo-linux', publicKey: newWorkerKeys().publicKey }, Date.now())
    if (!got.ok) throw new Error(got.error)
  }
  const jobs = createJobService({ home, authDirPath: authDir(home), botDir: async b => (b === 'helperbot' ? botDir : null), localEnabled: async () => true, log: () => {} })
  const opts = { botsDir: join(home, 'bots'), seeyouraiHome: home, jobs, identify: async () => null } as never
  const post = async (path: string, body: object, ctx: object = owner) => {
    const req = new Request(`http://x${path}`, { method: 'POST', body: JSON.stringify({ bot: 'helperbot', card, ...body }), headers: { 'content-type': 'application/json' } })
    const res = (await jobRoutes(req, new URL(req.url), ctx as never, opts))!
    const b = await res.json() as { job?: Job; error?: string; why?: string }
    return { status: res.status, ...b }
  }
  return { home, botDir, card, jobs, opts, post, queue: () => startQueuedJob(opts, 'helperbot', card, grant) }
}

describe('what the labels say', () => {
  const read = (labels: string[], said: object = {}) => cardBuild({ labels }, said)
  test('owner/name is a GitHub repo, an https URL is itself; ref and model go as they are', () => {
    expect(read(['ready', 'repo:example-org/demo-app', 'ref:feature/Call-2', 'model:opus'])).toEqual({ ok: true, repo: REPO, ref: 'feature/Call-2', model: 'opus' })
    expect(read(['Repo: https://git.example.com/team/demo.git'])).toEqual({ ok: true, repo: 'https://git.example.com/team/demo.git' })
    expect(read(['ready', 'tier:small'])).toEqual({ ok: true })
  })
  test('a bad label is refused in words, naming it', () => {
    for (const [labels, words] of [
      [['repo:'], /repo: label is empty/],
      [['repo:demo-app'], /'repo:demo-app'.*https.*owner\/name/],
      [['repo:../demo-app'], /'repo:\.\.\/demo-app'/],
      [['repo:example-org/..'], /'repo:example-org\/\.\.'/],
      [['repo:http://git.example.com/a/b'], /https/],
      [['repo:file:///etc'], /https/],
      [['repo:/srv/demo'], /https/],
      [['repo:https://git.example.com/a b'], /repo URL/],
      [['repo:example-org/demo-app', 'repo:example-org/other'], /more than one repo: label/],
      [['ref:main'], /ref: label and no repo: label/],
      [['repo:example-org/demo-app', 'ref:--upload-pack=x'], /'ref:--upload-pack=x'/],
      [['repo:example-org/demo-app', 'ref:a..b'], /'ref:a\.\.b'/],
      [['model:--settings'], /'model:--settings'/],
    ] as [string[], RegExp][]) {
      const r = read(labels)
      expect([labels, r.ok]).toEqual([labels, false])
      if (!r.ok) expect(r.error).toMatch(words)
    }
  })
  test('a sign-in in the URL is refused, and the refusal does not repeat it', () => {
    const r = read(['repo:https://demo:hunter2@git.example.com/a/b'])
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining('sign-in') })
    expect(JSON.stringify(r)).not.toContain('hunter2')
  })
  test('a sign-in the text hides, a ? and a # are refused, and nothing is repeated', () => {
    for (const [url, words] of [
      ['https:///demo@git.example.com/a/b', 'sign-in'],
      ['https:///demo:hunter2@git.example.com/a/b', 'sign-in'],
      ['https://git.example.com/a/b?token=hunter2', '? or #'],
      ['https://git.example.com/a/b#hunter2', '? or #'],
      ['https://git.example.com/a/b?', '? or #'],
    ]) {
      const r = read([`repo:${url}`])
      expect([url, r]).toEqual([url, { ok: false, error: expect.stringContaining(words!) }])
      expect(JSON.stringify(r)).not.toContain('hunter2')
    }
  })
  test('what the command says wins, and a label set aside is not looked at', () => {
    expect(read(['repo:example-org/demo-app', 'ref:next', 'model:opus'], { repo: 'https://git.example.com/a/b', tier: 'small' })).toEqual({ ok: true })
    expect(read(['repo:nonsense', 'model:-x'], { repo: 'https://git.example.com/a/b', harness: 'claude' })).toEqual({ ok: true })
    expect(read(['repo:example-org/demo-app', 'ref:next'], { ref: 'main' })).toEqual({ ok: true, repo: REPO })
  })
})

describe('the same for the queue, Run now and job run --card', () => {
  const labels = ['repo:example-org/demo-app', 'ref:next', 'model:opus']
  test('the job gets the repo, the ref and the model', async () => {
    const want = { repo: REPO, ref: 'next', model: 'opus' }
    const q = await setup(labels, { trusted: true })
    expect(await q.queue()).toMatchObject({ ok: true, job: { ...want, queue: 'q-1' } })
    const n = await setup(labels)
    expect(await n.post('/api/jobs/run-now', { shownBuild: want })).toMatchObject({ status: 201, job: want })
    const r = await setup(labels, { trusted: true })
    expect(await r.post('/api/jobs', { startedBy: 'helperbot' }, agent)).toMatchObject({ status: 201, job: { ...want, startedBy: 'helperbot' } })
  })
  test('what the command says wins over the labels', async () => {
    const t = await setup(labels)
    const { job } = await t.post('/api/jobs', { repo: 'https://git.example.com/a/b', tier: 'small' })
    expect(job).toMatchObject({ repo: 'https://git.example.com/a/b', tier: 'small', model: 'haiku' })
    expect(job!.ref).toBeUndefined()
  })
  test('model: wins over tier: when a card has both', async () => {
    const t = await setup(['tier:small', 'model:opus'])
    const r = await t.queue()
    expect(r).toMatchObject({ ok: true, job: { model: 'opus' } })
    expect((r as { job: Job }).job.tier).toBeUndefined()
  })
  test('a bad label starts nothing, and says why; the Run now box hears it before the press', async () => {
    const t = await setup(['repo:demo-app'])
    expect(await t.queue()).toMatchObject({ ok: false, error: expect.stringContaining("'repo:demo-app'") })
    expect(await t.post('/api/jobs/run-now', {})).toMatchObject({ status: 400 })
    expect(await t.post('/api/jobs/placement', {})).toMatchObject({ ok: false, why: expect.stringContaining("'repo:demo-app'") })
    expect(await t.jobs.list()).toEqual([])
  })
  test('Run now is refused when the card builds something else than the box showed, or the box showed nothing', async () => {
    const t = await setup(labels)
    const want = { repo: REPO, ref: 'next', model: 'opus' }
    for (const shownBuild of [undefined, {}, { ...want, repo: 'https://github.com/example-org/other' }, { ...want, ref: 'main' }, { repo: REPO, ref: 'next' }]) {
      expect([shownBuild, await t.post('/api/jobs/run-now', { shownBuild })]).toEqual([shownBuild, { status: 409, error: expect.stringContaining('changed since you looked') }])
    }
    expect(await t.jobs.list()).toEqual([])
    // A model chosen under Run with sets the model label aside, so the box shows none.
    expect(await t.post('/api/jobs/run-now', { model: 'haiku', shownBuild: { repo: REPO, ref: 'next' } })).toMatchObject({ status: 201, job: { repo: REPO, model: 'haiku' } })
    // The repo label taken off after the box showed it.
    const u = await setup([])
    expect(await u.post('/api/jobs/run-now', { shownBuild: { repo: REPO } })).toMatchObject({ status: 409 })
  })
  test('the box is told what the labels build, and says it', async () => {
    const t = await setup(labels)
    const terms = async (s: Awaited<ReturnType<typeof setup>>) => {
      const req = new Request(`http://x/api/jobs/terms?bot=helperbot&card=${s.card}`)
      return (await (await jobRoutes(req, new URL(req.url), owner as never, s.opts))!.json()) as { builds?: object }
    }
    expect((await terms(t)).builds).toEqual({ repo: REPO, ref: 'next', model: 'opus' })
    expect((await terms(await setup([]))).builds).toBeUndefined()
    expect(buildWords({ repo: REPO, ref: 'next', model: 'opus' })).toBe(`Builds ${REPO} at next, with model opus (the card's labels).`)
    expect(buildWords({ repo: REPO })).toBe(`Builds ${REPO} (the card's labels).`)
    expect(buildWords({ model: 'opus' })).toBe("Uses model opus (the card's label).")
    expect(buildWords({})).toBeNull()
  })
  test('a wrong label is said before the press even when the card names a computer', async () => {
    const t = await setup(['repo:demo-app', 'on:demo-linux'])
    expect(await t.post('/api/jobs/placement', {})).toMatchObject({ ok: false, why: expect.stringContaining("'repo:demo-app'") })
  })
  test('a misspelled tier: starts nothing, for the queue and Run now, unless a tier or model was chosen', async () => {
    const t = await setup(['tier:smal'])
    const words = "'tier:smal' names no level: use frontier, flagship, workhorse, small, local"
    expect(await t.queue()).toMatchObject({ ok: false, error: expect.stringContaining(words) })
    expect(await t.post('/api/jobs/run-now', {})).toMatchObject({ status: 400, error: expect.stringContaining(words) })
    expect(await t.jobs.list()).toEqual([])
    expect(await t.post('/api/jobs/run-now', { tier: 'small' })).toMatchObject({ status: 201, job: { tier: 'small' } })
  })
  test('the command line lets --ref go with a card that names the repo, and still wants one of them', async () => {
    const t = await setup([...labels, 'on:demo-linux'])
    const sent: Record<string, unknown>[] = []
    const out: string[] = []
    const d = {
      home: t.home, port: 1, cwd: '/', env: { BOT_NAME: 'helperbot', BOT_DIR: t.botDir }, write: (x: string) => { out.push(x) }, owner: async () => 'ours' as const,
      fetch: async (_: string, init?: RequestInit) => { sent.push(JSON.parse(String(init?.body))); return Response.json({ job: { id: 'j-abcdef1', worker: 'demo-linux', status: 'queued', createdAt: 1 } }, { status: 201 }) },
    }
    expect(await runJobCli(['run', '--card', t.card, '--ref', 'main', '--detach'], d)).toBe(0)
    expect(sent[0]).toMatchObject({ card: t.card, ref: 'main' })
    expect(await runJobCli(['run', '--ref', 'main', '--detach', 'hi'], d)).toBe(1)
    const u = await setup(['repo:example-org/demo-app', 'ref:next'])
    expect(await u.post('/api/jobs', { ref: 'main' })).toMatchObject({ status: 201, job: { repo: REPO, ref: 'main' } })
  })
})

describe('a label gives a job no more than its agent could start', () => {
  test('a queued card run here on the computer\'s trust stays tied to it, so it cannot move here once the trust is gone', async () => {
    const t = await setup(['repo:example-org/demo-app'], { trusted: true })
    expect((await t.queue()).ok).toBe(true)
    expect((await t.jobs.list())[0]).toMatchObject({ worker: LOCAL_WORKER, localOk: 'trusted' })
  })

  test('its job counts as the agent\'s own, not the owner\'s words: what it proposes waits for the owner', async () => {
    const q = await setup(['repo:example-org/demo-app'], { trusted: true })
    expect(await q.queue()).toMatchObject({ ok: true, job: { outside: 'agent' } })
    const n = await setup(['repo:example-org/demo-app'])
    expect(await n.post('/api/jobs/run-now', { shownBuild: { repo: REPO } })).toMatchObject({ job: { outside: 'agent' } })
    // With no such label nothing changes, and a repo the owner names is the owner's word.
    const p = await setup([])
    expect(((await p.queue()) as { job: Job }).job.outside).toBeUndefined()
    const w = await setup([])
    expect((await w.post('/api/jobs', { repo: REPO })).job!.outside).toBeUndefined()
  })
  test('a stricter label stays', async () => {
    const t = await setup(['repo:example-org/demo-app'])
    expect(await t.post('/api/jobs', { outside: 'mail' })).toMatchObject({ job: { outside: 'mail' } })
  })
  test('on this computer the queue takes it only where the agent may start jobs itself', async () => {
    const t = await setup(['repo:example-org/demo-app'])
    expect(await t.post('/api/jobs', { startedBy: 'helperbot', on: LOCAL_WORKER }, agent)).toMatchObject({ status: 403 })
    expect(await t.queue()).toMatchObject({ ok: false, error: expect.stringMatching(/trusted/) })
    expect(await t.jobs.list()).toEqual([])
    const named = await setup(['repo:example-org/demo-app', `on:${LOCAL_WORKER}`])
    expect(await named.queue()).toMatchObject({ ok: false, error: expect.stringMatching(/trusted/) })
    // Another computer: as with job run --on.
    const w = await setup(['repo:example-org/demo-app', 'on:demo-linux'], { worker: true })
    expect(await w.queue()).toMatchObject({ ok: true, job: { worker: 'demo-linux', repo: REPO } })
  })
  test('no web search and no unlisted host for a repo only a label named', async () => {
    const t = await setup(['repo:example-org/demo-app'], { trusted: true })
    await saveAllowedHosts(t.home, ['registry.example.com'])
    expect(await t.post('/api/jobs', { web: true })).toMatchObject({ status: 400, error: expect.stringContaining('--web needs --repo') })
    expect(await t.post('/api/jobs', { allowHosts: ['registry.example.com', 'other.example.com'] })).toMatchObject({ status: 400, error: expect.stringContaining('--allow-host other.example.com needs --repo') })
    expect(await t.jobs.list()).toEqual([])
    expect(await t.post('/api/jobs', { allowHosts: ['registry.example.com'] })).toMatchObject({ status: 201, job: { allowHosts: ['registry.example.com'] } })
    const named = await setup([])
    expect(await named.post('/api/jobs', { repo: REPO, web: true, allowHosts: ['other.example.com'] })).toMatchObject({ status: 201 })
  })
  test('no setup command for a repo only a label named, not even the owner\'s; no label gives one', async () => {
    const t = await setup(['repo:example-org/demo-app'], { trusted: true })
    expect(await t.post('/api/jobs', { setup: 'make' })).toMatchObject({ status: 400, error: expect.stringContaining('--setup needs --repo') })
    const l = await setup(['repo:example-org/demo-app', 'setup:make', 'web:true', 'allow-host:example.com', 'harness:codex'], { trusted: true })
    const { job } = await l.queue() as { job: Job }
    expect([job.setupRun, job.web, job.allowHosts, job.harness]).toEqual([undefined, undefined, undefined, undefined])
  })
})

describe('the board keeps such a label whole', () => {
  test('a long repo, ref or model label is not cut to another one; one that is too long is refused', async () => {
    const long = 'repo:https://github.com/example-organisation/a-rather-long-demo-repo-name'
    const t = await setup([long, `ref:${'feature-'.repeat(8)}x`])
    const labels = async () => (await loadBoard(t.botDir, 'helperbot')).tasks[0]!.labels
    expect(await labels()).toEqual(['ready', long, `ref:${'feature-'.repeat(8)}x`])
    await changeBoard(t.botDir, { action: 'edit', id: t.card, labels: [long, 'x'.repeat(60)] }, new Date())
    expect(await labels()).toEqual([long, 'x'.repeat(40)])
    expect(changeBoard(t.botDir, { action: 'edit', id: t.card, labels: [`repo:${'a'.repeat(400)}`] }, new Date())).rejects.toThrow(/too long/)
  })
})

test('the dashboard\'s own queue stops at the plan each worker reports, with the card\'s repo on the job', async () => {
  const t = await setup(['repo:example-org/demo-app', 'on:demo-linux'], { worker: true })
  const invite = await createInvite(authDir(t.home), 'demo-mac', Date.now())
  if (!invite.ok) throw new Error(invite.error)
  await consumeInvite(authDir(t.home), invite.token, { nodeId: 'demo-mac', publicKey: newWorkerKeys().publicKey }, Date.now())
  await changeBoard(t.botDir, { action: 'add', title: 'No plan left', labels: ['ready', 'on:demo-mac'] }, new Date())
  const used: Record<string, number> = { 'demo-linux': 20, 'demo-mac': 95 }
  const workerCommands = { cachedInfo: async (w: string) => ({ connected: true, lastSeen: Date.now(), info: { aiSetup: { computer: w, readAt: new Date().toISOString(), tools: [{ id: 'claude-code', installed: { version: null }, signedIn: 'unknown', models: [], usage: [{ group: '', window: '7-day', windowLabel: '7-day', pct: used[w], remainingPct: 100 - used[w]!, resetsAt: null }] }] } } }) } as never
  const q = localWorkQueue({ botsDir: join(t.home, 'bots'), seeyouraiHome: t.home, jobs: t.jobs, identify: async () => null, workerCommands })
  const p = parseQueueOptions({ window: 'now', slots: 3 }, 'helperbot')
  if (!p.ok) throw new Error(p.error)
  expect(await q.begin(p.options, { apiKey: false })).toMatchObject({ ok: true })
  await q.tick()
  expect((await t.jobs.list()).map(j => [j.worker, j.repo, j.outside])).toEqual([['demo-linux', REPO, 'agent']])
  // The run goes on while the job it started is open.
  expect(await q.status()).toMatchObject({ run: { state: 'working', skipped: [] }, plan: 20, plans: [{ computer: 'demo-linux', used: 20 }] })
})

describe('the weekly plan a computer reports', () => {
  const now = Date.parse('2026-12-12T23:00:00Z')
  const w = (pct: number, o: object = {}) => ({ group: '', window: '7-day', windowLabel: '7-day', pct, remainingPct: 100 - pct, resetsAt: '2026-12-15T00:00:00Z', ...o })
  const report = (usage: ReturnType<typeof w>[] | null, readAt = '2026-12-12T22:58:00Z'): AiSetup => ({ computer: 'demo-linux', readAt, tools: [{ id: 'claude-code', installed: { version: null }, signedIn: 'unknown', usage, models: [] }] })
  test('the week of its Claude account; not known when it says nothing, the reading is old, or the week began again', () => {
    expect(weekUsedOf(report([w(12, { window: '5-hour', windowLabel: '5-hour' }), w(99, { group: 'opus' }), w(71)]), now)).toBe(71)
    for (const s of [null, undefined, report(null), report([]), report([w(71)], '2026-12-12T20:00:00Z'), report([w(71)], ''), report([w(71, { resetsAt: '2026-12-12T22:59:00Z' })])]) expect(weekUsedOf(s, now)).toBeNull()
  })
})
