// A worker that cannot run jobs is never picked: paused by a failed self-check, behind this computer's version, or not
// connected. Placement falls back to this computer and says why ("demo-linux is paused (self-check failed), so this
// clone runs here"). Invented names, an injected clock.
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authDir } from '../src/lib/access/auth-store.ts'
import { createJobService } from '../src/lib/jobs/job-files.ts'
import { createWorkerCommandService, type WorkerInfo } from '../src/lib/jobs/worker-commands.ts'
import { CONNECTED_MS } from '../src/lib/jobs/worker-list.ts'
import { consumeInvite, createInvite } from '../src/lib/jobs/worker-tokens.ts'
import { newWorkerKeys } from '../src/lib/jobs/worker-trust.ts'
import { workerUnfit } from '../src/lib/jobs/worker-fit.ts'
import { pickPlacement } from '../src/lib/jobs/placement.ts'
import { jobRoutes, placementCandidates } from '../src/commands/job-routes.ts'
import { runInstanceCli } from '../src/commands/instance-cli.ts'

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
