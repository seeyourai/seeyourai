// A job whose repo's own job.json needs a setup step (known only on the worker) and that landed on a computer that cannot run one
// is placed again, once, where it can. Invented names, temp homes, no network, no ports.
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authDir } from '../src/access/auth-store.ts'
import { createJobService } from '../src/workers/job-files.ts'
import { jobRoutes } from '../src/workers/job-routes.ts'
import { refusedSetup } from '../src/workers/job-setup-move.ts'
import { OLD_SETUP_REFUSAL, SETUP_REFUSAL } from '../src/workers/setup-platform.ts'
import { consumeInvite, createInvite } from '../src/workers/worker-tokens.ts'
import { newWorkerKeys } from '../src/workers/worker-trust.ts'

const temps: string[] = []
afterAll(async () => { for (const d of temps) await rm(d, { recursive: true, force: true }) })
const owner = { access: 'full', via: 'session', signIn: true, scope: 'owner' } as const
const refusal = { status: 'failed', reason: `setup not run: ${SETUP_REFUSAL}`, result: 'The agent did not start.', exitCode: null }

async function setup(o: { platforms: Record<string, string>; localPlatform?: string; by?: object }) {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'syai-setupmove-')))
  temps.push(home)
  const aDir = authDir(home)
  for (const name of Object.keys(o.platforms)) {
    const inv = await createInvite(aDir, name, Date.now())
    if (!inv.ok) throw new Error(inv.error)
    const en = await consumeInvite(aDir, inv.token, { nodeId: name, publicKey: newWorkerKeys().publicKey }, Date.now())
    if (!en.ok) throw new Error(en.error)
  }
  const jobs = createJobService({ home, authDirPath: aDir, botDir: async () => null, localEnabled: async () => true })
  const cachedInfo = async (name: string) => ({ info: { harnesses: { claude: true, antigravity: false, grok: false, codex: false, ollama: false }, os: { platform: o.platforms[name] } }, lastSeen: Date.now(), connected: true })
  const call = async (method: string, path: string, body: object | undefined, ctx: object, headers?: Record<string, string>) => {
    const req = new Request(`http://x${path}`, { method, headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined })
    const r = (await jobRoutes(req, new URL(req.url), ctx, { seeyouraiHome: home, jobs, identify: async () => null, fromJob: async () => false, localBrowser: async () => false, localPlatform: () => o.localPlatform ?? 'linux', workerCommands: { touchWorker: () => {}, cachedInfo } as never }))!
    return { status: r.status, body: (await r.json()) as Record<string, unknown> }
  }
  const feats = { package: true, packageV2: true, tools: true, sdk: true, instance: true, steer: true, web: true }
  /** Start a job (on: named or not), let `worker` claim it, and have it end with the setup refusal. */
  const run = async (start: object, worker: string, body: object = refusal) => {
    const made = await call('POST', '/api/jobs', { prompt: 'x', repo: 'https://example.com/demo.git', ...start }, o.by ?? owner)
    const id = (made.body.job as { id: string }).id
    const got = await jobs.claimNext(worker, 0, 1, feats)
    expect(got?.job.id).toBe(id)
    const fin = await call('POST', `/api/worker/jobs/${id}/finish`, body, { access: 'full', via: 'worker', worker: { name: worker, tokenHash: 'demo-enrollment' } }, { 'x-job-key': got!.jobKey })
    return { id, fin, key: got!.jobKey }
  }
  return { jobs, call, run, feats }
}

describe('a setup refusal moves a placed job, once', () => {
  test('the refusal is read from this version and from an older worker', () => {
    expect(refusedSetup({ status: 'failed', reason: `setup not run: ${SETUP_REFUSAL}: it needs /usr/bin/socat` })).toBe(true)
    expect(refusedSetup({ status: 'failed', reason: `setup not run: ${OLD_SETUP_REFUSAL}` })).toBe(true)
    expect(refusedSetup({ status: 'failed', reason: 'setup exited 1' })).toBe(false)
  })

  test('refused on Linux: queued on the macOS worker, the log says why, the job is not ended', async () => {
    const t = await setup({ platforms: { 'demo-linux': 'linux', 'demo-mac': 'darwin' } })
    const { id, fin } = await t.run({}, 'demo-linux')
    expect(fin.status).toBe(200)
    expect(fin.body.status).toBe('queued')
    const j = await t.jobs.get(id)
    expect([j?.status, j?.worker, j?.moved?.from]).toEqual(['queued', 'demo-mac', 'demo-linux'])
    expect(j?.placed).toContain('demo-mac')
    const ev = await t.jobs.events(id, 0)
    expect(ev?.events.map(e => ('text' in e ? e.text : '')).join('\n')).toContain("Moved from demo-linux: its sandbox cannot run this repo's setup step yet")
    // The macOS worker takes it like any queued job.
    expect((await t.jobs.claimNext('demo-mac', 0, 1, t.feats))?.job.id).toBe(id)
  })

  test('refused again after the move: it ends failed, never moves a second time', async () => {
    const t = await setup({ platforms: { 'demo-linux': 'linux', 'demo-mac': 'darwin', 'demo-other': 'darwin' } })
    const { id, key } = await t.run({}, 'demo-linux')
    expect(key).toBeTruthy()
    const second = await t.jobs.claimNext('demo-mac', 0, 1, t.feats)
    const fin = await t.call('POST', `/api/worker/jobs/${id}/finish`, refusal, { access: 'full', via: 'worker', worker: { name: 'demo-mac', tokenHash: 'demo-enrollment' } }, { 'x-job-key': second!.jobKey })
    expect(fin.body.status).toBe('failed')
    const j = await t.jobs.get(id)
    expect([j?.status, j?.worker]).toEqual(['failed', 'demo-mac'])
  })

  test('to this computer only if whoever started it could have run it here', async () => {
    const platforms = { 'demo-linux': 'linux' }
    const mine = await setup({ platforms, localPlatform: 'darwin' })
    const moved = await mine.run({}, 'demo-linux')
    expect((await mine.jobs.get(moved.id))?.worker).toBe('this-computer')
    const theirs = await setup({ platforms, localPlatform: 'darwin', by: { access: 'full', via: 'loopback' } })
    const { id, fin } = await theirs.run({}, 'demo-linux')
    expect(fin.body.status).toBe('failed')
    expect((await theirs.jobs.get(id))?.worker).toBe('demo-linux')
  })

  test('named with --on: not moved, it fails as before', async () => {
    const t = await setup({ platforms: { 'demo-linux': 'linux', 'demo-mac': 'darwin' } })
    const { id, fin } = await t.run({ on: 'demo-linux' }, 'demo-linux')
    expect(fin.body.status).toBe('failed')
    const j = await t.jobs.get(id)
    expect([j?.status, j?.worker, j?.moved]).toEqual(['failed', 'demo-linux', undefined])
    expect(j?.reason).toContain('setup not run')
  })

  test('no computer left that can run setup: the job fails and says so', async () => {
    const t = await setup({ platforms: { 'demo-linux': 'linux', 'demo-other': 'freebsd' }, localPlatform: 'freebsd' })
    const { id, fin } = await t.run({}, 'demo-linux')
    expect(fin.body.status).toBe('failed')
    const j = await t.jobs.get(id)
    expect(j?.status).toBe('failed')
    expect(j?.reason).toContain('no other computer can run it')
    expect(j?.reason).toContain("its sandbox cannot run this repo's setup step yet")
  })

  test('another kind of failure is not a move', async () => {
    const t = await setup({ platforms: { 'demo-linux': 'linux', 'demo-mac': 'darwin' } })
    const { fin } = await t.run({}, 'demo-linux', { status: 'failed', reason: 'setup not run: no sandbox', exitCode: null })
    expect(fin.body.status).toBe('failed')
  })
})

describe('the refusal check', () => {
  test('only a failed end that carries the sandbox refusal', () => {
    expect(refusedSetup(refusal)).toBe(true)
    expect(refusedSetup({ ...refusal, status: 'done' })).toBe(false)
    expect(refusedSetup({ status: 'failed', reason: 'timed out' })).toBe(false)
  })
})
