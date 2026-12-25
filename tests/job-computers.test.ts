// The table of computers and the grouped queue of the Jobs page (workers/job-computers.ts, job-queue-move.ts moveOffers,
// ui/jobs-page.ts). Invented names and a clock of its own.
import { describe, expect, test } from 'bun:test'
import * as fs from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { authDir } from '../src/access/auth-store.ts'
import { createJobService, jobsDir } from '../src/workers/job-files.ts'
import type { JobsOverview } from '../src/workers/job-overview.ts'
import { jobRoutes } from '../src/workers/job-routes.ts'
import { createWorkerCommandService } from '../src/workers/worker-commands.ts'
import { consumeInvite, createInvite, setWorkerTakesJobs } from '../src/workers/worker-tokens.ts'
import { newWorkerKeys } from '../src/workers/worker-trust.ts'
import { computerShort, freeElsewhere, freeWords, groupWords, offerWords, queuedFacts, runningWords } from '../src/ui/jobs-page.ts'
import { mkdtemp } from './tmp.ts'

const NOW = Date.now()
const MIN = 60_000
const GB = 1024 ** 3
const OWNER = { access: 'full', via: 'session', signIn: true, scope: 'owner' }
const OTHER = { access: 'full', via: 'session', signIn: true, scope: 'full' }

type Rec = Record<string, unknown> & { id: string }
const job = (id: string, o: Record<string, unknown> = {}): Rec => ({ id, worker: 'demo-mac', status: 'running', createdAt: NOW - 30 * MIN, agent: 'helperbot', ...o })
/** Placed by the router (it may move), unless it says `placed: undefined`. */
const queued = (id: string, o: Record<string, unknown> = {}) => job(id, { status: 'queued', placed: 'the one that fits', ...o })

const report = (o: { os?: string; cpu?: number; free?: number; disk?: number; inUse?: boolean; selfCheck?: boolean } = {}) => ({
  version: '2026.12.200', os: { platform: o.os ?? 'Linux', release: '1', arch: 'x64' }, cpuCores: 8, cpuBusy: o.cpu ?? 0.1,
  memory: { totalBytes: 32 * GB, freeBytes: (o.free ?? 24) * GB }, memoryAvailableBytes: (o.free ?? 24) * GB, load1: 1,
  disk: { totalBytes: 500 * GB, freeBytes: (o.disk ?? 200) * GB }, harnesses: { claude: true, antigravity: false, grok: false, codex: false, ollama: false },
  agents: [], uptimeSec: 1, collectedAt: NOW, ...(o.inUse ? { inUse: { since: NOW - MIN } } : {}), ...(o.selfCheck === false ? { selfCheck: { status: 'failed' as const, version: '2026.12.200' } } : {}),
})

interface Setup {
  jobs?: Rec[]
  /** Enrolled workers, each with its last report; null: it never reported. */
  workers?: Record<string, ReturnType<typeof report> | null>
  cloud?: unknown[]
  local?: { running?: string[]; room?: number | null; enabled?: boolean; over?: { memory?: number; cpu?: number } }
  hidden?: string[]
  off?: string[]
  /** Workers heard from this long before now. */
  quiet?: Record<string, number>
}

async function rig(s: Setup) {
  const home = await mkdtemp(join(tmpdir(), 'syai-glance-'))
  await fs.mkdir(jobsDir(home), { recursive: true })
  await Promise.all((s.jobs ?? []).map(r => fs.writeFile(join(jobsDir(home), `${r.id}.json`), JSON.stringify({ prompt: 'x', timeoutSec: 3600, seq: 0, events: 0, eventBytes: 0, beatAt: NOW, claimedAt: r.status === 'queued' ? undefined : NOW, ...r }))))
  const dir = authDir(home)
  await fs.mkdir(dir, { recursive: true, mode: 0o700 })
  if (s.local) await fs.writeFile(join(home, 'local-jobs.json'), JSON.stringify({ enabled: s.local.enabled ?? true }))
  let now = NOW
  const clock = () => now
  const commands = createWorkerCommandService({ home, authDirPath: dir, now: clock, log: () => {} })
  for (const [name, info] of Object.entries(s.workers ?? {})) {
    const inv = await createInvite(dir, name)
    if (!inv.ok) throw new Error(inv.error)
    const got = await consumeInvite(dir, inv.token, { nodeId: name, publicKey: newWorkerKeys().publicKey }, Date.now())
    if (!got.ok) throw new Error(got.error)
    now = NOW - (s.quiet?.[name] ?? 0)
    if (info) await commands.reportInfo(name, info, got.worker.tokenHash)
    now = NOW
  }
  for (const name of s.off ?? []) await setWorkerTakesJobs(dir, name, false)
  if (s.cloud) await fs.writeFile(join(dir, 'cloud-accounts.json'), JSON.stringify({ accounts: s.cloud }))
  const jobs = createJobService({ home, authDirPath: dir, botDir: async () => null, now: clock, log: () => {}, localEnabled: async () => !!s.local && (s.local.enabled ?? true) })
  const local = s.local
  const opts = {
    seeyouraiHome: home, jobs, identify: async () => null, workerCommands: commands, localVersion: () => null, now: clock, log: () => {},
    localBrowser: async () => false, localGpu: async () => false, localPlatform: () => 'linux',
    hidden: (ref: { name?: string }) => (s.hidden?.includes(ref.name ?? '') ? { name: ref.name! } : undefined),
    ...(local ? { localJobs: { status: async () => ({ enabled: local.enabled ?? true, running: local.running ?? [], room: local.room === undefined ? 4 : local.room, maxAtOnce: 16, ...(local.over ? { over: local.over } : {}) }) } } : {}),
  }
  const ask = async (query = '', ctx: object = OWNER) => {
    const req = new Request(`http://127.0.0.1:4300/api/jobs/overview?since=${NOW - 600 * MIN}${query}`)
    return (await (await jobRoutes(req, new URL(req.url), ctx as never, opts as never))!.json()) as JobsOverview
  }
  return { ask, jobs, close: () => commands.close() }
}

async function glance(s: Setup, query = '', ctx: object = OWNER) {
  const r = await rig(s)
  try { return await r.ask(query, ctx) } finally { r.close() }
}

const lines = (p: JobsOverview) => Object.fromEntries(p.table!.map(r => [r.name, `${runningWords(r)} / ${freeWords(r)} / ${r.waiting}`]))
const heads = (p: JobsOverview) => p.queue!.map(g => { const w = groupWords(g); return w.why ? `${w.what}: ${w.why}` : w.what })
const account = (name: string, o: Record<string, unknown> = {}) => ({ name, label: 'owner@example.com', maxAtOnce: 3, routines: [{ repo: 'https://github.com/example/shop', address: 'https://api.anthropic.com/x', token: 't', addedAt: 1 }], ...o })

describe('the table of computers', () => {
  const FLEET: Setup = {
    jobs: [job('j-aaaaaarun1'), job('j-aaaaaarun2', { worker: 'demo-busy' }), job('j-aaaaaarun3', { worker: 'demo-full' }), job('j-aaaaaarun4', { worker: 'demo-low' }), job('j-aaaaaaclone', { worker: 'demo-idle', clone: { id: 'i-1' } }), queued('j-aaaaaawait', { worker: 'demo-busy' })],
    workers: {
      'demo-mac': report(), 'demo-idle': report(), 'demo-busy': report({ cpu: 0.83 }), 'demo-full': report({ free: 3 }), 'demo-low': report({ disk: 2 }),
      'demo-away': report(), 'demo-never': null, 'demo-paused': report({ selfCheck: false }), 'demo-off': report(), 'demo-hidden': report(),
    },
    quiet: { 'demo-away': 3 * 60 * MIN }, off: ['demo-off'], hidden: ['demo-hidden'], local: { room: 4 },
  }

  test('each computer says how many more it would start, and why none; idle ones show, hidden ones do not', async () => {
    const got = lines(await glance(FLEET))
    expect(got['demo-busy']).toBe('1 of 10 / 0 · CPU 83% / 1')
    expect(got['demo-full']).toBe('1 of 10 / 0 · memory 91% / 0')
    expect(got['demo-low']).toBe('1 of 10 / 0 · disk low / 0')
    expect(got['demo-away']).toBe('0 of 10 / 0 · away 3h / 0')
    expect(got['demo-never']).toBe('0 of 10 / 0 · away / 0')
    expect(got['demo-paused']).toBe('0 of 10 / 0 · paused / 0')
    expect(got['demo-off']).toBe('0 of 10 / 0 · off for jobs / 0')
    expect(got['demo-idle']).toBe('0 of 10 / 5 / 0')
    expect(got['this-computer']).toBe('0 of 16 / 4 / 0')
    expect(got['demo-hidden']).toBeUndefined()
  })

  test('jobs that started after a computer\'s last report count as well; an idle one takes a job however little disk it has', async () => {
    const started = (n: number, claimedAt: number) => Array.from({ length: n }, (_, i) => job(`j-aaaaaas${i}`, { claimedAt }))
    const free = async (jobs: Rec[]) => (await glance({ jobs, workers: { 'demo-mac': report({ cpu: 0 }) } })).table![0]!.free
    // In its report already, or not yet: what the second lot will use is taken off.
    const [reported, since] = [await free(started(4, NOW - 5 * MIN)), await free(started(4, NOW + 1))]
    expect(since).toBeLessThan(reported)
    // Enough of them take it all: that is what is said, and the mover counts the same.
    const many = await glance({ jobs: [...started(7, NOW + 1), queued('j-aaaaaawaits', { worker: 'demo-off' })], workers: { 'demo-mac': report(), 'demo-off': report() }, off: ['demo-off'] })
    expect(many.table!.find(r => r.name === 'demo-mac')).toMatchObject({ free: 0, why: '7 just started' })
    expect(offerWords(many.queue![0]!.jobs[0]!)).toBeNull()
    // After a minute the worker itself counts them no more, however old its last report: a job waiting elsewhere is sent there.
    const old = { ...report(), collectedAt: NOW - 9.5 * MIN }
    const later = await glance({ jobs: [...started(7, NOW - 9 * MIN), queued('j-aaaaaawaits', { worker: 'demo-off' })], workers: { 'demo-mac': old, 'demo-off': report() }, off: ['demo-off'] })
    expect(later.table!.find(r => r.name === 'demo-mac')!.free).toBeGreaterThan(0)
    expect(offerWords(later.queue![0]!.jobs[0]!)).toBe('moves to demo-mac by itself')
    expect(lines(await glance({ jobs: [], workers: { 'demo-low': report({ disk: 2 }) } }))['demo-low']).toBe('0 of 10 / 1 / 0')
  })

  test('a hidden computer with a job on it still has no row', async () => {
    const p = await glance({ jobs: [job('j-aaaaaahid', { worker: 'demo-hidden' })], workers: { 'demo-hidden': report(), 'demo-mac': report() }, hidden: ['demo-hidden'] })
    expect(p.table!.map(r => r.name)).toEqual(['demo-mac'])
  })

  test('rows with work waiting come first, then by name, this computer and the cloud alike', async () => {
    const p = await glance({ ...FLEET, jobs: [queued('j-aaaaaaw1', { worker: 'this-computer', placed: undefined }), queued('j-aaaaaaw2', { worker: 'demo-off' })], cloud: [account('main')] })
    expect(p.table!.map(r => r.name)).toEqual(['demo-off', 'this-computer', 'cloud.main', 'demo-away', 'demo-busy', 'demo-full', 'demo-idle', 'demo-low', 'demo-mac', 'demo-never', 'demo-paused'])
  })

  test('in use, a full computer and one with no report of its machine', async () => {
    const running = (w: string, n: number) => Array.from({ length: n }, (_, i) => job(`j-aaaaaa${w.slice(5)}${i}`, { worker: w }))
    const p = await glance({ jobs: [...running('demo-used', 3), ...running('demo-mac', 10)], workers: { 'demo-used': report({ inUse: true }), 'demo-mac': report() }, local: { enabled: false } })
    expect(lines(p)).toEqual({ 'demo-mac': '10 of 10 / 0 / 0', 'demo-used': '3 of 10 / 0 · in use / 0' })
  })

  test('what a machine is doing is for the owner only', async () => {
    const p = await glance({ jobs: [job('j-aaaaaarun2', { worker: 'demo-busy' }), queued('j-aaaaaawait', { worker: 'demo-busy' })], workers: { 'demo-busy': report({ cpu: 0.83 }) } }, '', OTHER)
    expect(lines(p)['demo-busy']).toBe('1 of 10 / 0 · busy / 1')
    expect(JSON.stringify(p.queue) + JSON.stringify(p.table)).not.toContain('83%')
  })

  test('this computer in Auto says what holds it', async () => {
    const p = await glance({ jobs: [job('j-aaaaaarun1', { worker: 'this-computer' })], local: { running: ['j-aaaaaarun1'], room: 0, over: { memory: 91.2 } } })
    expect(lines(p)['this-computer']).toBe('1 of 16 / 0 · memory 91% / 0')
  })

  test('a cloud account has its own places, and goes by its short name, never its email', async () => {
    const p = await glance({ jobs: [job('j-aaaaaac1', { worker: 'cloud.main' }), queued('j-aaaaaac2', { worker: 'cloud.other', placed: undefined, repo: 'https://github.com/example/shop' })], cloud: [account('main'), account('other', { off: true })] })
    expect(lines(p)).toEqual({ 'cloud.other': '0 of 3 / 0 · off for jobs / 1', 'cloud.main': '1 of 3 / 2 / 0' })
    expect(p.table!.map(r => computerShort(r.name))).toEqual(['cloud.other', 'cloud.main'])
    expect(JSON.stringify([p.table, p.queue])).not.toContain('owner@')
  })

  test('the agent filter narrows the queue and not the table; the computer filter narrows both', async () => {
    const s: Setup = { jobs: [job('j-aaaaaarun1', { agent: 'gardenbot' }), queued('j-aaaaaaw1', { agent: 'gardenbot' }), queued('j-aaaaaaw2')], workers: { 'demo-mac': report(), 'demo-linux': report() } }
    const p = await glance(s, '&agent=helperbot')
    expect(p.table!.map(r => [r.name, r.running, r.waiting])).toEqual([['demo-mac', 1, 2], ['demo-linux', 0, 0]])
    expect(p.queue!.flatMap(g => g.jobs.map(j => j.id))).toEqual(['j-aaaaaaw2'])
    expect((await glance(s, '&computer=demo-linux')).table!.map(r => r.name)).toEqual(['demo-linux'])
  })
})

describe('the queue', () => {
  test('a job that was moved to run next stands first, and says who moved it', async () => {
    const p = await glance({ workers: { 'demo-off': null }, jobs: [queued('j-aaaaaafirst', { worker: 'demo-off', createdAt: NOW - 20 * MIN, placed: undefined }), queued('j-aaaaaanext', { worker: 'demo-off', createdAt: NOW - 5 * MIN, placed: undefined, lineAt: NOW - 60 * MIN, movedUp: { by: 'the owner', at: NOW } })] })
    const rows = p.queue!.find(g => g.computer === 'demo-off')!.jobs
    expect(rows.map(r => [r.id, r.place])).toEqual([['j-aaaaaanext', 1], ['j-aaaaaafirst', 2]])
    const words = rows.map(r => queuedFacts(p.waiting.find(j => j.id === r.id)!, r, NOW))
    expect(words[0]).toContain('Runs next, moved by the owner')
    expect(words[0]).not.toContain('next in line')
    expect(words[1]).toContain('2nd in line')
  })

  test('grouped by what they wait for, the largest first, with each one\'s place in its line', async () => {
    const p = await glance({
      jobs: [
        job('j-aaaaaarun1', { worker: 'demo-busy' }),
        queued('j-aaaaaaa', { worker: 'demo-busy', createdAt: NOW - 14 * MIN }), queued('j-aaaaaab', { worker: 'demo-busy', createdAt: NOW - 9 * MIN }),
        queued('j-aaaaaac', { worker: 'demo-away', createdAt: NOW - 50 * MIN }),
        queued('j-aaaaaad', { worker: 'demo-busy', interrupted: { at: NOW - 5 * MIN, limit: { worker: 'demo-busy', at: NOW - 5 * MIN, times: 1, most: NOW + 99 * MIN, holds: [{ worker: 'demo-busy', at: NOW - 5 * MIN, until: NOW + 60 * MIN }] } } }),
      ],
      workers: { 'demo-busy': report({ cpu: 0.83 }), 'demo-away': report() }, quiet: { 'demo-away': 3 * 60 * MIN },
    })
    expect(heads(p)).toEqual([
      '2 wait for demo-busy: CPU 83%, takes the next job when one more fits under 80%',
      '1 waits for the plan of demo-busy to have room',
      '1 waits for demo-away: away 3h, starts when it is back',
    ])
    expect(p.queue![0]!.jobs.map(j => [j.id, j.place])).toEqual([['j-aaaaaaa', 1], ['j-aaaaaab', 2]])
    expect(queuedFacts(p.waiting.find(j => j.id === 'j-aaaaaab')!, p.queue![0]!.jobs[1]!, NOW)).toEqual(['waited 9m', '2nd in line', 'any computer'])
  })

  test('each job says why only there', async () => {
    const at = { worker: 'demo-off' }
    const p = await glance({
      jobs: [
        queued('j-aaaaaanamed', { ...at, placed: undefined }), queued('j-aaaaaahere', { worker: 'this-computer', placed: undefined }),
        queued('j-aaaaaaneeds', { ...at, needs: ['mac', 'gpu', 'browser', 'local-model', 'linux'] }), queued('j-aaaaaanot', { ...at, notOn: ['demo-mac', 'demo-hidden'] }),
        queued('j-aaaaaahelp', { ...at, helper: { of: 'j-aaaaaanamed', commit: 'abc' }, parent: 'j-aaaaaanamed' }), queued('j-aaaaaaany', at), queued('j-aaaaaalocal', { ...at, harness: 'ollama' }),
      ],
      workers: { 'demo-off': report(), 'demo-mac': report(), 'demo-hidden': report() }, off: ['demo-off'], hidden: ['demo-hidden'], local: { room: 0, running: [] },
    })
    const why = Object.fromEntries(p.queue!.flatMap(g => g.jobs).map(q => [q.id, queuedFacts(p.waiting.find(j => j.id === q.id)!, q, NOW).filter(w => !/^waited | in line$/.test(w)).join(', ')]))
    expect(why).toMatchObject({
      'j-aaaaaanamed': 'sent there by name', 'j-aaaaaahere': 'only on this computer', 'j-aaaaaaneeds': 'needs a Mac, needs a graphics chip, needs a browser, needs a local model, needs Linux',
      'j-aaaaaanot': 'not on demo-mac', 'j-aaaaaahelp': 'reviews another job, only a computer you trust', 'j-aaaaaaany': 'any computer', 'j-aaaaaalocal': 'needs a local model',
    })
  })

  test('a job that could go to a free computer says so; a named one, or one whose needs nobody else meets, does not; nothing moves', async () => {
    const r = await rig({
      jobs: [
        queued('j-aaaaaamoves', { worker: 'demo-off', createdAt: NOW - 20 * MIN }), queued('j-aaaaaanamed', { worker: 'demo-off', placed: undefined }),
        queued('j-aaaaaamac', { worker: 'demo-off', needs: ['mac'] }), queued('j-aaaaaafresh', { worker: 'demo-mac', createdAt: NOW - 1000 }),
      ],
      workers: { 'demo-off': report(), 'demo-linux': report(), 'demo-mac': report({ os: 'macOS', cpu: 0.99 }) }, off: ['demo-off'],
    })
    try {
      const rows = Object.fromEntries((await r.ask()).queue!.flatMap(g => g.jobs).map(q => [q.id, offerWords(q)]))
      expect(rows['j-aaaaaamoves']).toBe('moves to demo-linux by itself')
      expect(rows['j-aaaaaanamed']).toBeNull()
      expect(rows['j-aaaaaamac']).toBeNull()
      expect((await r.jobs.list()).map(j => [j.id, j.worker]).sort()).toEqual([['j-aaaaaafresh', 'demo-mac'], ['j-aaaaaamac', 'demo-off'], ['j-aaaaaamoves', 'demo-off'], ['j-aaaaaanamed', 'demo-off']])
    } finally { r.close() }
  })

  test('a free place is said of the job that gets it, also when the page lists others only; one job for each computer at a time', async () => {
    const at = { worker: 'demo-off' }
    const fleet: Setup = {
      jobs: [
        queued('j-aaaaaafirst', { ...at, agent: 'gardenbot', createdAt: NOW - 30 * MIN }), queued('j-aaaaaasecond', { ...at, createdAt: NOW - 20 * MIN }), queued('j-aaaaaathird', { ...at, createdAt: NOW - 10 * MIN }),
      ],
      workers: { 'demo-off': report(), 'demo-linux': report() }, off: ['demo-off'],
    }
    const said = (p: JobsOverview) => Object.fromEntries(p.queue!.flatMap(g => g.jobs).map(q => [q.id, offerWords(q)]))
    expect(said(await glance(fleet))).toEqual({ 'j-aaaaaafirst': 'moves to demo-linux by itself', 'j-aaaaaasecond': null, 'j-aaaaaathird': null })
    expect(said(await glance(fleet, '&agent=helperbot'))).toEqual({ 'j-aaaaaasecond': null, 'j-aaaaaathird': null })
  })

  test('one left alone for its first minute does not take the last free place from the job that is sent there', async () => {
    // demo-linux has one place; demo-mac has room for its own next job, demo-off is switched off.
    const p = await glance({
      jobs: [...Array.from({ length: 9 }, (_, i) => job(`j-aaaaaar${i}`, { worker: 'demo-linux', claimedAt: NOW - 5 * MIN })), queued('j-aaaaaafresh', { createdAt: NOW - 1000, movedUp: { at: NOW } }), queued('j-aaaaaamover', { worker: 'demo-off', createdAt: NOW - 20 * MIN })],
      workers: { 'demo-mac': report(), 'demo-linux': report({ cpu: 0.05 }), 'demo-off': report() }, off: ['demo-off'],
    })
    const said = Object.fromEntries(p.queue!.flatMap(g => g.jobs).map(q => [q.id, offerWords(q)]))
    expect(said['j-aaaaaamover']).toMatch(/^moves to demo-(linux|mac) by itself$/)
  })

  test('a job held for its plan is in no line; a reviewer where the trust is gone waits for a computer you trust', async () => {
    const held = { at: NOW - 5 * MIN, limit: { worker: 'demo-mac', at: NOW - 5 * MIN, times: 1, most: NOW + 99 * MIN, holds: [{ worker: 'demo-mac', at: NOW - 5 * MIN, until: NOW + 60 * MIN }] } }
    const p = await glance({
      jobs: [queued('j-aaaaaaheld', { interrupted: held }), job('j-aaaaaaparent', { worker: 'demo-linux' }), queued('j-aaaaaahelp', { helper: { of: 'j-aaaaaaparent', commit: 'abc' }, parent: 'j-aaaaaaparent' })],
      workers: { 'demo-mac': report(), 'demo-linux': report() },
    })
    const rows = p.queue!.flatMap(g => g.jobs)
    expect(rows.find(r => r.id === 'j-aaaaaaheld')!.place).toBeUndefined()
    expect(queuedFacts(p.waiting.find(j => j.id === 'j-aaaaaaheld')!, rows.find(r => r.id === 'j-aaaaaaheld')!, NOW).join()).not.toContain('line')
    expect(heads(p)).toContain('1 waits for a computer you trust')
    expect(rows.find(r => r.id === 'j-aaaaaahelp')!.place).toBeUndefined()
    // It is not handed out there, so the job behind it is next.
    const q = await glance({ jobs: [job('j-aaaaaaparent', { worker: 'demo-linux' }), queued('j-aaaaaahelp', { helper: { of: 'j-aaaaaaparent', commit: 'abc' }, parent: 'j-aaaaaaparent' }), queued('j-aaaaaanext')], workers: { 'demo-mac': report(), 'demo-linux': report() } })
    expect(q.queue!.flatMap(g => g.jobs).find(r => r.id === 'j-aaaaaanext')!.place).toBe(1)
  })

  test('one whose own computer has room, and only just asked, could run elsewhere but is not moved yet', async () => {
    const p = await glance({ jobs: [queued('j-aaaaaafresh', { worker: 'demo-mac', createdAt: NOW - 1000 })], workers: { 'demo-mac': report(), 'demo-linux': report() } })
    expect(offerWords(p.queue![0]!.jobs[0]!)).toBe('could run on demo-linux now')
  })
})

describe('the page', () => {
  const draw = async (p: JobsOverview, props: object = {}) => {
    const { JobsLists } = await import(`../src/ui/${'components/JobsList.tsx'}`)
    return renderToStaticMarkup(createElement(JobsLists, { data: p, now: NOW, onMore: () => {}, ...props }))
  }
  const BASE: Setup = { jobs: [job('j-aaaaaarun1', { worker: 'demo-busy' }), queued('j-aaaaaawait', { worker: 'demo-busy' })], workers: { 'demo-busy': report({ cpu: 0.83 }), 'demo-idle': report() } }

  test('the table, then the grouped queue; free places beside waiting work are marked', async () => {
    const p = await glance(BASE)
    expect([...freeElsewhere(p.table!)]).toEqual(['demo-idle'])
    const html = await draw(p)
    const at = ['>Computers<', 'demo-idle', 'Running now', '1 waits for demo-busy', 'sent there by name', 'Finished lately'].map(w => html.indexOf(w))
    expect(html).toContain('0 · CPU 83%')
    expect(at[0]).toBeGreaterThanOrEqual(0)
    expect(html.indexOf('jobs-queue-group')).toBeGreaterThan(html.indexOf('jobs-computers'))
    expect(html).not.toContain('Counts every agent')
    expect(await draw(p, { everyAgent: true })).toContain('Counts every agent&#x27;s jobs.')
    expect(await draw(p, { bot: 'helperbot' })).not.toContain('jobs-computers')
  })

  test('with no job at all the computers still show', async () => {
    const html = await draw(await glance({ workers: { 'demo-idle': report() } }))
    expect(html).toContain('jobs-computer-demo-idle')
    expect(html).toContain('No jobs yet.')
  })

  test('an answer without the new fields shows the plain list', async () => {
    const { table: _t, queue: _q, ...old } = await glance(BASE)
    const html = await draw(old as JobsOverview)
    expect(html).not.toContain('jobs-computers')
    expect(html).toContain('in the order they start')
    expect(html).toContain('queued on demo-busy, behind 1 job')
  })
})
