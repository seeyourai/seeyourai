// A computer the owner keeps out of automatic routing (`worker auto-route`): a job that names no computer is never placed there,
// one that names it still goes there, and the pick or the refusal says why it was passed over. Invented names, temp homes, no ports.
import { describe, expect, test } from 'bun:test'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtemp } from './tmp.ts'
import { authDir, updateAuth } from '../src/access/auth-store.ts'
import { SESSION_COOKIE } from '../src/access/cookie.ts'
import { copyHooks } from '../src/workers/job-helper-start.ts'
import { createJobService } from '../src/workers/job-files.ts'
import { jobRoutes } from '../src/workers/job-routes.ts'
import type { Job } from '../src/workers/job-store.ts'
import { loadLocalJobs, saveLocalJobs } from '../src/workers/local-jobs.ts'
import { pickPlacement, sentLine, type PlacementCandidate } from '../src/workers/placement.ts'
import { saveTrustedComputers } from '../src/workers/trusted-computers.ts'
import { runWorkerCli } from '../src/workers/worker-cli.ts'
import { consumeInvite, createInvite, loadWorkers, revokeWorker, setWorkerAutoRoute, setWorkerSlots } from '../src/workers/worker-tokens.ts'
import { newWorkerKeys } from '../src/workers/worker-trust.ts'
import { placementWords } from '../src/ui/run-now.ts'

const owner = { access: 'full', via: 'session', signIn: true, scope: 'owner' } as const
const agent = { access: 'full', via: 'loopback' } as const

async function enroll(home: string, name: string) {
  const inv = await createInvite(authDir(home), name)
  if (!inv.ok) throw new Error(inv.error)
  const en = await consumeInvite(authDir(home), inv.token, { nodeId: name, publicKey: newWorkerKeys().publicKey })
  if (!en.ok) throw new Error(en.error)
}

async function rig(workers: string[]) {
  const home = await mkdtemp(join(tmpdir(), 'syai-autoroute-'))
  for (const w of workers) await enroll(home, w)
  const jobs = createJobService({ home, authDirPath: authDir(home), botDir: async () => null, localEnabled: async () => true })
  const cachedInfo = async () => ({ info: { harnesses: { claude: true } }, lastSeen: Date.now(), connected: true })
  const localJobs = { status: async () => ({ ...(await loadLocalJobs(home)), enabled: true, running: [], room: 4 }) }
  const opts = { seeyouraiHome: home, jobs, identify: async () => null, fromJob: async () => false, localBrowser: async () => false, localGpu: async () => false, log: () => {}, localJobs, workerCommands: { touchWorker: () => {}, cachedInfo } } as never
  const call = async (ctx: object, path: string, body?: object) => {
    const req = new Request(`http://127.0.0.1:4300${path}`, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {})
    const r = (await jobRoutes(req, new URL(req.url), ctx as never, opts))!
    return { status: r.status, body: (await r.json()) as Record<string, any> }
  }
  return { home, jobs, opts, call }
}

const c = (computer: string, o: Partial<PlacementCandidate> = {}): PlacementCandidate => ({ computer, available: true, harnesses: ['claude'], busy: 0, ...o })

describe('the pick', () => {
  test('the least busy computer is passed over when it is kept, and the pick says why', () => {
    const p = pickPlacement({}, [c('demo-linux', { notAuto: true }), c('demo-mac', { busy: 3, slots: 4 })])
    expect(p).toMatchObject({ ok: true, computer: 'demo-mac', autoSkipped: ['skipped demo-linux: the owner keeps it for jobs that name it (--on)'] })
    expect(sentLine(p as never)).toContain('(skipped demo-linux: the owner keeps it for jobs that name it (--on))')
    expect(placementWords(p as never, '', {})).toContain('skipped demo-linux')
  })

  test('nothing else is left: refused with the reason and what to do, never placed there', () => {
    const p = pickPlacement({}, [c('demo-linux', { notAuto: true }), c('this-computer', { local: true, notAuto: true })])
    expect(p.ok).toBe(false)
    expect((p as { error: string }).error).toContain('skipped demo-linux: the owner keeps it')
    expect((p as { error: string }).error).toContain('skipped this computer: the owner keeps it')
    expect((p as { error: string }).error).toContain('seeyourai worker auto-route <name> yes')
  })

  test('not as a last resort either: a kept worker on an older release, with this computer closed to the caller', () => {
    const p = pickPlacement({ localRefused: 'is not open to this caller' }, [c('this-computer', { local: true }), c('demo-linux', { available: false, unfit: true, behind: true, notAuto: true })])
    expect(p.ok).toBe(false)
  })

  test('a refusal for another reason (a need nobody else meets) still names it', () => {
    const p = pickPlacement({ needs: ['browser'] }, [c('demo-linux', { notAuto: true, browser: true }), c('demo-mac')])
    expect(p.ok).toBe(false)
    expect((p as { error: string }).error).toContain('skipped demo-linux: the owner keeps it')
  })
})

describe('the setting', () => {
  test('only the owner\'s session changes it; the default is yes; the list shows it', async () => {
    const t = await rig(['demo-linux'])
    expect((await t.call(owner, '/api/workers')).body.workers[0].autoRoute).toBe(true)
    for (const ctx of [agent, { ...owner, scope: 'full' }, { ...owner, scope: 'no-terminal' }, { access: 'full', via: 'perimeter' }]) {
      for (const name of ['demo-linux', 'this-computer']) expect([ctx, (await t.call(ctx, `/api/workers/${name}/auto-route`, { enabled: false })).status]).toEqual([ctx, 403])
    }
    expect((await loadWorkers(authDir(t.home))).workers[0]!.autoRoute).toBeUndefined()
    expect((await loadLocalJobs(t.home)).autoRoute).toBeUndefined()
    expect((await t.call(owner, '/api/workers/demo-linux/auto-route', { enabled: 'no' })).status).toBe(400)
    expect((await t.call(owner, '/api/workers/nobody/auto-route', { enabled: false })).status).toBe(404)
    expect((await t.call(owner, '/api/workers/demo-linux/auto-route', { enabled: false })).body).toEqual({ worker: 'demo-linux', autoRoute: false })
    expect((await t.call(owner, '/api/workers')).body.workers[0].autoRoute).toBe(false)
    expect((await t.call(owner, '/api/local-jobs')).body.autoRoute).toBe(true)
    expect((await t.call(owner, '/api/workers/this-computer/auto-route', { enabled: false })).status).toBe(200)
    expect((await t.call(owner, '/api/local-jobs')).body.autoRoute).toBe(false)
  })

  test('it outlives a change of the other settings, and goes with the enrollment', async () => {
    const t = await rig(['demo-linux'])
    const aDir = authDir(t.home)
    await setWorkerAutoRoute(aDir, 'demo-linux', false)
    await setWorkerSlots(aDir, 'demo-linux', 3)
    expect((await loadWorkers(aDir)).workers[0]).toMatchObject({ autoRoute: false, capacity: { cap: 3 } })
    await saveLocalJobs(t.home, { autoRoute: false })
    await saveLocalJobs(t.home, { memoryPct: 50 })
    expect(await loadLocalJobs(t.home)).toMatchObject({ autoRoute: false, memoryPct: 50 })
    await saveLocalJobs(t.home, { autoRoute: true })
    expect((await loadLocalJobs(t.home)).autoRoute).toBeUndefined()
    await revokeWorker(aDir, 'demo-linux')
    await enroll(t.home, 'demo-linux')
    expect((await loadWorkers(aDir)).workers[0]!.autoRoute).toBeUndefined()
  })

  test('a job nobody placed goes elsewhere, one that names the computer still goes there', async () => {
    const t = await rig(['demo-a', 'demo-b'])
    expect((await t.call(owner, '/api/jobs', { prompt: 'x' })).body.job.worker).toBe('demo-a')
    await setWorkerAutoRoute(authDir(t.home), 'demo-a', false)
    const preview = await t.call(owner, '/api/jobs/placement', {})
    expect(preview.body).toMatchObject({ ok: true, computer: 'demo-b' })
    expect(preview.body.autoSkipped[0]).toContain('demo-a')
    expect((await t.call(owner, '/api/jobs', { prompt: 'x' })).body.job.worker).toBe('demo-b')
    expect((await t.call(owner, '/api/jobs', { prompt: 'x', on: 'demo-a' })).body.job.worker).toBe('demo-a')
    await setWorkerAutoRoute(authDir(t.home), 'demo-b', false)
    await saveLocalJobs(t.home, { autoRoute: false })
    const refused = await t.call(owner, '/api/jobs', { prompt: 'x' })
    expect([refused.status, refused.body.reason]).toEqual([409, 'no-placement'])
    expect(refused.body.error).toContain('skipped demo-b')
    expect((await t.call(owner, '/api/jobs/placement', {})).body.why).toContain('skipped demo-b')
  })

  test('a job\'s reviewer is placed by the program too, so it skips the computer', async () => {
    const t = await rig(['demo-a'])
    await saveTrustedComputers(t.home, ['demo-a'])
    await setWorkerAutoRoute(authDir(t.home), 'demo-a', false)
    const parent = { id: 'j-parent1', agent: 'helperbot', repo: 'https://example.com/demo.git', pack: { commit: 'c', base: 'b', commits: 1, sha256: 's' } } as unknown as Job
    const r = await copyHooks(t.opts).startHelper(parent, { task: 'look', timeoutSec: 60, waitSec: 900 })
    expect(r).toMatchObject({ ok: false, status: 409 })
    expect((r as { error: string }).error).toContain('no computer the owner trusts can take a reviewer')
  })
})

describe('seeyourai worker auto-route', () => {
  test('anyone reads; an agent is refused; the owner at a terminal changes a worker and this computer', async () => {
    const t = await rig(['demo-mac'])
    const out: string[] = []
    const said = () => out.splice(0).join('')
    const base = { home: t.home, port: 1, tailnet: {} as never, write: (s: string) => { out.push(s) } }
    const asAgent = { ...base, env: { BOT_NAME: 'helperbot' } }
    expect(await runWorkerCli(['auto-route', 'demo-mac'], asAgent)).toBe(0)
    expect(said()).toContain('Use demo-mac for jobs nobody placed: yes')
    expect(await runWorkerCli(['auto-route', 'demo-mac', 'no'], asAgent)).toBe(1)
    expect((await loadWorkers(authDir(t.home))).workers[0]!.autoRoute).toBeUndefined()
    await updateAuth(authDir(t.home), now => ({ ...now, pinHash: 'stand-in' }))
    const asOwner = {
      ...base, env: {}, terminal: { isTTY: true, ask: async () => '123456' }, owner: async () => 'ours' as const,
      fetch: async (url: string, init?: RequestInit) => {
        const p = new URL(url).pathname
        if (p.startsWith('/auth/')) return new Response('{}', { status: 200, headers: { 'set-cookie': `${SESSION_COOKIE}=x; Path=/` } })
        const r = await t.call(owner, p, init?.body ? JSON.parse(String(init.body)) : undefined)
        return Response.json(r.body, { status: r.status })
      },
    } as never
    said()
    expect(await runWorkerCli(['auto-route', 'demo-mac', 'no'], asOwner)).toBe(0)
    expect(said()).toContain('Only a job that names it (--on demo-mac) goes there')
    expect(await runWorkerCli(['auto-route', '--this-computer', 'no'], asOwner)).toBe(0)
    expect((await loadLocalJobs(t.home)).autoRoute).toBe(false)
    said()
    expect(await runWorkerCli(['list'], asAgent)).toBe(0)
    expect(said()).toContain('only jobs that name it')
    expect(await runWorkerCli(['auto-route', 'demo-mac', 'yes'], asOwner)).toBe(0)
    expect((await loadWorkers(authDir(t.home))).workers[0]!.autoRoute).toBeUndefined()
    expect(await runWorkerCli(['auto-route', 'nobody'], asAgent)).toBe(1)
    expect(await runWorkerCli(['auto-route', 'demo-mac', 'maybe'], asAgent)).toBe(1)
  })
})
