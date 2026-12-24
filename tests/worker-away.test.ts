// A worker gone silent with work stuck on it: Home's strip line and that computer's page (workers/worker-away.ts,
// ui/worker-away.ts). Invented names, a made-up tailnet status, an injected clock, no sleeps.
import { afterAll, describe, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authDir } from '../src/access/auth-store.ts'
import { onlineByNode } from '../src/commands/discover.ts'
import { createComputerList, ONLINE_FRESH_MS } from '../src/computers/services.ts'
import { createJobService } from '../src/workers/job-files.ts'
import { jobRoutes } from '../src/workers/job-routes.ts'
import type { Job } from '../src/workers/job-store.ts'
import { AWAY_AFTER_MS, stuckOn, workerAway } from '../src/workers/worker-away.ts'
import { createWorkerCommandService } from '../src/workers/worker-commands.ts'
import { consumeInvite, createInvite, revokeWorker } from '../src/workers/worker-tokens.ts'
import { newWorkerKeys } from '../src/workers/worker-trust.ts'
import { mkdtemp } from './tmp.ts'

// Imported by a computed name: browser files, outside the test tsconfig's libs.
const ui = (f: string) => import(`../src/ui/${f}`)
type Away = { since: number; running: number; waiting: number; online?: boolean; report?: { memoryPct: number; cpuPct: number | null } }
type Line = { key: string; title: string; detail: string; action?: { href: string } }
const { awayDetail, awayJobs, awayReport, awayWhy, hasStuckWork } = (await ui('worker-away.ts')) as {
  awayDetail(a: Away, when: (iso: string) => string): string; awayJobs(a: Pick<Away, 'running' | 'waiting'>): string
  awayReport(r: Away['report']): string; awayWhy(o: boolean | undefined): string; hasStuckWork(a: Away | undefined): boolean
}
const { offlineItems } = (await ui('home-list.ts')) as {
  offlineItems(groups: object[], when: (iso: string) => string, workers?: object[], peers?: object[], href?: (n: string) => string): Line[]
}

const NOW = 1_800_000_000_000
const OFF = 'It is off, asleep or has no network.'
const SILENT = 'It is on the network but does not answer. Try turning Tailscale off and on there, or restart it.'
const when = () => '4:24 AM'
const href = (n: string) => `/machines/${n}`

const job = (o: Partial<Job> = {}): Job => ({ id: 'j-00000001', worker: 'demo-mac', prompt: 'p', status: 'running', createdAt: NOW - 3_600_000, seq: 0, ...o } as Job)
const look = (o: Partial<Parameters<typeof workerAway>[0]> = {}) =>
  workerAway({ worker: 'demo-mac', jobs: [job()], connected: false, lastSeen: NOW - AWAY_AFTER_MS, awakeSince: 0, elsewhere: true, info: null, now: NOW, ...o })

describe('when a worker is away', () => {
  test('only after five minutes of silence: one missed report shows nothing', () => {
    expect(look({ lastSeen: NOW - 90_000 })).toBeNull()
    expect(look({ lastSeen: NOW - AWAY_AFTER_MS + 1 })).toBeNull()
    expect(look()).toMatchObject({ since: NOW - AWAY_AFTER_MS, running: 1, waiting: 0 })
    expect(look({ connected: true })).toBeNull()
    expect(look({ lastSeen: null, jobs: [] })).toBeNull()
  })
  test('a job heartbeat counts as hearing from it', () => {
    expect(look({ lastSeen: NOW - 3_600_000, jobs: [job({ beatAt: NOW - 30_000 })] })).toBeNull()
  })
  test('this computer just woke or started: it could not have heard, so it says nothing yet', () => {
    expect(look({ lastSeen: NOW - 3_600_000, awakeSince: NOW - 60_000 })).toBeNull()
    expect(look({ lastSeen: NOW - 3_600_000, awakeSince: NOW - AWAY_AFTER_MS })).toMatchObject({ since: NOW - 3_600_000 })
  })
  test('the tailnet is said only when known; the last report is read from its figures', () => {
    expect(look()).not.toHaveProperty('online')
    expect(look({ online: false })).toMatchObject({ online: false })
    const info = { memory: { totalBytes: 100, freeBytes: 18 }, cpuCores: 4, cpuBusy: 1 }
    expect(look({ info })!.report).toEqual({ memoryPct: 82, cpuPct: 100 })
    // An older worker sends no measured CPU and no available memory.
    expect(look({ info: { memory: { totalBytes: 100, freeBytes: 50 }, cpuCores: 4 } })!.report).toEqual({ memoryPct: 50, cpuPct: null })
  })
})

describe('what is stuck on it', () => {
  test('running jobs by the record, and waiting ones that cannot go elsewhere', () => {
    const jobs = [
      job(), job({ status: 'claimed' }),
      job({ status: 'queued' }), // named computer: stays
      job({ status: 'queued', placed: 'it has room' }), // the router placed it: may go elsewhere
      job({ status: 'done' }), job({ worker: 'demo-linux' }), job({ instance: 'i-00000001' }),
      job({ status: 'queued', interrupted: { at: NOW, limit: { holds: [{ worker: 'demo-mac', at: NOW }] } } as never }), // waits for its plan
    ]
    expect(stuckOn(jobs, 'demo-mac', true, NOW)).toEqual({ running: 2, waiting: 1 })
    // With no other place at all, the placed one is stuck too.
    expect(stuckOn(jobs, 'demo-mac', false, NOW)).toEqual({ running: 2, waiting: 2 })
    expect(stuckOn(jobs, 'this-computer', false, NOW)).toEqual({ running: 0, waiting: 0 })
  })
})

describe('the words', () => {
  test('what is stuck', () => {
    expect(awayJobs({ running: 3, waiting: 2 })).toBe('3 jobs were running there, 2 wait for it.')
    expect(awayJobs({ running: 1, waiting: 1 })).toBe('1 job was running there, 1 waits for it.')
    expect(awayJobs({ running: 0, waiting: 2 })).toBe('2 jobs wait for it.')
    expect(awayJobs({ running: 0, waiting: 0 })).toBe('')
  })
  test('why, only as far as it is known', () => {
    expect(awayWhy(false)).toBe(OFF)
    expect(awayWhy(true)).toBe(SILENT)
    expect(awayWhy(undefined)).toBe('')
  })
  test('the last report only when it was high, and never as the cause', () => {
    expect(awayReport({ memoryPct: 82, cpuPct: 100 })).toBe('Its last report: CPU 100%, memory 82%.')
    expect(awayReport({ memoryPct: 90, cpuPct: null })).toBe('Its last report: memory 90%.')
    expect(awayReport({ memoryPct: 40, cpuPct: 10 })).toBe('')
    expect(awayReport(undefined)).toBe('')
    expect(awayDetail({ since: NOW, running: 3, waiting: 2, online: false }, when)).toBe(`Not heard from since 4:24 AM. 3 jobs were running there, 2 wait for it. ${OFF}`)
  })
})

describe('Home\'s strip', () => {
  const away: Away = { since: NOW, running: 2, waiting: 0, online: true }
  const bot = (name: string, o: object = {}) => ({ bot: `${name}@demo-mac`, running: true, remote: { host: 'demo-mac', bot: name, reachable: false, seenAt: new Date(NOW).toISOString() }, ...o })
  const group = (o: object = {}) => ({ host: 'demo-mac', self: false, reachable: false, seenAt: new Date(NOW).toISOString(), bots: [bot('helperbot')], ...o })

  test('a worker with stuck work has a line that opens its page', () => {
    const [line, ...more] = offlineItems([], when, [{ name: 'demo-mac', away }], [], href)
    expect(more).toEqual([])
    expect(line).toMatchObject({ key: 'host:demo-mac', title: 'demo-mac is offline', action: { href: '/machines/demo-mac' } })
    expect(line!.detail).toBe(`Not heard from since 4:24 AM. 2 jobs were running there. ${SILENT}`)
  })
  test('nothing stuck, back again, or no `away` (not the owner): no line', () => {
    expect(hasStuckWork({ ...away, running: 0 })).toBe(false)
    expect(offlineItems([], when, [{ name: 'demo-mac', away: { ...away, running: 0 } }, { name: 'demo-linux' }])).toEqual([])
  })
  test('one line for a computer: its "is offline" line says the jobs too', () => {
    for (const [worker, peers] of [['demo-mac', []], ['mac-worker', [{ name: 'demo-mac', nodeId: 'n1' }]]] as const) {
      const lines = offlineItems([group()], when, [{ name: worker, nodeId: 'n1', away }], [...peers], href)
      expect(lines).toHaveLength(1)
      expect(lines[0]!.detail).toContain(`helperbot can't be reached until it's back. 2 jobs were running there. ${SILENT}`)
      expect(lines[0]!.action!.href).toBe('/machines/demo-mac')
    }
  })
  test('with nothing stuck the computer\'s line is as before; a Steward-only worker gets the worker line when stuck', () => {
    expect(offlineItems([group()], when, [{ name: 'demo-mac', away: { ...away, running: 0 } }])[0]).toMatchObject({ detail: "Last seen 4:24 AM · helperbot can't be reached until it's back.", action: { href: '/machines' } })
    const steward = group({ bots: [bot('maintainer', { workerSteward: 'demo-mac' })] })
    expect(offlineItems([steward], when)).toEqual([])
    expect(offlineItems([steward], when, [{ name: 'demo-mac', away }])).toHaveLength(1)
  })
})

describe('the tailnet status discovery already reads', () => {
  const status = (selfOnline: boolean, online: boolean) => ({ Self: { ID: 'me', Online: selfOnline }, Peer: { a: { ID: 'n1', Online: online }, b: { ID: 'n2' } } })
  test('who is listed online; nothing when this computer is not online itself', () => {
    expect([...onlineByNode(status(true, false))!]).toEqual([['n1', false]])
    expect(onlineByNode(status(false, false))).toBeNull()
    expect(onlineByNode(null)).toBeNull()
  })
  test('the computer list keeps it from the probe, for a few minutes, and asks for nothing itself', async () => {
    const home = await temp('syai-away-list-')
    let t = NOW, probes = 0
    const list = createComputerList({ home, now: () => t, find: async onStatus => { probes++; onStatus(status(true, false)); return [] } })
    expect(list.onTailnet('n1')).toBeUndefined()
    expect(probes).toBe(0)
    await list.get()
    expect(list.onTailnet('n1')).toBe(false)
    expect(list.onTailnet('n9')).toBeUndefined()
    t += ONLINE_FRESH_MS
    expect(list.onTailnet('n1')).toBeUndefined()
    expect(probes).toBe(1)
  })
})

const temps: string[] = []
afterAll(async () => { for (const d of temps) await rm(d, { recursive: true, force: true }) })
async function temp(p: string) { const d = await mkdtemp(join(tmpdir(), p)); temps.push(d); return d }

describe('GET /api/workers', () => {
  test('`away` goes to the owner only, goes when the worker is back, and a removed worker has none', async () => {
    const home = await temp('syai-away-')
    const dir = authDir(home)
    const inv = await createInvite(dir, 'demo-mac')
    if (!inv.ok) throw new Error(inv.error)
    const got = await consumeInvite(dir, inv.token, { nodeId: 'n1', publicKey: newWorkerKeys().publicKey }, Date.now())
    if (!got.ok) throw new Error(got.error)
    const clock = { t: NOW }
    const jobs = createJobService({ home, authDirPath: dir, botDir: async () => null, now: () => clock.t })
    const workerCommands = createWorkerCommandService({ home, authDirPath: dir, now: () => clock.t, log: () => {} })
    const opts = { seeyouraiHome: home, jobs, identify: async () => null, workerCommands, tailnetOnline: (id: string) => id === 'n1' ? false : undefined, now: () => clock.t, log: () => {} }
    const list = async (ctx: object) => {
      const req = new Request('http://127.0.0.1:4300/api/workers')
      return (await (await jobRoutes(req, new URL(req.url), ctx as never, opts))!.json()) as { workers: { away?: Away }[] }
    }
    const owner = { access: 'full', via: 'session', signIn: true }
    try {
      workerCommands.touchWorker(got.worker.tokenHash)
      const made = await jobs.create({ worker: 'demo-mac', prompt: 'tidy' })
      if (!made.ok) throw new Error(made.error)
      clock.t += AWAY_AFTER_MS - 1
      expect((await list(owner)).workers[0]!.away).toBeUndefined()
      clock.t += 1
      expect((await list(owner)).workers[0]!.away).toEqual({ since: NOW, running: 0, waiting: 1, online: false })
      expect((await list({ access: 'full', via: 'session', signIn: true, scope: 'full' })).workers[0]).not.toHaveProperty('away')
      workerCommands.touchWorker(got.worker.tokenHash)
      expect((await list(owner)).workers[0]!.away).toBeUndefined()
      clock.t += AWAY_AFTER_MS
      await revokeWorker(dir, 'demo-mac')
      expect((await list(owner)).workers).toEqual([])
    } finally { workerCommands.close() }
  })
})
