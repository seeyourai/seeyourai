// Two holes in jobs (SYA-332, SYA-373). Invented names, temp folders, no real processes.
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authDir } from '../src/lib/access/auth-store.ts'
import { createJobService } from '../src/lib/jobs/job-files.ts'
import { callerIsJob, callerKind, isOwnAddress, notePeerPort } from '../src/lib/jobs/job-caller.ts'
import { consumeInvite, createInvite } from '../src/lib/jobs/worker-tokens.ts'
import { newWorkerKeys } from '../src/lib/jobs/worker-trust.ts'
import { jobRoutes } from '../src/commands/job-routes.ts'

const temps: string[] = []
afterAll(async () => { for (const d of temps) await rm(d, { recursive: true, force: true }) })

const owner = { access: 'full', via: 'session', signIn: true, scope: 'owner' } as const
const noTerminal = { access: 'full', via: 'session', signIn: true, scope: 'chat' } as const
const full = { access: 'full', via: 'session', signIn: true, scope: 'full' } as const
const loopback = { access: 'full', via: 'loopback' } as const

async function setup() {
  const home = await mkdtemp(join(tmpdir(), 'syai-jobscope-'))
  temps.push(home)
  const aDir = authDir(home)
  const inv = await createInvite(aDir, 'demo-linux', Date.now())
  if (!inv.ok) throw new Error(inv.error)
  const en = await consumeInvite(aDir, inv.token, { nodeId: 'demo-linux', publicKey: newWorkerKeys().publicKey }, Date.now())
  if (!en.ok) throw new Error(en.error)
  const jobs = createJobService({ home, authDirPath: aDir, botDir: async () => null, localEnabled: async () => true })
  const post = async (path: string, body: object, ctx: object, fromJob = false) => {
    const req = new Request(`http://x${path}`, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } })
    return (await jobRoutes(req, new URL(req.url), ctx, { seeyouraiHome: home, jobs, identify: async () => null, fromJob: async () => fromJob }))!
  }
  return { home, post }
}

describe('SYA-332: a harness with no sandbox needs a Full session', () => {
  test('No Terminal + Codex on a worker is refused; Full and Owner are allowed; Claude stays open to No Terminal', async () => {
    const t = await setup()
    const job = { on: 'demo-linux', prompt: 'say hi', harness: 'codex' }
    expect((await t.post('/api/jobs', job, noTerminal)).status).toBe(403)
    for (const h of ['grok', 'antigravity']) expect((await t.post('/api/jobs', { ...job, harness: h }, noTerminal)).status).toBe(403)
    expect((await t.post('/api/jobs', job, full)).status).toBe(201)
    expect((await t.post('/api/jobs', job, owner)).status).toBe(201)
    expect((await t.post('/api/jobs', { ...job, harness: 'claude' }, noTerminal)).status).toBe(201)
  })
})

describe('SYA-373: a job never starts a job', () => {
  test('a request from inside a job is refused; the owner still starts one', async () => {
    const t = await setup()
    const body = { on: 'demo-linux', prompt: 'say hi' }
    const r = await t.post('/api/jobs', body, loopback, true)
    expect([r.status, ((await r.json()) as { reason?: string }).reason]).toEqual([403, 'from-job'])
    expect((await t.post('/api/workers', {}, loopback, true)).status).toBe(403)
    expect((await t.post('/api/jobs', body, loopback, false)).status).toBe(201)
    expect((await t.post('/api/jobs', body, owner, false)).status).toBe(201)
  })

  test('the process check: a caller whose parent chain is in a running job group is a job', async () => {
    const home = await mkdtemp(join(tmpdir(), 'syai-jobcaller-'))
    temps.push(home)
    await mkdir(join(home, 'local-jobs', 'pids'), { recursive: true })
    await writeFile(join(home, 'local-jobs', 'pids', 'job_a.pid'), '500\n')
    const procs: Record<number, { ppid: number; pgid: number }> = { 900: { ppid: 800, pgid: 900 }, 800: { ppid: 500, pgid: 500 }, 500: { ppid: 1, pgid: 500 }, 700: { ppid: 1, pgid: 700 } }
    const deps = (pid: number | null) => ({ pidOfPort: async () => pid, procInfo: async (p: number) => procs[p] ?? null })
    const req = () => { const r = new Request('http://x/api/jobs'); notePeerPort(r, 5555); return r }
    expect(await callerIsJob(req(), home, deps(900))).toBe(true)
    expect(await callerIsJob(req(), home, deps(700))).toBe(false)
    expect(await callerIsJob(req(), home, deps(null))).toBe(true) // cannot trace while a job runs: refused
    expect(await callerIsJob(new Request('http://x/'), home, deps(900))).toBe(true) // no port noted: refused
  })

  test('fails closed: while a job runs, a caller that cannot be traced is refused; with none running nothing is looked at', async () => {
    const home = await mkdtemp(join(tmpdir(), 'syai-jobcaller-'))
    temps.push(home)
    const req = () => { const r = new Request('http://x/api/jobs'); notePeerPort(r, 5555); return r }
    const procs: Record<number, { ppid: number; pgid: number }> = { 700: { ppid: 1, pgid: 700 } }
    const deps = { pidOfPort: async () => 700, procInfo: async (p: number) => procs[p] ?? null }
    let looked = 0
    expect(await callerKind(req(), home, { ...deps, pidOfPort: async () => { looked++; return 700 } })).toBe('no') // no job running
    expect(looked).toBe(0)
    await mkdir(join(home, 'local-jobs', 'pids'), { recursive: true })
    await writeFile(join(home, 'local-jobs', 'pids', 'job_a.pid'), '500\n')
    expect(await callerKind(req(), home, deps)).toBe('no') // traced, not a job
    expect(await callerKind(req(), home, { ...deps, pidOfPort: async () => null })).toBe('unknown') // lsof failed
    expect(await callerKind(req(), home, { ...deps, procInfo: async () => null })).toBe('unknown') // ps failed
    expect(await callerKind(new Request('http://x/'), home, deps)).toBe('unknown') // no port known
    expect(await callerIsJob(req(), home, { ...deps, pidOfPort: async () => null })).toBe(true)
  })

  test('the route traces any own address (not only via loopback), on writes only', async () => {
    const t = await setup()
    const calls: string[] = []
    const run = async (method: string, ctx: object) => {
      const req = new Request('http://x/api/jobs', { method, ...(method === 'POST' ? { body: JSON.stringify({ on: 'demo-linux', prompt: 'hi' }), headers: { 'content-type': 'application/json' } } : {}) })
      return (await jobRoutes(req, new URL(req.url), ctx, { seeyouraiHome: t.home, jobs: createJobService({ home: t.home, authDirPath: authDir(t.home), botDir: async () => null, localEnabled: async () => true }), identify: async () => null, fromJob: async () => { calls.push(method); return true } }))!
    }
    expect((await run('POST', { access: 'full', via: 'perimeter', signIn: false, peerIp: '127.0.0.1' })).status).toBe(403)
    expect((await run('POST', { access: 'full', via: 'perimeter', signIn: false, peerIp: '::ffff:127.0.0.1' })).status).toBe(403)
    expect(await run('GET', { access: 'full', via: 'perimeter', signIn: false, peerIp: '127.0.0.1' })).toBeDefined()
    expect(calls).toEqual(['POST', 'POST'])
    // A signed-in session (the owner's dashboard over HTTPS or Tailscale Serve, from 127.0.0.1) is never traced.
    const viaSession = await run('POST', { access: 'full', via: 'session', signIn: true, scope: 'owner', peerIp: '127.0.0.1' })
    expect(((await viaSession.json()) as { reason?: string }).reason).not.toBe('from-job')
    expect(calls).toEqual(['POST', 'POST'])
    expect(isOwnAddress('127.0.0.1')).toBe(true)
    expect(isOwnAddress('203.0.113.9')).toBe(false)
    const far = await run('POST', { access: 'full', via: 'perimeter', signIn: false, peerIp: '203.0.113.9' })
    expect(((await far.json()) as { reason?: string }).reason).not.toBe('from-job')
    expect(calls).toEqual(['POST', 'POST'])
  })
})
