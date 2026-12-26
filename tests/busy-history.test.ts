// How busy each computer has been (workers/busy-history.ts): a file of a fixed size, gaps, a clock that jumps, what removes
// it, and who may read it. Invented names, temp homes, clocks the tests move.
import { describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { chmod, mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { createBackup } from '../src/backup/index.ts'
import { botRefs } from '../src/agents/index.ts'
import { busyHistoryDir, busyHistoryPath, createBusyHistory, forgetBusyHistory, keepBusyHistory, MAX_FILE_BYTES, readBusyPoints } from '../src/workers/busy-history.ts'
import { parseWorkerInfo } from '../src/workers/worker-commands.ts'
import { BUSY_MAX_POINTS, BUSY_SLOT_MS, type BusyAnswer } from '../src/workers/busy-view.ts'
import { jobRoutes } from '../src/workers/job-routes.ts'
import { LOCAL_WORKER, MACHINE_HEADER, machineHeader, type MachineSample, parseMachineHeader, saveLocalJobs } from '../src/workers/local-jobs.ts'
import { runWorkerCli } from '../src/workers/worker-cli.ts'
import { workersPath } from '../src/workers/worker-tokens.ts'
import { A, B, rig as jobRig } from './helpers/job-rig.ts'
import { mkdtemp } from './tmp.ts'

const GIB = 1024 ** 3
const T0 = Date.UTC(2026, 11, 2, 12)
const sample = (cpuBusy: number, used = 16): MachineSample => ({ totalMemBytes: 64 * GIB, availableMemBytes: (64 - used) * GIB, cores: 8, load1: 1, cpuBusy })

async function rig(start = T0) {
  const home = await mkdtemp(join(tmpdir(), 'syai-busy-'))
  const clock = { t: start }
  const logs: string[] = []
  const make = () => createBusyHistory({ home, authDirPath: join(home, 'auth'), now: () => clock.t, log: l => logs.push(l) })
  const h = make()
  /** One reading in each 5 minutes from now on. */
  const run = async (slots: number, cpu = 0.5, jobs = 1, history = h) => {
    for (let i = 0; i < slots; i++) { await history.note(LOCAL_WORKER, { machine: sample(cpu), jobs }); clock.t += BUSY_SLOT_MS }
  }
  return { home, clock, logs, h, make, run, file: busyHistoryPath(home, LOCAL_WORKER) }
}

describe('the file', () => {
  test('30 days of points leave 7 days of them, under 100 KB, whatever the figures are', async () => {
    const r = await rig()
    // The longest line there can be: every figure at its highest.
    const full = { t: 0, c: 100, h: 100, m: 100, j: 99 }
    const all = Array.from({ length: 30 * 288 }, (_, i) => ({ ...full, t: (T0 - (30 * 288 - i) * BUSY_SLOT_MS) / 1000 }))
    await mkdir(busyHistoryDir(r.home))
    await writeFile(r.file, all.map(p => `${JSON.stringify(p)}\n`).join(''))
    await r.run(3, 1, 99)
    const text = await readFile(r.file, 'utf8')
    const lines = text.trimEnd().split('\n')
    expect(lines).toHaveLength(BUSY_MAX_POINTS)
    expect(BUSY_MAX_POINTS).toBe(2016)
    expect(Buffer.byteLength(text)).toBeLessThan(100_000)
    expect(Buffer.byteLength(text)).toBeLessThan(MAX_FILE_BYTES)
    for (const l of lines) expect(Object.keys(JSON.parse(l)).every(k => ['t', 'c', 'h', 'm', 'j'].includes(k))).toBe(true)
    // The oldest went; the newest is there.
    expect(JSON.parse(lines.at(-1)!).t).toBe((T0 + BUSY_SLOT_MS) / 1000)
  })

  test('written through the clock it stops growing: readings over more than 7 days', async () => {
    const r = await rig()
    await mkdir(busyHistoryDir(r.home))
    await writeFile(r.file, Array.from({ length: 2010 }, (_, i) => `${JSON.stringify({ t: (T0 - (2010 - i) * BUSY_SLOT_MS) / 1000, c: 10, h: 10, m: 10, j: 0 })}\n`).join(''))
    const sizes: number[] = []
    for (let i = 0; i < 30; i++) { await r.run(1); sizes.push((await readBusyPoints(r.home, LOCAL_WORKER)).length) }
    expect(Math.max(...sizes)).toBe(2016)
    expect(sizes.slice(-20).every(n => n === 2016)).toBe(true)
  })

  test('one write per 5 minutes: many readings make one line, with the average, the highest and the most jobs', async () => {
    const r = await rig()
    for (const [cpu, jobs] of [[0.2, 1], [0.4, 3], [0.9, 2]] as const) { await r.h.note(LOCAL_WORKER, { machine: sample(cpu, 32), jobs }); await r.h.sweep(); r.clock.t += 60_000 }
    expect(existsSync(r.file)).toBe(false)
    r.clock.t = T0 + BUSY_SLOT_MS
    await r.h.sweep()
    expect(await readFile(r.file, 'utf8')).toBe(`{"t":${T0 / 1000},"c":50,"h":90,"m":50,"j":3}\n`)
  })

  test('only the owner of the computer can read it, and nothing is left beside it', async () => {
    const r = await rig()
    await r.run(2)
    expect((await stat(r.file)).mode & 0o777).toBe(0o600)
    expect((await stat(busyHistoryDir(r.home))).mode & 0o777).toBe(0o700)
    expect(await readdir(busyHistoryDir(r.home))).toEqual([`${LOCAL_WORKER}.ndjson`])
  })

  test('it is in the home folder, outside every brain and agent folder, and not in a backup', async () => {
    const r = await rig()
    const brain = join(r.home, 'checkouts', 'helperbot')
    await mkdir(brain, { recursive: true })
    await mkdir(join(r.home, 'bots'))
    await writeFile(join(r.home, 'bots', 'helperbot.env'), `BOT_DIR=${brain}\nBOT_CMD=true\n`)
    await r.run(2)
    const inside = (dir: string) => !relative(dir, r.file).startsWith('..')
    expect(inside(r.home)).toBe(true)
    for (const dir of [...(await botRefs({ botsDir: join(r.home, 'bots') })).map(b => b.dir), ...['brain', 'brains', 'checkouts', 'data', 'bots'].map(d => join(r.home, d))]) expect([dir, inside(dir)]).toEqual([dir, false])
    const out = await mkdtemp(join(tmpdir(), 'syai-busy-out-'))
    const { manifest } = await createBackup({ home: r.home, outDir: out, version: '1.0.0' })
    expect(manifest.files.map(f => f.path).filter(p => p.includes('computer-history'))).toEqual([])
    expect(manifest.skipped.map(s => s.path)).toContain('computer-history')
  })

  test('a damaged line is skipped; a file that is not ours, too big or a link reads as empty; it goes on from there', async () => {
    const r = await rig()
    await mkdir(busyHistoryDir(r.home))
    const good = (n: number) => JSON.stringify({ t: T0 / 1000 - n * 300, c: 5, h: 6, m: 7, j: 0 })
    await writeFile(r.file, `${good(3)}\n{"t":17\nnull\n[]\n{"t":"x","j":1}\n{"t":${T0 / 1000 - 600},"c":900,"j":0}\n${good(1)}\n`)
    // A figure that cannot be is left out of its point.
    expect((await readBusyPoints(r.home, LOCAL_WORKER)).map(p => p.c)).toEqual([5, undefined, 5])
    for (const bad of ['\0\0\0garbage', 'x'.repeat(MAX_FILE_BYTES + 1)]) {
      await writeFile(r.file, bad)
      expect(await readBusyPoints(r.home, LOCAL_WORKER)).toEqual([])
    }
    await r.run(2)
    expect(await readBusyPoints(r.home, LOCAL_WORKER)).toHaveLength(1)
    expect(await readBusyPoints(r.home, 'nobody')).toEqual([])
    expect(await readBusyPoints(r.home, '../auth/workers')).toEqual([])
  })

  test('a folder that cannot be written is said once and stops nothing', async () => {
    const r = await rig()
    await writeFile(busyHistoryDir(r.home), 'a file where the folder goes')
    await r.run(4)
    expect(r.logs).toHaveLength(1)
    expect(r.h.now(LOCAL_WORKER)?.cpuPct).toBe(50)
    expect((await r.h.points(LOCAL_WORKER, 1)).length).toBe(1) // the 5 minutes under way
  })
})

describe('time', () => {
  test('a computer that was off leaves a gap: no points, and no zeros', async () => {
    const r = await rig()
    await r.run(3)
    await r.h.sweep()
    r.clock.t += 2 * 3600_000
    await r.run(2)
    const points = await r.h.points(LOCAL_WORKER, 1)
    expect(points.map(p => p.t - T0 / 1000)).toEqual([0, 300, 600, 8100, 8400])
    expect(points.every(p => p.c === 50)).toBe(true)
  })

  test('a clock that jumps back: time never runs backwards, and a time still to come is not shown', async () => {
    const r = await rig()
    await r.run(6)
    r.clock.t = T0 + 2 * BUSY_SLOT_MS
    expect((await r.h.points(LOCAL_WORKER, 1)).every(p => p.t * 1000 <= r.clock.t)).toBe(true)
    await r.run(3, 0.9)
    const points = await readBusyPoints(r.home, LOCAL_WORKER)
    expect(points.map(p => p.t - T0 / 1000)).toEqual([0, 300, 600, 900])
    expect(points.at(-1)!.c).toBe(90)
    // A year ahead and back again: what was written then goes, what was there before stays.
    r.clock.t += 365 * 86_400_000
    await r.run(2, 0.1)
    r.clock.t = T0 + 5 * BUSY_SLOT_MS
    await r.run(2, 0.7)
    expect((await readBusyPoints(r.home, LOCAL_WORKER)).map(p => p.t - T0 / 1000)).toEqual([0, 300, 600, 900, 1200, 1500])
  })

  test('a restart in the middle of 5 minutes: both halves are one point', async () => {
    const r = await rig()
    await r.h.note(LOCAL_WORKER, { machine: sample(0.2), jobs: 1 })
    await r.h.sweep({ all: true })
    r.clock.t += 60_000
    const again = r.make()
    await again.note(LOCAL_WORKER, { machine: sample(0.6), jobs: 4 })
    r.clock.t += BUSY_SLOT_MS
    await again.sweep()
    expect(await readBusyPoints(r.home, LOCAL_WORKER)).toEqual([{ t: T0 / 1000, c: 40, h: 60, m: 25, j: 4 }])
  })

  test('now is the average of the last 5 minutes, and unknown once nothing was heard for long', async () => {
    const r = await rig()
    for (const cpu of [1, 1, 0.94, 0.98]) { await r.h.note(LOCAL_WORKER, { machine: sample(cpu, 43), jobs: 6 }); r.clock.t += 60_000 }
    expect(r.h.now(LOCAL_WORKER)).toEqual({ at: T0 + 180_000, cpuPct: 98, memoryPct: 67, memoryTotalBytes: 64 * GIB, cores: 8 })
    r.clock.t += 8 * 60_000
    expect(r.h.now(LOCAL_WORKER)?.cpuPct).toBe(98) // the last one: an older worker speaks every 10 minutes
    r.clock.t += 5 * 60_000
    expect(r.h.now(LOCAL_WORKER)).toBeNull()
    expect(r.h.now('demo-linux')).toBeNull()
  })
})

test('the dashboard reads this computer, with its running jobs, and writes what is left when it stops', async () => {
  const r = await rig()
  const read = Promise.withResolvers<void>()
  const note: typeof r.h.note = async (...a) => { await r.h.note(...a); read.resolve() }
  const jobs = { list: async () => [{ status: 'running' }, { status: 'queued' }, { status: 'running', clone: true }] } as never
  const keeper = keepBusyHistory({ history: { ...r.h, note }, jobs, machine: async () => sample(0.3), everyMs: 5 })
  await read.promise
  await keeper.stop()
  expect(await readBusyPoints(r.home, LOCAL_WORKER)).toEqual([{ t: T0 / 1000, c: 30, h: 30, m: 25, j: 1 }])
})

test('a reading crosses the wire whole, and anything else is refused', () => {
  const m = sample(0.417)
  expect(parseMachineHeader(machineHeader(m))).toEqual(m)
  const { cpuBusy: _, ...load } = m
  expect(parseMachineHeader(machineHeader(load))).toEqual(load)
  for (const bad of [null, '', 'x', 'total=1', machineHeader({ ...m, cpuBusy: 3 }), machineHeader({ ...m, cores: 0 }), machineHeader({ ...m, totalMemBytes: -1 }), machineHeader({ ...m, totalMemBytes: NaN }), 'a'.repeat(201)]) expect(parseMachineHeader(bad)).toBeNull()
})

describe('the routes', () => {
  const OWNER = { access: 'full', via: 'session', signIn: true, scope: 'owner' }
  async function routes() {
    const r = await jobRig()
    r.clock.t = T0
    const busy = createBusyHistory({ home: r.home, authDirPath: r.aDir, now: () => r.clock.t })
    const call = async (ctx: object, path: string, o: { method?: string; headers?: Record<string, string> } = {}) => {
      const req = new Request(`http://127.0.0.1:4300${path}`, o)
      const base = r.opts()
      const res = (await jobRoutes(req, new URL(req.url), ctx as never, { ...base, busy, workerCommands: { ...base.workerCommands!, sweep: async () => {} } } as never))!
      return { status: res.status, body: res.status === 204 ? null : await res.json() as BusyAnswer & Record<string, any> }
    }
    const says = async (worker: string, m: MachineSample) => {
      expect((await call(r.as(worker), '/api/worker/commands/next?wait=0', { headers: { [MACHINE_HEADER]: machineHeader(m) } })).status).toBe(204)
      // The call does not wait for the note.
      for (let i = 0; i < 200 && !busy.now(worker); i++) await Bun.sleep(1)
    }
    return { ...r, busy, call, says }
  }

  test('a computer\'s page has what its job folders take: a worker\'s from its report, this computer\'s from its runner', async () => {
    const r = await routes()
    const space = { bytes: 5, partial: false, running: { n: 0, bytes: 0 }, kept: { n: 1, bytes: 5 }, other: { n: 0, bytes: 0 }, measuredAt: T0 }
    const base = { version: '1.0.0', os: { platform: 'Linux', release: '1', arch: 'x64' }, cpuCores: 4, memory: { totalBytes: 8, freeBytes: 4 }, disk: null, harnesses: { claude: true, antigravity: false, grok: false, codex: false, ollama: false }, agents: [], uptimeSec: 1, collectedAt: T0 }
    expect(parseWorkerInfo({ ...base, jobSpace: space })!.jobSpace).toEqual(space)
    // An older worker says nothing of it, and a figure that is not one is left out: the report still counts.
    expect(parseWorkerInfo(base)!.jobSpace).toBeUndefined()
    expect(parseWorkerInfo({ ...base, jobSpace: { bytes: 'lots' } })).not.toBeNull()
    const mine = await jobRoutes(new Request(`http://127.0.0.1:4300/api/workers/${LOCAL_WORKER}/busy`), new URL(`http://127.0.0.1:4300/api/workers/${LOCAL_WORKER}/busy`), OWNER as never, { ...r.opts(), busy: r.busy, localJobs: { space: () => space } } as never)
    expect(((await mine!.json()) as BusyAnswer).jobSpace).toEqual(space)
  })

  test('a worker says its figures with its own call; its page has them with its limits and its jobs', async () => {
    const r = await routes()
    await r.says(A, sample(0.98, 43))
    const { status, body } = await r.call(OWNER, `/api/workers/${A}/busy`)
    expect(status).toBe(200)
    expect(body).toEqual({
      now: { at: T0, cpuPct: 98, memoryPct: 67, memoryTotalBytes: 64 * GIB, cores: 8 }, jobs: 0, atOnce: 1, limits: null,
      points: [{ t: T0 / 1000, c: 98, h: 98, m: 67, j: 0 }],
    })
    const list = await r.call(OWNER, '/api/workers')
    expect(list.body!.workers.find((w: { name: string }) => w.name === A).busyNow.cpuPct).toBe(98)
    expect(list.body!.workers.find((w: { name: string }) => w.name === B).busyNow).toBeUndefined()
    // Not connected: nothing is said of now, the history stays.
    r.up[A] = false
    const off = await r.call(OWNER, `/api/workers/${A}/busy`)
    expect([off.body!.now, off.body!.points.length]).toEqual([null, 1])
  })

  test('this computer: its own shares are its limits', async () => {
    const r = await routes()
    await saveLocalJobs(r.home, { enabled: true, cpuPct: 70, maxAtOnce: 5 })
    await r.busy.note(LOCAL_WORKER, { machine: sample(0.4), jobs: 2 })
    const { body } = await r.call(OWNER, `/api/workers/${LOCAL_WORKER}/busy?days=7`)
    expect([body!.atOnce, body!.limits, body!.now!.cpuPct]).toEqual([5, { cpuPct: 70, memoryPct: 80 }, 40])
    expect((await r.call(OWNER, '/api/workers')).body!.busyHere.cpuPct).toBe(40)
    await saveLocalJobs(r.home, { enabled: false })
    const none = await r.call(OWNER, `/api/workers/${LOCAL_WORKER}/busy`)
    expect([none.body!.atOnce, none.body!.limits]).toEqual([null, null])
  })

  test('only an Owner session reads it, as the computer\'s other figures; no such computer is 404', async () => {
    const r = await routes()
    await r.says(A, sample(0.5))
    for (const [who, ctx] of Object.entries({
      full: { ...OWNER, scope: 'full' }, 'no-terminal': { ...OWNER, scope: 'no-terminal' }, member: { ...OWNER, scope: 'member', person: { id: 'u-aaaaaaaa' } },
      'this machine': { access: 'full', via: 'loopback', signIn: true }, 'another computer': { access: 'full', via: 'host' }, limited: { access: 'talk', via: 'session' },
    })) {
      expect([who, (await r.call(ctx, `/api/workers/${A}/busy`)).status]).toEqual([who, 403])
      expect([who, JSON.stringify((await r.call(ctx, '/api/workers')).body).includes('busyNow')]).toEqual([who, false])
    }
    expect((await r.call(r.as(A), `/api/workers/${A}/busy`).catch(() => ({ status: 401 }))).status).not.toBe(200)
    expect((await r.call(OWNER, '/api/workers/nobody/busy')).status).toBe(404)
    expect((await r.call(OWNER, `/api/workers/${A}/busy`, { method: 'POST' })).status).toBe(405)
  })

  test('it goes when the worker is revoked, on the page and in the terminal, also with 5 minutes still in memory', async () => {
    const r = await routes()
    const kept = () => readdir(busyHistoryDir(r.home)).catch(() => [])
    for (const w of [A, B]) { await r.says(w, sample(0.5)); }
    r.clock.t += BUSY_SLOT_MS
    await r.busy.sweep()
    expect((await kept()).sort()).toEqual([`${A}.ndjson`, `${B}.ndjson`])
    await r.says(A, sample(0.5))
    await r.says(B, sample(0.5))
    expect((await r.call(OWNER, `/api/workers/${A}/revoke`, { method: 'POST' })).status).toBe(200)
    expect(await kept()).toEqual([`${B}.ndjson`])
    expect(await runWorkerCli(['revoke', B], { home: r.home, write: () => {} } as never)).toBe(0)
    expect(await kept()).toEqual([])
    r.clock.t += BUSY_SLOT_MS
    await r.busy.sweep()
    expect(await kept()).toEqual([])
  })

  test('the sweep drops a file of no known computer, and nothing at all when the list of workers cannot be read', async () => {
    const r = await routes()
    await mkdir(busyHistoryDir(r.home))
    for (const n of [A, LOCAL_WORKER, 'demo-gone']) await writeFile(busyHistoryPath(r.home, n), '{"t":1,"j":0}\n')
    const list = workersPath(r.aDir), was = await readFile(list, 'utf8')
    await writeFile(list, '{ torn')
    await r.busy.sweep()
    expect(await readdir(busyHistoryDir(r.home))).toHaveLength(3)
    await writeFile(list, was)
    await chmod(list, 0o600)
    await r.busy.sweep()
    expect((await readdir(busyHistoryDir(r.home))).sort()).toEqual([`${A}.ndjson`, `${LOCAL_WORKER}.ndjson`])
    await forgetBusyHistory(r.home, '../auth')
    expect(existsSync(list)).toBe(true)
  })
})
