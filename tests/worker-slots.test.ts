// a worker runs several jobs at once, as many as its owner allows (docs/WORKERS.md "Job slots").
// The owner's setting lives on the primary (workers.json), reaches the worker as the claim cap and a response header, and
// the worker holds one lock per running job so that an update (which takes every lock) waits for all of them.
// Invented names, injected clock, no sleeps.
import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { chmod, mkdir, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authDir } from '../src/access/auth-store.ts'
import { generateSelfSignedCert } from '../src/lib/core/x509-self-signed.ts'
import type { Tailnet, TailnetNode } from '../src/access/host-credential.ts'
import { createJobService } from '../src/workers/job-files.ts'
import { createWorkerCommandService } from '../src/workers/worker-commands.ts'
import { capacityHeader, clampSlots, consumeInvite, createInvite, DEFAULT_CAPACITY, loadWorkers, parseCapacityHeader, sanitizeCapacity, setWorkerCapacity, setWorkerSlots, workerCapacity, workerSlots } from '../src/workers/worker-tokens.ts'
import { newWorkerKeys, spkiPin } from '../src/workers/worker-trust.ts'
import { pickPlacement, type PlacementCandidate } from '../src/workers/placement.ts'
import { jobRoutes } from '../src/workers/job-routes.ts'
import { jobSlotsHeld, MAX_JOB_SLOTS, tryAllJobSlots, tryJobSlot } from '../src/workers/worker-maintenance.ts'
import { runWorker } from '../src/workers/worker-agent.ts'
import { runWorkerCli, slotsWords } from '../src/workers/worker-cli.ts'
import { placementCandidates } from '../src/workers/job-placement.ts'
import { primaryPath } from '../src/workers/worker-primary.ts'
import type { PrimaryFile } from '../src/workers/worker-types.ts'

// Every test here must end in seconds; a hang is a failure, not a wait.
setDefaultTimeout(15_000)

const temps: string[] = []
afterAll(async () => { for (const d of temps) await rm(d, { recursive: true, force: true }) })
const temp = async (p: string) => { const d = await mkdtemp(join(tmpdir(), p)); temps.push(d); return d }

async function rig() {
  const home = await temp('syai-slots-')
  const dir = authDir(home)
  const inv = await createInvite(dir, 'demo-mac')
  if (!inv.ok) throw new Error(inv.error)
  const got = await consumeInvite(dir, inv.token, { nodeId: 'nw', publicKey: newWorkerKeys().publicKey }, Date.now())
  if (!got.ok) throw new Error(got.error)
  const clock = { t: 1_800_000_000_000 }
  const jobs = createJobService({ home, authDirPath: dir, botDir: async () => null, now: () => clock.t })
  const workerCommands = createWorkerCommandService({ home, authDirPath: dir, now: () => clock.t, log: () => {} })
  const worker = { name: 'demo-mac', tokenHash: got.worker.tokenHash }
  const localJobs = { status: async () => ({ enabled: false, running: [], max: 1 }) } as never
  const opts = { seeyouraiHome: home, jobs, identify: async () => null, workerCommands, localJobs, now: () => clock.t, log: () => {} }
  const as = async (ctx: object, path: string, init: RequestInit = {}) => {
    const req = new Request(`http://127.0.0.1:4300${path}`, init)
    return jobRoutes(req, new URL(req.url), ctx as never, opts)
  }
  const call = (path: string, init: RequestInit = {}) => as({ via: 'worker', signIn: false, worker }, path, init)
  const asOwner = (path: string, init: RequestInit = {}) => as({ access: 'full', via: 'session', signIn: true }, path, init)
  const asBot = (path: string, init: RequestInit = {}) => as({ access: 'bot', via: 'session', signIn: true }, path, init)
  const post = (body: unknown): RequestInit => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const make = async (prompt: string) => { const m = await jobs.create({ worker: 'demo-mac', prompt }); if (!m.ok) throw new Error(m.error); return m.job }
  return { home, dir, clock, jobs, workerCommands, call, asOwner, asBot, post, make, candidates: () => placementCandidates(opts) }
}

describe('the slot setting', () => {
  test('a worker with no setting is in Auto up to 10; a number is clamped to 1..10', async () => {
    expect([0, -3, 1, 4, 10, 11, 99, NaN, 2.9, 'x'].map(clampSlots)).toEqual([1, 1, 1, 4, 10, 10, 10, 1, 2, 1])
    expect(sanitizeCapacity({ memoryPct: 5, cpuPct: 500, minFreeDiskGb: -4, cap: 50 })).toEqual({ auto: true, cap: 10, memoryPct: 10, cpuPct: 95, minFreeDiskGb: 0, inUseCap: 3 })
    expect(parseCapacityHeader(capacityHeader({ auto: true, cap: 4, memoryPct: 70, cpuPct: 60, minFreeDiskGb: 20, inUseCap: 2 }))).toEqual({ auto: true, cap: 4, memoryPct: 70, cpuPct: 60, minFreeDiskGb: 20, inUseCap: 2 })
    expect(parseCapacityHeader(null)).toBeNull()
    const r = await rig()
    try {
      expect(workerCapacity((await loadWorkers(r.dir)).workers[0])).toEqual(DEFAULT_CAPACITY)
      expect((await setWorkerSlots(r.dir, 'demo-mac', 99))).toMatchObject({ auto: false, cap: 10 })
      expect(workerSlots((await loadWorkers(r.dir)).workers[0])).toBe(10)
      expect(await setWorkerSlots(r.dir, 'demo-mac', 1)).toMatchObject({ auto: false, cap: 1 })
      expect(await setWorkerCapacity(r.dir, 'demo-mac', { auto: true, cap: 3, memoryPct: 70 })).toMatchObject({ auto: true, cap: 3, memoryPct: 70, cpuPct: 80 })
      expect(await setWorkerSlots(r.dir, 'nobody', 3)).toBeNull()
    } finally { r.workerCommands.close() }
  })

  test('only the owner session changes it over the dashboard; anyone may read it', async () => {
    const r = await rig()
    try {
      expect((await r.asBot('/api/workers/demo-mac/slots', r.post({ slots: 4 })))!.status).toBeGreaterThanOrEqual(400)
      expect((await r.call('/api/workers/demo-mac/slots', r.post({ slots: 4 })))!.status).toBeGreaterThanOrEqual(400)
      expect(workerCapacity((await loadWorkers(r.dir)).workers[0])).toEqual(DEFAULT_CAPACITY)
      const ok = await r.asOwner('/api/workers/demo-mac/slots', r.post({ slots: 40 }))
      expect(ok!.status).toBe(200)
      expect(await ok!.json()).toMatchObject({ slots: 10, capacity: { auto: false, cap: 10 } })
      expect((await r.asOwner('/api/workers/demo-mac/slots', r.post({ slots: 'many' })))!.status).toBe(400)
      expect((await r.asOwner('/api/workers/nobody/slots', r.post({ slots: 2 })))!.status).toBe(404)
      const list = (await (await r.asOwner('/api/workers'))!.json()) as { workers: { slots: number; busy: number }[] }
      expect(list.workers[0]).toMatchObject({ slots: 10, busy: 0 })
    } finally { r.workerCommands.close() }
  })

  test('the CLI shows it, and setting it is the owner\'s', async () => {
    const r = await rig()
    try {
      const out: string[] = []
      const cli = (args: string[], ownerCheck: () => Promise<string | null>) => runWorkerCli(args, { port: 1, home: r.home, ownerCheck, write: (x: string) => { out.push(x) } } as never)
      expect(await cli(['slots', 'demo-mac'], async () => null)).toBe(0)
      expect(out.join('')).toContain('Auto, up to 10 at once')
      expect(await cli(['slots', 'demo-mac', '4'], async () => 'sign in first')).toBe(1)
      expect(workerCapacity((await loadWorkers(r.dir)).workers[0])).toEqual(DEFAULT_CAPACITY)
      expect(await cli(['slots', 'demo-mac', '4'], async () => null)).toBe(0)
      expect(workerCapacity((await loadWorkers(r.dir)).workers[0])).toMatchObject({ auto: false, cap: 4 })
      expect(await cli(['slots', 'demo-mac', 'auto', '--cap', '6', '--memory', '70', '--cpu', '60', '--disk', '20'], async () => null)).toBe(0)
      expect(workerCapacity((await loadWorkers(r.dir)).workers[0])).toEqual({ auto: true, cap: 6, memoryPct: 70, cpuPct: 60, minFreeDiskGb: 20, inUseCap: 3 })
      expect(await cli(['slots', 'demo-mac', 'lots'], async () => null)).toBe(1)
      expect(slotsWords(2, { ...DEFAULT_CAPACITY, auto: true })).toBe('2 of up to 10 running')
      expect(slotsWords(1, { ...DEFAULT_CAPACITY, auto: false, cap: 1 })).toBeNull()
    } finally { r.workerCommands.close() }
  })
})

describe('the primary hands a worker up to its slots', () => {
  test('one slot (the default): the second job waits until the first is done', async () => {
    const r = await rig()
    try {
      await setWorkerSlots(r.dir, 'demo-mac', 1)
      const a = await r.make('first'), b = await r.make('second')
      const one = await r.call('/api/worker/next?wait=0')
      expect(one!.headers.get('x-worker-slots')).toBe('1')
      const first = ((await one!.json()) as { job: { id: string } }).job.id
      expect([a.id, b.id]).toContain(first)
      const none = await r.call('/api/worker/next?wait=0')
      expect(none!.status).toBe(204)
      expect(none!.headers.get('x-worker-slots')).toBe('1')
      expect(parseCapacityHeader(none!.headers.get('x-worker-capacity'))).toMatchObject({ auto: false, cap: 1 })
      expect((await r.jobs.get(first === a.id ? b.id : a.id))!.status).toBe('queued')
    } finally { r.workerCommands.close() }
  })

  test('two slots: both are handed out, the third waits; a finished job frees a slot', async () => {
    const r = await rig()
    try {
      await setWorkerSlots(r.dir, 'demo-mac', 2)
      const a = await r.make('first'), b = await r.make('second'), c = await r.make('third')
      const got: { id: string; jobKey: string }[] = []
      for (let i = 0; i < 2; i++) {
        const res = await r.call('/api/worker/next?wait=0')
        expect(res!.headers.get('x-worker-slots')).toBe('2')
        got.push(((await res!.json()) as { job: { id: string; jobKey: string } }).job)
      }
      const left = [a, b, c].find(j => !got.some(g => g.id === j.id))!
      expect((await r.call('/api/worker/next?wait=0'))!.status).toBe(204)
      expect((await r.jobs.get(left.id))!.status).toBe('queued')
      // The first finishes on its own: the other keeps running, and the third is handed out.
      const fin = await r.call(`/api/worker/jobs/${got[0]!.id}/finish`, { method: 'POST', headers: { 'x-job-key': got[0]!.jobKey, 'content-type': 'application/json' }, body: JSON.stringify({ status: 'done', result: 'ok', exitCode: 0 }) })
      expect(fin!.status).toBe(200)
      expect((await r.jobs.get(got[1]!.id))!.status).not.toBe('done')
      const third = await r.call('/api/worker/next?wait=0')
      expect(((await third!.json()) as { job: { id: string } }).job.id).toBe(left.id)
    } finally { r.workerCommands.close() }
  })

  test('cancelling one job does not touch the other', async () => {
    const r = await rig()
    try {
      await setWorkerSlots(r.dir, 'demo-mac', 2)
      const a = await r.make('first'), b = await r.make('second')
      const keys: Record<string, string> = {}
      for (let i = 0; i < 2; i++) { const j = ((await (await r.call('/api/worker/next?wait=0'))!.json()) as { job: { id: string; jobKey: string } }).job; keys[j.id] = j.jobKey }
      await r.jobs.cancel(a.id, 'example')
      const beat = (id: string) => r.call(`/api/worker/jobs/${id}/events`, { method: 'POST', headers: { 'x-job-key': keys[id]!, 'content-type': 'application/json' }, body: JSON.stringify({ seq: 1, events: [] }) }).then(x => x!.json()) as Promise<{ cancel: boolean }>
      expect((await beat(a.id)).cancel).toBe(true)
      expect((await beat(b.id)).cancel).toBe(false)
    } finally { r.workerCommands.close() }
  })
})

describe('placement and the worker list', () => {
  const cand = (computer: string, busy: number, slots?: number): PlacementCandidate => ({ computer, available: true, harnesses: ['claude'], busy, ...(slots ? { slots } : {}) })
  test('a worker with a free slot is picked before one whose slots are all busy', () => {
    const p = pickPlacement({ model: 'opus' }, [cand('demo-linux', 1), cand('demo-mac', 3, 4)])
    expect(p).toMatchObject({ ok: true, computer: 'demo-mac' })
    const q = pickPlacement({ model: 'opus' }, [cand('demo-linux', 0), cand('demo-mac', 4, 4)])
    expect(q).toMatchObject({ ok: true, computer: 'demo-linux' })
    // Both free: the emptier one, by share of slots.
    const s = pickPlacement({ model: 'opus' }, [cand('demo-linux', 1, 2), cand('demo-mac', 1, 4)])
    expect(s).toMatchObject({ ok: true, computer: 'demo-mac' })
  })

  test('the candidates carry the slot count, and the job count is per job', async () => {
    const r = await rig()
    try {
      await setWorkerSlots(r.dir, 'demo-mac', 3)
      await r.make('first'); await r.make('second')
      await r.call('/api/worker/next?wait=0'); await r.call('/api/worker/next?wait=0')
      const w = (await r.candidates()).find(c => c.computer === 'demo-mac')!
      expect(w).toMatchObject({ busy: 2, slots: 3, available: true })
      const list = (await (await r.asOwner('/api/workers'))!.json()) as { workers: { slots: number; busy: number }[] }
      expect(list.workers[0]).toMatchObject({ slots: 3, busy: 2 })
    } finally { r.workerCommands.close() }
  })
})

describe('a live instance and the job count', () => {
  test('a running instance does not fill a job slot in the candidates (claimNext does not count it either)', async () => {
    const r = await rig()
    try {
      await setWorkerSlots(r.dir, 'demo-mac', 1)
      const made = await r.jobs.create({ worker: 'demo-mac', prompt: 'be a copy', askedBy: 'helperbot', instance: 'i-00000001' })
      expect(made.ok).toBe(true)
      const got = await r.call('/api/worker/next?wait=0', { headers: { 'x-worker-features': 'package,job-tools,instance' } })
      expect(got!.status).toBe(200)
      const w = (await r.candidates()).find(c => c.computer === 'demo-mac')!
      expect(w.busy).toBe(0)
      await r.make('a real job')
      const next = await r.call('/api/worker/next?wait=0')
      expect(next!.status).toBe(200) // the slot really was free
    } finally { r.workerCommands.close() }
  })
})

describe('the worker\'s job locks', () => {
  test('each running job holds one; an update takes all of them or none', async () => {
    const home = await temp('syai-slotlocks-')
    expect(jobSlotsHeld(home)).toBe(0)
    const a = tryJobSlot(home)!, b = tryJobSlot(home)!
    expect(jobSlotsHeld(home)).toBe(2)
    expect(tryAllJobSlots(home)).toBeNull()
    expect(jobSlotsHeld(home)).toBe(2) // the failed try left nothing held
    a()
    expect(tryAllJobSlots(home)).toBeNull()
    b()
    const all = tryAllJobSlots(home)!
    expect(jobSlotsHeld(home)).toBe(MAX_JOB_SLOTS)
    expect(tryJobSlot(home)).toBeNull() // no job starts during an update
    all()
    expect(jobSlotsHeld(home)).toBe(0)
  })

  test('a job takes the first free slot, never more than the ones asked for', async () => {
    const home = await temp('syai-slotlocks-')
    const a = tryJobSlot(home, 2)!, b = tryJobSlot(home, 2)!
    expect(tryJobSlot(home, 2)).toBeNull()
    a(); b()
  })
  test('with no job of its own, a worker needs slot 0: an older release\'s update holds only that one', async () => {
    const home = await temp('syai-slotzero-')
    const oldUpdate = tryJobSlot(home, 1)! // what an older release's maintenance holds
    expect(tryJobSlot(home, MAX_JOB_SLOTS, true)).toBeNull()
    const slotOne = tryJobSlot(home, MAX_JOB_SLOTS) // the plain call would slip into slot 1
    expect(slotOne).not.toBeNull()
    slotOne!()
    oldUpdate()
    const mine = tryJobSlot(home, MAX_JOB_SLOTS, true)
    expect(mine).not.toBeNull()
    mine!()
  })

  test('the worker does not poll for a job while slot 0 is held by someone else', async () => {
    const home = await temp('syai-slotzerorun-')
    const { cert } = generateSelfSignedCert({ commonName: 'example', dnsNames: [], ipAddresses: [] })
    const file: PrimaryFile = { url: 'https://127.0.0.1:4303', pin: spkiPin(cert), cert, token: 'syaw_example', privateKey: newWorkerKeys().privateKey, primaryNodeId: PRIMARY.nodeId, name: 'demo-mac', joinedAt: 0 }
    await mkdir(join(home, 'worker'), { recursive: true })
    await writeFile(primaryPath(home), JSON.stringify(file))
    const oldUpdate = tryJobSlot(home, 1)!
    let polls = 0
    const f = async (url: string) => {
      await tick(1) // a real network call yields; a fake that answers at once would starve the test's own timers
      if (new URL(url).pathname === '/api/worker/next') { polls++; return new Response(null, { status: 204, headers: { 'x-worker-slots': '3' } }) }
      return new Response(null, { status: 204 })
    }
    const ac = new AbortController()
    const done = runWorker({ home, tailnet: net, fetch: f as never, botDirs: [], env: {}, userHome: home, pause: tick, log: () => {}, waitS: 0, signal: ac.signal })
    for (let i = 0; i < 20; i++) await new Promise(r => setTimeout(r, 5))
    expect(polls).toBe(0)
    oldUpdate()
    for (let i = 0; i < 200 && polls === 0; i++) await new Promise(r => setTimeout(r, 5))
    expect(polls).toBeGreaterThan(0)
    ac.abort()
    await done
  })
})

// ------------------------------------------------------------ the worker runs two jobs at once

/** The worker's waits, shortened to a few ms. It must be a real macrotask: a pause that resolves at once starves timers when the loop waits for a free slot (an endless microtask loop, the cause of an old hang here). */
const tick = (ms: number) => new Promise<void>(r => setTimeout(r, Math.min(ms, 5)))

const node = (o: Partial<TailnetNode>): TailnetNode => ({ nodeId: 'n?', userId: 'u1', tagged: false, name: 'x', hostname: 'x', ips: [], ...o })
const PRIMARY = node({ nodeId: 'np', name: 'demo-host', hostname: 'demo-host', ips: ['127.0.0.1'] })
const WORKER = node({ nodeId: 'nw', name: 'demo-mac', hostname: 'demo-mac', ips: ['100.64.0.2'] })
const net: Tailnet = { whois: async ip => [WORKER, PRIMARY].find(n => n.ips.includes(ip)) ?? null, status: async () => ({ self: WORKER, peers: [PRIMARY] }) }

/** A `claude` that says it started, then waits until the test lets its job go (a file named for the job's prompt). */
async function waitingClaude(dir: string): Promise<string> {
  const p = join(dir, 'waiting-claude')
  await writeFile(p, `#!/bin/bash
SEEN=${JSON.stringify(dir)}
IFS= read -r PROMPT || true
NAME=$(printf '%s' "$PROMPT" | tr -cd 'a-z')
touch "$SEEN/started-$NAME"
while [ ! -e "$SEEN/go-$NAME" ]; do sleep 0.05; done
echo '{"type":"result","subtype":"success","is_error":false,"result":"finished '"$NAME"'"}'
`)
  await chmod(p, 0o755)
  return p
}

describe('a two-slot worker', () => {
  test('runs two jobs at the same time, and they finish independently; a one-slot worker runs them one after the other', async () => {
    for (const slots of [2, 1]) {
      const home = await temp('syai-slotrun-')
      const scratch = await temp('syai-slotscratch-')
      const { cert } = generateSelfSignedCert({ commonName: 'example', dnsNames: [], ipAddresses: [] })
      const file: PrimaryFile = { url: 'https://127.0.0.1:4303', pin: spkiPin(cert), cert, token: 'syaw_example', privateKey: newWorkerKeys().privateKey, primaryNodeId: PRIMARY.nodeId, name: 'demo-mac', joinedAt: 0 }
      await mkdir(join(home, 'worker'), { recursive: true })
      await writeFile(primaryPath(home), JSON.stringify(file))
      const queue = ['alpha', 'beta'].map(n => ({ id: `j-${n}job`, prompt: n, jobKey: `key-${n}`, timeoutSec: 60 }))
      const finished: Record<string, string> = {}
      const cancelled = new Set<string>()
      const f = async (url: string): Promise<Response> => {
        const path = new URL(url).pathname
        if (path === '/api/worker/next') {
          const job = queue.shift()
          const headers = { 'x-worker-slots': String(slots) }
          if (job) return Response.json({ job }, { headers })
          return new Response(null, { status: 204, headers })
        }
        const m = /^\/api\/worker\/jobs\/(j-[a-z]+)\/(events|finish)$/.exec(path)
        if (m?.[2] === 'events') return Response.json({ cancel: cancelled.has(m[1]!) })
        return Response.json({ ok: true })
      }
      const finishes: Record<string, string> = {}
      const fetchWithFinish = async (url: string, init?: RequestInit) => {
        const m = /\/jobs\/(j-[a-z]+)\/finish$/.exec(new URL(url).pathname)
        if (m) finishes[m[1]!] = String(JSON.parse(String(init?.body)).result ?? '')
        return f(url)
      }
      const claudeBin = await waitingClaude(scratch)
      const ac = new AbortController()
      const done = runWorker({
        home, tailnet: net, claudeBin, userHome: scratch, botDirs: [], fetch: fetchWithFinish as never,
        env: { PATH: process.env.PATH, HOME: scratch }, pause: tick, log: () => {}, maxJobs: 2, waitS: 0, signal: ac.signal, platform: 'darwin',
      })
      const started = (n: string) => existsSync(join(scratch, `started-${n}`))
      const until = async (cond: () => boolean) => { for (let i = 0; i < 400 && !cond(); i++) await new Promise(r => setTimeout(r, 25)) }
      await until(() => started('alpha'))
      await until(() => started('beta') || slots === 1)
      expect(started('alpha')).toBe(true)
      expect(started('beta')).toBe(slots === 2) // one slot: beta has not started while alpha runs
      expect(jobSlotsHeld(home)).toBe(1 * (slots === 2 ? 2 : 1))
      // Let beta go first when it runs: it ends, alpha is still running.
      if (slots === 2) {
        await writeFile(join(scratch, 'go-beta'), '')
        await until(() => 'j-betajob' in finishes)
        expect(finishes['j-betajob']).toContain('finished beta')
        expect('j-alphajob' in finishes).toBe(false)
        await until(() => jobSlotsHeld(home) === 1) // its slot frees just after its finish is posted
        expect(jobSlotsHeld(home)).toBe(1)
      }
      await writeFile(join(scratch, 'go-alpha'), '')
      await until(() => 'j-alphajob' in finishes)
      if (slots === 1) { await until(() => started('beta')); await writeFile(join(scratch, 'go-beta'), '') }
      expect(await done).toEqual({ stopped: 'done' })
      expect(finishes['j-alphajob']).toContain('finished alpha')
      expect(finishes['j-betajob']).toContain('finished beta')
      expect(jobSlotsHeld(home)).toBe(0)
      void cancelled; void finished
    }
  }, 30_000)
})

describe('one job failing unexpectedly', () => {
  test('fails only that job: the sibling finishes and the worker ends normally', async () => {
    const home = await temp('syai-slotfail-')
    const scratch = await temp('syai-slotfailscratch-')
    const { cert } = generateSelfSignedCert({ commonName: 'example', dnsNames: [], ipAddresses: [] })
    const file: PrimaryFile = { url: 'https://127.0.0.1:4303', pin: spkiPin(cert), cert, token: 'syaw_example', privateKey: newWorkerKeys().privateKey, primaryNodeId: PRIMARY.nodeId, name: 'demo-mac', joinedAt: 0 }
    await mkdir(join(home, 'worker'), { recursive: true })
    await writeFile(primaryPath(home), JSON.stringify(file))
    const queue = ['alpha', 'beta'].map(n => ({ id: `j-${n}job`, prompt: n, jobKey: `key-${n}`, timeoutSec: 60 }))
    const finishes: Record<string, { status: string; result: string }> = {}
    const f = async (url: string, init?: RequestInit): Promise<Response> => {
      const path = new URL(url).pathname
      if (path === '/api/worker/next') {
        const job = queue.shift()
        const headers = { 'x-worker-slots': '2' }
        return job ? Response.json({ job }, { headers }) : new Response(null, { status: 204, headers })
      }
      const m = /^\/api\/worker\/jobs\/(j-[a-z]+)\/(events|finish)$/.exec(path)
      if (m?.[2] === 'finish') { const b = JSON.parse(String(init?.body)); if (!(m[1]! in finishes) || b.status === 'failed') finishes[m[1]!] ??= { status: b.status, result: String(b.result ?? '') } }
      return Response.json(m?.[2] === 'events' ? { cancel: false } : { ok: true })
    }
    const claude = join(scratch, 'quick-claude')
    await writeFile(claude, `#!/bin/bash\nIFS= read -r P || true\necho '{"type":"result","subtype":"success","is_error":false,"result":"all done"}'\n`)
    await chmod(claude, 0o755)
    const lines: string[] = []
    const outcome = await runWorker({
      home, tailnet: net, claudeBin: claude, userHome: scratch, botDirs: [], fetch: f as never,
      env: { PATH: process.env.PATH, HOME: scratch }, pause: tick, log: l => lines.push(l), maxJobs: 2, waitS: 0, platform: 'darwin',
      // The first job's bookkeeping blows up the moment it starts.
      onState: s => { if (s.job === 'j-alphajob' && s.state === 'started') throw new Error('boom') },
    })
    expect(outcome).toEqual({ stopped: 'done' })
    expect(lines.some(l => l.includes('j-alphajob') && l.includes('boom'))).toBe(true)
    expect(finishes['j-alphajob']?.status).toBe('failed')
    // The sibling ran its own course (its fake claude is not a full session, so it ends its own way, not with the worker's error).
    expect(finishes['j-betajob']?.result).toContain('all done')
    expect(finishes['j-betajob']?.result).not.toContain('unexpected error')
    expect(jobSlotsHeld(home)).toBe(0)
  })
})
