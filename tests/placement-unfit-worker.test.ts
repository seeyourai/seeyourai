// A worker that cannot run jobs is never picked: paused by a failed self-check, behind this computer's version, or not
// connected. Placement falls back to this computer and says why ("demo-linux is paused (self-check failed), so this
// clone runs here"). Invented names, an injected clock.
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authDir } from '../src/access/auth-store.ts'
import { createJobService } from '../src/workers/job-files.ts'
import { createWorkerCommandService, type WorkerInfo } from '../src/workers/worker-commands.ts'
import { CONNECTED_MS } from '../src/workers/worker-list.ts'
import { consumeInvite, createInvite } from '../src/workers/worker-tokens.ts'
import { newWorkerKeys } from '../src/workers/worker-trust.ts'
import { workerUnfit } from '../src/workers/worker-fit.ts'
import { pickPlacement } from '../src/workers/placement.ts'
import { jobRoutes } from '../src/workers/job-routes.ts'
import { runInstanceCli } from '../src/instances/instance-cli.ts'
import { placementCandidates } from '../src/workers/job-placement.ts'

const temps: string[] = []
afterAll(async () => { for (const d of temps) await rm(d, { recursive: true, force: true }) })

const info = (o: Partial<WorkerInfo> = {}): WorkerInfo => ({
  version: '2026.12.5', os: { platform: 'Linux', release: '6.8', arch: 'x64' }, cpuCores: 4,
  memory: { totalBytes: 8e9, freeBytes: 4e9 }, disk: null,
  harnesses: { claude: true, antigravity: false, grok: false, codex: false, ollama: false },
  agents: [], uptimeSec: 60, collectedAt: 1_800_000_000_000, ...o,
})

async function rig(workerInfo: WorkerInfo | null, o: { heardAgo?: number } = {}) {
  const home = await mkdtemp(join(tmpdir(), 'syai-unfit-'))
  temps.push(home)
  const dir = authDir(home)
  const inv = await createInvite(dir, 'demo-linux')
  if (!inv.ok) throw new Error(inv.error)
  const got = await consumeInvite(dir, inv.token, { nodeId: 'nw', publicKey: newWorkerKeys().publicKey }, Date.now())
  if (!got.ok) throw new Error(got.error)
  const clock = { t: 1_800_000_000_000 }
  const jobs = createJobService({ home, authDirPath: dir, botDir: async () => null, now: () => clock.t })
  const workerCommands = createWorkerCommandService({ home, authDirPath: dir, now: () => clock.t, log: () => {} })
  const worker = { name: 'demo-linux', tokenHash: got.worker.tokenHash }
  const localJobs = { status: async () => ({ enabled: true, running: [], max: 2, room: 1 }) } as never
  const opts = { seeyouraiHome: home, jobs, identify: async () => null, workerCommands, localJobs, now: () => clock.t, log: () => {}, localVersion: () => '2026.12.5', localBrowser: async () => false }
  const req = new Request('http://127.0.0.1:4300/api/worker/next?wait=0')
  await jobRoutes(req, new URL(req.url), { via: 'worker', signIn: false, worker } as never, opts)
  if (workerInfo) await workerCommands.reportInfo('demo-linux', workerInfo, got.worker.tokenHash)
  if (o.heardAgo) clock.t += o.heardAgo
  return { opts, workerCommands, place: async () => pickPlacement({}, await placementCandidates(opts as never)) }
}

describe('a worker that cannot run jobs is skipped', () => {
  test('a healthy, connected worker is still picked', async () => {
    const r = await rig(info())
    try { expect(await r.place()).toMatchObject({ ok: true, computer: 'demo-linux', local: false }) } finally { r.workerCommands.close() }
  })

  test('paused by a failed self-check: this computer is picked and the reason names the worker', async () => {
    const r = await rig(info({ selfCheck: { status: 'failed', version: '2026.12.5', reason: 'no pong' } }))
    try {
      const p = await r.place()
      expect(p).toMatchObject({ ok: true, local: true, skipped: ['demo-linux is paused (self-check failed)'] })
      if (p.ok) expect(p.reason).toContain('demo-linux is paused (self-check failed)')
    } finally { r.workerCommands.close() }
  })

  test('paused and away for a moment: it is not queued for either', async () => {
    const r = await rig(info({ selfCheck: { status: 'failed', version: '2026.12.5' } }), { heardAgo: CONNECTED_MS + 5_000 })
    try {
      const cs = await placementCandidates(r.opts as never)
      expect(cs.find(c => c.computer === 'demo-linux')).toMatchObject({ available: false, unfit: true })
      expect(cs.find(c => c.computer === 'demo-linux')!.queueable).toBeUndefined()
      expect(await r.place()).toMatchObject({ ok: true, local: true })
    } finally { r.workerCommands.close() }
  })

  test('behind this computer\'s version: skipped', async () => {
    const r = await rig(info({ version: '2026.12.2' }))
    try {
      const p = await r.place()
      expect(p).toMatchObject({ ok: true, local: true })
      if (p.ok) expect(p.skipped?.[0]).toContain('demo-linux is behind this computer\'s version')
    } finally { r.workerCommands.close() }
  })

  test('disconnected for long: skipped (this computer runs it)', async () => {
    const r = await rig(info(), { heardAgo: 3_600_000 })
    try { expect(await r.place()).toMatchObject({ ok: true, local: true }) } finally { r.workerCommands.close() }
  })

  test('a failed check recorded for an older release does not count', () => {
    expect(workerUnfit(info({ selfCheck: { status: 'failed', version: '2026.12.1' } }), '2026.12.5')).toBeNull()
    expect(workerUnfit(info({ version: '2026.12.6' }), '2026.12.5')).toBeNull()
    expect(workerUnfit(null, '2026.12.5')).toBeNull()
  })
})

describe('instance start without --on', () => {
  const dummy = { start: async () => ({ ok: false as const, error: 'started here' }) } as never
  const d = (place: () => Promise<{ computer: string; local: boolean; line: string } | null>, lines: string[]) =>
    ({ home: '/nowhere', env: { BOT_NAME: 'helperbot' }, cwd: '/nowhere', write: (s: string) => lines.push(s), service: dummy, place })
  test('says why the clone runs here when a worker was skipped', async () => {
    const lines: string[] = []
    await runInstanceCli(['start', 'helperbot', '--task', 'x'], d(async () => ({ computer: 'local', local: true, line: 'demo-linux is paused (self-check failed), so this clone runs here' }), lines) as never)
    expect(lines.join('')).toContain('demo-linux is paused (self-check failed), so this clone runs here.')
  })
  test('prints nothing extra when this computer was simply the pick', async () => {
    const lines: string[] = []
    await runInstanceCli(['start', 'helperbot', '--task', 'x'], d(async () => ({ computer: 'local', local: true, line: '' }), lines) as never)
    expect(lines.join('')).not.toContain('so this clone runs here')
  })
})

describe('instance start --here', () => {
  const started = { ok: true as const, instance: { id: 'i-00000001', agent: 'helperbot', task: 'x', address: 'helperbot+i-00000001', thread: 'i-00000001', session: 'helperbot--i-00000001', base: 'abc', tool: 'claude' } }
  const rigCli = (lines: string[], placed: string[]) => ({
    home: '/nowhere', env: { BOT_NAME: 'helperbot' }, cwd: '/nowhere', write: (s: string) => lines.push(s),
    service: { start: async () => started } as never,
    place: async () => { placed.push('asked'); return { computer: 'demo-linux', local: false, line: 'demo-linux has a free slot' } },
    startRemoteAsAgent: async () => { placed.push('remote'); return { ok: false as const, error: 'went to a worker' } },
  })
  test('--here skips the router, runs on this computer and says so', async () => {
    const lines: string[] = []; const placed: string[] = []
    expect(await runInstanceCli(['start', 'helperbot', '--task', 'x', '--here'], rigCli(lines, placed) as never)).toBe(0)
    expect(placed).toEqual([])
    expect(lines.join('')).toContain('Started instance i-00000001 of helperbot on this computer (you asked for --here).')
  })
  test('--on this-computer means the same', async () => {
    const lines: string[] = []; const placed: string[] = []
    expect(await runInstanceCli(['start', 'helperbot', '--task', 'x', '--on', 'this-computer'], rigCli(lines, placed) as never)).toBe(0)
    expect(placed).toEqual([])
    expect(lines.join('')).toContain('on this computer (you asked for --here)')
  })
  test('--here with a named worker or a repo is refused', async () => {
    const lines: string[] = []; const placed: string[] = []
    expect(await runInstanceCli(['start', 'helperbot', '--task', 'x', '--here', '--on', 'demo-linux'], rigCli(lines, placed) as never)).toBe(2)
    expect(await runInstanceCli(['start', 'helperbot', '--task', 'x', '--here', '--repo', 'https://example.com/demo/repo.git'], rigCli(lines, placed) as never)).toBe(2)
    expect(placed).toEqual([])
  })
  test('with neither, a picked worker is named with the reason and what it cannot read', async () => {
    const lines: string[] = []; const placed: string[] = []
    const cli = { ...rigCli(lines, placed), startRemoteAsAgent: async () => ({ ok: true as const, instance: { ...started.instance, thread: 'i-00000001' } }) }
    expect(await runInstanceCli(['start', 'helperbot', '--task', 'x'], cli as never)).toBe(0)
    const text = lines.join('')
    expect(text).toContain('demo-linux has a free slot.')
    expect(text).toContain('for demo-linux. It starts when demo-linux takes it')
    expect(text).toContain('cannot read this computer')
    expect(text).toContain('--here')
  })
})

describe('a caller who may not run jobs here never gets this computer', () => {
  const local = { computer: 'local', local: true, available: true, harnesses: ['claude'], busy: 0 } as const
  const worker = (o = {}) => ({ computer: 'demo-linux', available: true, harnesses: ['claude'], busy: 0, slots: 2, ...o }) as never
  test('a connected worker is picked, not this computer', () => {
    expect(pickPlacement({ localRefused: 'is not open to this caller for jobs' }, [local as never, worker()])).toMatchObject({ ok: true, computer: 'demo-linux', local: false })
  })
  test('no worker fits: the refusal names each worker with its reason, and this computer', () => {
    const p = pickPlacement({ localRefused: 'is not open to this caller for jobs' }, [local as never, worker({ available: false, unavailable: 'is not connected (last seen 2h ago)' }), worker({ computer: 'demo-mac', harnesses: ['codex'] })])
    expect(p.ok).toBe(false)
    if (!p.ok) {
      expect(p.error).toContain('demo-linux is not connected (last seen 2h ago)')
      expect(p.error).toContain('demo-mac does not have Claude Code')
      expect(p.error).toContain('this computer is not open to this caller for jobs')
    }
  })
  test('a worker that is only behind is the last resort: picked over a refusal, never over a current one', async () => {
    const r = await rig(info({ version: '2026.12.2' }))
    try {
      const cs = await placementCandidates(r.opts as never)
      const refused = { localRefused: 'is not open to this caller for jobs' }
      expect(pickPlacement(refused, cs)).toMatchObject({ ok: true, computer: 'demo-linux', local: false })
      expect(pickPlacement(refused, [...cs, worker({ computer: 'demo-mac', busy: 1 })])).toMatchObject({ ok: true, computer: 'demo-mac' })
      expect(pickPlacement({ ...refused, needs: ['browser'] }, cs).ok).toBe(false)
    } finally { r.workerCommands.close() }
    const broken = await rig(info({ version: '2026.12.2', selfCheck: { status: 'failed', version: '2026.12.2' } }))
    try { expect(pickPlacement({ localRefused: 'x' }, await placementCandidates(broken.opts as never)).ok).toBe(false) } finally { broken.workerCommands.close() }
  })
  test('only this computer exists: refused, not placed there', () => {
    expect(pickPlacement({ localRefused: 'is not open to this caller for jobs' }, [local as never]).ok).toBe(false)
  })
  test('without the refusal this computer is still the fallback', () => {
    expect(pickPlacement({}, [local as never])).toMatchObject({ ok: true, local: true })
  })
})
