// Worker auto-update: the primary asks each enrolled worker behind its release to update to it.
import { updateTargetCheck } from '../src/workers/worker-manage.ts'
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authDir } from '../src/access/auth-store.ts'
import { createInvite, consumeInvite, loadWorkers } from '../src/workers/worker-tokens.ts'
import { newWorkerKeys } from '../src/workers/worker-trust.ts'
import { commandProof, createWorkerCommandService, parseCommandSpec, WORKER_BUSY, type WorkerCommandService, type WorkerInfo } from '../src/workers/worker-commands.ts'
import {
  autoUpdateWords, BUSY_RETRY_MS, cloneGraceMs, cloneMaxWaitMs, CLONE_WITHDRAWN_TEXT, createWorkerAutoUpdater, FAIL_RETRY_MS, MAX_ATTEMPTS, readAutoUpdateState,
  setWorkerAutoUpdate, workerAutoUpdateOn,
} from '../src/workers/worker-auto-update.ts'
import { commandErrorWords } from '../src/workers/worker-command-words.ts'
import { FAILURE_REASON_MAX, failureReason, updateFailureReason } from '../src/workers/worker-update-failure.ts'
import { loadGlobalConfig } from '../src/lib/core/global-config.ts'

const temps: string[] = []
afterAll(async () => { for (const t of temps) await rm(t, { recursive: true, force: true }) })

const info = (version: string, at: number): WorkerInfo => ({
  version, os: { platform: 'Linux', release: '6.8', arch: 'x64' }, cpuCores: 4,
  memory: { totalBytes: 8, freeBytes: 4 }, disk: null,
  harnesses: { claude: true, antigravity: false, grok: false, codex: false, ollama: false },
  agents: [], uptimeSec: 1, collectedAt: at,
})

async function setup(workers: Record<string, string | null>) {
  const home = await mkdtemp(join(tmpdir(), 'sya-autoupdate-'))
  temps.push(home)
  const aDir = authDir(home)
  let n = 0
  for (const name of Object.keys(workers)) {
    const inv = await createInvite(aDir, name)
    if (!inv.ok) throw new Error(inv.error)
    const r = await consumeInvite(aDir, inv.token, { nodeId: `n${n++}`, publicKey: newWorkerKeys().publicKey })
    if (!r.ok) throw new Error(r.error)
  }
  const clock = { t: 1_800_000_000_000 }
  const svc = createWorkerCommandService({ home, authDirPath: aDir, now: () => clock.t, log: () => {} })
  const enrollment = async (name: string) => (await loadWorkers(aDir)).workers.find(w => w.name === name)!.tokenHash
  const report = async () => {
    for (const [name, version] of Object.entries(workers)) if (version) await svc.reportInfo(name, info(version, clock.t), await enrollment(name))
  }
  await report()
  const asked: { worker: string; version?: string; source?: string }[] = []
  const spy: WorkerCommandService = { ...svc, enqueue: async c => { asked.push({ worker: c.worker, ...(c.kind === 'update' ? { version: c.version, source: c.source } : {}) }); return svc.enqueue(c) } }
  const settings = { enabled: true, busy: new Set<string>(), version: '2026.12.210', source: 'official' }
  const updater = createWorkerAutoUpdater({
    home, authDirPath: aDir, service: spy, now: () => clock.t, log: () => {},
    version: () => settings.version, source: () => settings.source, enabled: () => settings.enabled,
    busy: async w => settings.busy.has(w),
  })
  /** Play the worker: take its offered command, confirm it, and finish it with `result`. */
  const answer = async (name: string, result: { ok: boolean; error?: string; reason?: unknown; result?: unknown }) => {
    const e = await enrollment(name)
    const offer = await svc.claimNext(name, e)
    if (!offer) throw new Error(`nothing offered to ${name}`)
    const claim = { id: offer.id, kind: 'update' as const, version: offer.version, source: offer.source }
    expect(await svc.authorize(name, e, claim, offer.deliveryNonce!)).toBe(true)
    const done = await svc.finish(offer.id, name, e, { nonce: offer.deliveryNonce, ...result })
    if (!done.ok) throw new Error(done.error)
  }
  return { home, svc, workers, updater, asked, settings, clock, answer, report, state: () => readAutoUpdateState(home) }
}

describe('worker auto-update on the primary', () => {
  test('asks only enrolled workers on an older release, pinned to this computer\'s release and source', async () => {
    const t = await setup({ 'old-box': '2026.12.208', 'same-box': '2026.12.210', 'new-box': '2026.12.211', 'quiet-box': null })
    try {
      // A name that is not an enrolled worker cannot even report: nothing is ever asked of it.
      await t.svc.reportInfo('stranger-box', info('2026.12.201', t.clock.t), 'not-an-enrollment')
      await t.updater.tick()
      expect(t.asked).toEqual([{ worker: 'old-box', version: '2026.12.210', source: 'official' }])
      const st = await t.state()
      expect(Object.keys(st)).toEqual(['old-box'])
      expect(st['old-box']).toMatchObject({ status: 'queued', target: '2026.12.210', from: '2026.12.208' })
      // Asked once: the next tick does not ask again while it is out.
      await t.updater.tick()
      expect(t.asked.length).toBe(1)
      await t.answer('old-box', { ok: true, result: { oldVersion: '2026.12.208', newVersion: '2026.12.210', updated: true } })
      await t.updater.tick()
      expect((await t.state())['old-box']).toMatchObject({ status: 'done', target: '2026.12.210' })
      expect(autoUpdateWords((await t.state())['old-box'])).toBe('updated to v2026.12.210 (from v2026.12.208)')
    } finally { t.svc.close() }
  })

  test('the setting off: nothing is asked', async () => {
    const t = await setup({ 'old-box': '2026.12.208' })
    try {
      t.settings.enabled = false
      await t.updater.tick()
      expect(t.asked).toEqual([])
      expect(await t.state()).toEqual({})
    } finally { t.svc.close() }
  })

  test('a running job: not asked while this computer knows of it; a worker that says busy is asked again later', async () => {
    const t = await setup({ 'old-box': '2026.12.208' })
    try {
      t.settings.busy.add('old-box')
      await t.updater.tick()
      expect(t.asked).toEqual([])
      expect((await t.state())['old-box']).toMatchObject({ status: 'waiting', reason: WORKER_BUSY })
      expect(autoUpdateWords((await t.state())['old-box'])).toBe('will update to v2026.12.210: waiting for its job to finish')
      t.settings.busy.clear()
      await t.updater.tick()
      expect(t.asked.length).toBe(1)
      // The worker itself found a job running: it waits, and is asked again after BUSY_RETRY_MS.
      await t.answer('old-box', { ok: false, error: WORKER_BUSY })
      await t.updater.tick()
      expect((await t.state())['old-box']).toMatchObject({ status: 'waiting', reason: WORKER_BUSY, attempts: 0 })
      expect(t.asked.length).toBe(1)
      t.clock.t += BUSY_RETRY_MS
      await t.report()
      await t.updater.tick()
      expect(t.asked.length).toBe(2)
    } finally { t.svc.close() }
  })

  test('a paused worker (worker_paused) is waited on, not counted as an attempt', async () => {
    const t = await setup({ 'old-box': '2026.12.208' })
    try {
      await t.updater.tick()
      await t.answer('old-box', { ok: false, error: 'worker_paused' })
      await t.updater.tick()
      expect((await t.state())['old-box']).toMatchObject({ status: 'waiting', reason: 'worker_paused', attempts: 0 })
      expect(autoUpdateWords((await t.state())['old-box'])).toBe('will update to v2026.12.210: it is paused')
      expect(t.asked.length).toBe(1)
      t.clock.t += BUSY_RETRY_MS
      await t.report()
      await t.updater.tick()
      expect(t.asked.length).toBe(2)
    } finally { t.svc.close() }
  })

  test('a failure is recorded with its reason, retried later, and given up after a few tries', async () => {
    const t = await setup({ 'old-box': '2026.12.208' })
    try {
      for (let i = 1; i <= MAX_ATTEMPTS; i++) {
        await t.updater.tick()
        expect(t.asked.length).toBe(i)
        await t.answer('old-box', { ok: false, error: 'downgrade_refused' })
        await t.updater.tick()
        expect((await t.state())['old-box']).toMatchObject({ status: 'failed', reason: 'downgrade_refused', attempts: i })
        t.clock.t += FAIL_RETRY_MS
        await t.report()
      }
      await t.updater.tick()
      expect(t.asked.length).toBe(MAX_ATTEMPTS)
      expect(autoUpdateWords((await t.state())['old-box'], e => `<${e}>`)).toBe('update to v2026.12.210 failed: <downgrade_refused> (gave up for this release; update it by hand)')
    } finally { t.svc.close() }
  })

  test('a failed update says why, cleaned again here; an older worker that sends no reason reads as before', async () => {
    const t = await setup({ 'old-box': '2026.12.208' })
    try {
      const fail = async (reason?: unknown) => {
        await t.updater.tick()
        await t.answer('old-box', { ok: false, error: 'command_failed', reason })
        await t.updater.tick()
        const r = (await t.state())['old-box']!
        t.clock.t += FAIL_RETRY_MS
        await t.report()
        return autoUpdateWords(r, (e, detail) => commandErrorWords(e, 'old-box', detail))
      }
      const key = `ghp_${'a1'.repeat(12)}`
      expect(await fail(`Not updated: could not\u001b[31m download\n${key.slice(0, 9)}\u0000${key.slice(9)}`)).toBe('update to v2026.12.210 failed: the command failed on old-box: Not updated: could not download [redacted: GitHub token]')
      expect(await fail()).toBe('update to v2026.12.210 failed: the command failed on old-box')
      expect(await fail({ not: 'text' })).toBe('update to v2026.12.210 failed: the command failed on old-box (gave up for this release; update it by hand)')
    } finally { t.svc.close() }
  })

  test('an older worker that reaches a release below the target: a failed try, not done, and no ask every tick', async () => {
    const t = await setup({ 'old-box': '2026.12.208' })
    try {
      for (let i = 1; i <= MAX_ATTEMPTS; i++) {
        await t.updater.tick()
        expect(t.asked.length).toBe(i)
        // A worker from before auto-update ignores the pinned version and takes the newest official release.
        await t.answer('old-box', { ok: true, result: { oldVersion: t.workers['old-box'], newVersion: '2026.12.209', updated: true } })
        t.workers['old-box'] = '2026.12.209'
        await t.report()
        await t.updater.tick()
        expect((await t.state())['old-box']).toMatchObject({ status: 'failed', target: '2026.12.210', reached: '2026.12.209', attempts: i })
        // Not asked again on the next tick.
        await t.updater.tick()
        expect(t.asked.length).toBe(i)
        t.clock.t += FAIL_RETRY_MS
        await t.report()
      }
      await t.updater.tick()
      expect(t.asked.length).toBe(MAX_ATTEMPTS)
      expect(autoUpdateWords((await t.state())['old-box'])).toContain('update to v2026.12.210 failed: it updated to v2026.12.209 only')
    } finally { t.svc.close() }
  })

  test('this computer on a mirror release: held with the reason, nothing sent', async () => {
    const t = await setup({ 'old-box': '2026.12.208' })
    try {
      t.settings.source = 'https://mirror.example.com/releases'
      await t.updater.tick()
      expect(t.asked).toEqual([])
      expect((await t.state())['old-box']).toMatchObject({ status: 'held', target: '2026.12.210' })
      expect(autoUpdateWords((await t.state())['old-box'])).toContain('mirror')
    } finally { t.svc.close() }
  })

  test('switching it off withdraws an update the worker has not taken yet', async () => {
    const t = await setup({ 'old-box': '2026.12.208' })
    try {
      await t.updater.tick()
      const id = (await t.state())['old-box']!.commandId!
      expect(t.asked.length).toBe(1)
      t.settings.enabled = false
      await t.updater.tick()
      expect((await t.svc.get(id))).toMatchObject({ status: 'failed', error: 'command_cancelled' })
      expect((await t.state())['old-box']).toMatchObject({ status: 'held', reason: 'auto-update is off' })
      // Nothing is offered to the worker now.
      expect(await t.svc.claimNext('old-box', (await loadWorkers(authDir(t.home))).workers[0]!.tokenHash)).toBeNull()
      // A command it already took is left to finish.
      t.settings.enabled = true
      await t.updater.tick()
      expect(t.asked.length).toBe(2)
      const e = (await loadWorkers(authDir(t.home))).workers[0]!.tokenHash
      const offer = (await t.svc.claimNext('old-box', e))!
      expect(await t.svc.authorize('old-box', e, { id: offer.id, kind: 'update', version: offer.version, source: offer.source }, offer.deliveryNonce!)).toBe(true)
      t.settings.enabled = false
      await t.updater.tick()
      expect((await t.svc.get(offer.id))!.status).toBe('running')
      expect((await t.state())['old-box']).toMatchObject({ status: 'queued' })
    } finally { t.svc.close() }
  })

  test('a worker that is not connected, or a test build here, is not asked', async () => {
    const t = await setup({ 'old-box': '2026.12.208' })
    try {
      t.clock.t += 5 * 60_000
      await t.updater.tick()
      expect(t.asked).toEqual([])
      expect((await t.state())['old-box']).toMatchObject({ status: 'waiting', reason: 'worker_not_connected' })
      await t.report()
      t.settings.version = '2026.12.210+pr7'
      await t.updater.tick()
      expect(t.asked).toEqual([])
      expect((await t.state())['old-box']).toMatchObject({ status: 'held' })
    } finally { t.svc.close() }
  })

  test('the install-wide setting is on by default and turned off in the install config', async () => {
    const home = await mkdtemp(join(tmpdir(), 'sya-autoupdate-'))
    temps.push(home)
    expect(workerAutoUpdateOn(loadGlobalConfig(home))).toBe(true)
    await writeFile(join(home, 'config'), 'OTHER=1\n')
    await setWorkerAutoUpdate(home, false)
    expect(workerAutoUpdateOn(loadGlobalConfig(home))).toBe(false)
    await setWorkerAutoUpdate(home, true)
    expect(workerAutoUpdateOn(loadGlobalConfig(home))).toBe(true)
    expect(await readFile(join(home, 'config'), 'utf8')).toBe('OTHER=1\n')
  })
})

describe('a pinned update on the wire and on the worker', () => {
  test('only a plain release version, a source only with a version; the proof covers both', () => {
    expect(parseCommandSpec({ kind: 'update', version: '2026.12.210', source: 'official' })).toEqual({ kind: 'update', version: '2026.12.210', source: 'official' })
    expect(parseCommandSpec({ kind: 'update' })).toEqual({ kind: 'update' })
    for (const bad of ['2026.12.210-beta.1', '2026.12.210+pr7', 'v2026.12.210', '../x', 7]) expect(parseCommandSpec({ kind: 'update', version: bad })).toBeNull()
    expect(parseCommandSpec({ kind: 'update', source: 'official' })).toBeNull()
    expect(parseCommandSpec({ kind: 'restart', version: '2026.12.210' })).toEqual({ kind: 'restart' })
    const n = 'a'.repeat(32)
    const base = { id: 'c-0123456789', kind: 'update' as const }
    const pinned = commandProof('e', n, { ...base, version: '2026.12.210', source: 'official' }, n)
    expect(pinned).not.toBe(commandProof('e', n, { ...base, version: '2026.12.211', source: 'official' }, n))
    expect(pinned).not.toBe(commandProof('e', n, { ...base, version: '2026.12.210', source: 'https://mirror.example.com' }, n))
    // Unpinned: the same proof an older worker computes.
    expect(commandProof('e', n, base, n)).toBe(commandProof('e', n, { id: base.id, kind: 'update' }, n))
  })

  test('the primary confirms a pinned update only as sent; an older worker that reads no version is still confirmed', async () => {
    const t = await setup({ 'old-box': '2026.12.208' })
    try {
      const e = (await loadWorkers(authDir(t.home))).workers[0]!.tokenHash
      for (const [sent, ok] of [[{ version: '2026.12.209', source: 'official' }, false], [{ version: '2026.12.210', source: 'elsewhere' }, false], [{}, true]] as const) {
        const enq = await t.svc.enqueue({ worker: 'old-box', kind: 'update', version: '2026.12.210', source: 'official' })
        if (!enq.ok) throw new Error(enq.error)
        const offer = (await t.svc.claimNext('old-box', e))!
        expect(await t.svc.authorize('old-box', e, { id: offer.id, kind: 'update', ...sent }, offer.deliveryNonce!)).toBe(ok)
        await t.svc.finish(offer.id, 'old-box', e, { nonce: offer.deliveryNonce, ok: false, error: 'authorization_failed' })
      }
    } finally { t.svc.close() }
  })

  test('the worker refuses an older release and another source; the same release is already done', () => {
    expect(updateTargetCheck({ version: '2026.12.209', source: 'official' }, '2026.12.210')).toEqual({ refuse: 'downgrade_refused' })
    expect(updateTargetCheck({ version: '2026.12.211', source: 'https://mirror.example.com' }, '2026.12.210')).toEqual({ refuse: 'foreign_release_source' })
    expect(updateTargetCheck({ version: '2026.12.210', source: 'official' }, '2026.12.210+pr3')).toEqual({ current: '2026.12.210+pr3' })
    expect(updateTargetCheck({ version: '2026.12.211', source: 'official' }, '2026.12.210')).toEqual({})
    expect(updateTargetCheck({}, '2026.12.210')).toEqual({})
  })
})

describe('worker auto-update behind clones', () => {
  const MIN = 60_000
  async function withClones() {
    const t = await setup({ 'old-box': '2026.12.208' })
    const w = { jobs: false, clones: ['i-aaaaaaaa', 'i-bbbbbbbb'] as string[] }
    const told: { id: string; text: string }[] = []
    const ended: { id: string; reason: string }[] = []
    const updater = createWorkerAutoUpdater({
      home: t.home, authDirPath: authDir(t.home), service: t.svc, now: () => t.clock.t, log: () => {},
      version: () => t.settings.version, source: () => t.settings.source, enabled: () => true,
      busy: async () => w.jobs,
      clones: async () => w.clones,
      tellClone: async (id, text) => { told.push({ id, text }) },
      endClone: async (id, reason) => { ended.push({ id, reason }); w.clones = w.clones.filter(c => c !== id) },
    })
    // Per clone: when it last had a message, and when its owner last wrote (default: nothing known).
    const act: Record<string, { at?: number; ownerAt?: number }> = {}
    const quiet = createWorkerAutoUpdater({
      home: t.home, authDirPath: authDir(t.home), service: t.svc, now: () => t.clock.t, log: () => {},
      version: () => t.settings.version, source: () => t.settings.source, enabled: () => true,
      clones: async () => w.clones,
      activity: async id => act[id] ?? {},
      tellClone: async (id, text) => { told.push({ id, text }) },
      endClone: async (id, reason) => { ended.push({ id, reason }); w.clones = w.clones.filter(c => c !== id) },
    })
    const queued = async () => (await t.state())['old-box']?.status === 'queued'
    return { t, w, told, ended, updater, queued, act, quiet }
  }

  test('only clones left: waits the grace, tells each clone, waits 5 minutes, ends them with reason update, then updates', async () => {
    const c = await withClones()
    try {
      await c.updater.tick()
      expect((await c.t.state())['old-box']).toMatchObject({ status: 'waiting' })
      expect(autoUpdateWords((await c.t.state())['old-box'])).toContain('waiting for its clones to go quiet')
      c.t.clock.t += 29 * MIN
      await c.t.report()
      await c.updater.tick()
      expect(c.told).toEqual([])
      c.t.clock.t += 1 * MIN
      await c.t.report()
      await c.updater.tick()
      expect(c.told.map(x => x.id)).toEqual(['i-aaaaaaaa', 'i-bbbbbbbb'])
      expect(c.told[0]!.text).toBe('This computer is updating to v2026.12.210; this clone will end in 5 minutes. Start a new one afterwards.')
      expect(c.ended).toEqual([])
      c.t.clock.t += 4 * MIN
      await c.t.report()
      await c.updater.tick()
      expect(c.ended).toEqual([])
      // Told once only.
      expect(c.told.length).toBe(2)
      c.t.clock.t += 1 * MIN
      await c.t.report()
      await c.updater.tick()
      expect(c.ended.map(x => x.id)).toEqual(['i-aaaaaaaa', 'i-bbbbbbbb'])
      expect(c.ended[0]!.reason.startsWith('update')).toBe(true)
      expect(await c.queued()).toBe(true)
    } finally { c.t.svc.close() }
  })

  test('a one-off job is never ended: the clones are left alone while it runs, and the grace starts over', async () => {
    const c = await withClones()
    try {
      c.t.clock.t += 0
      await c.t.report()
      await c.updater.tick()
      c.t.clock.t += 40 * MIN
      await c.t.report()
      c.w.jobs = true
      await c.updater.tick()
      c.t.clock.t += 60 * MIN
      await c.t.report()
      await c.updater.tick()
      expect(c.told).toEqual([])
      expect(c.ended).toEqual([])
      expect((await c.t.state())['old-box']).toMatchObject({ status: 'waiting', reason: WORKER_BUSY })
      // The job is done: the grace counts from now, not from before.
      c.w.jobs = false
      await c.updater.tick()
      c.t.clock.t += 29 * MIN
      await c.t.report()
      await c.updater.tick()
      expect(c.told).toEqual([])
    } finally { c.t.svc.close() }
  })

  test('the grace is configurable, and no clones means an update at once', async () => {
    expect(cloneGraceMs({})).toBe(30 * MIN)
    expect(cloneGraceMs({ WORKER_CLONE_GRACE_MIN: '10' })).toBe(10 * MIN)
    expect(cloneGraceMs({ WORKER_CLONE_GRACE_MIN: 'x' })).toBe(30 * MIN)
    const c = await withClones()
    try {
      c.w.clones = []
      await c.updater.tick()
      expect(c.told).toEqual([])
      expect(await c.queued()).toBe(true)
    } finally { c.t.svc.close() }
  })

  test('a recently active clone holds the update past the grace; once quiet for the grace, clones are told', async () => {
    const c = await withClones()
    try {
      const t0 = c.t.clock.t
      await c.quiet.tick()
      // Its owner keeps talking to one clone: 40 minutes after the update became pending it is not told.
      c.t.clock.t = t0 + 40 * MIN
      c.act['i-aaaaaaaa'] = { at: t0 + 39 * MIN, ownerAt: t0 + 39 * MIN }
      await c.t.report()
      await c.quiet.tick()
      expect(c.told).toEqual([])
      expect(autoUpdateWords((await c.t.state())['old-box'])).toContain('waiting for its clones to go quiet')
      // Quiet for 29 minutes: still not; 30: told.
      c.t.clock.t = t0 + 68 * MIN
      await c.t.report()
      await c.quiet.tick()
      expect(c.told).toEqual([])
      c.t.clock.t = t0 + 69 * MIN
      await c.t.report()
      await c.quiet.tick()
      expect(c.told.map(x => x.id)).toEqual(['i-aaaaaaaa', 'i-bbbbbbbb'])
      expect(c.ended).toEqual([])
    } finally { c.t.svc.close() }
  })

  test('a message after the notice withdraws it and restarts the quiet clock', async () => {
    const c = await withClones()
    try {
      const t0 = c.t.clock.t
      await c.quiet.tick()
      c.t.clock.t = t0 + 30 * MIN
      await c.t.report()
      await c.quiet.tick()
      expect(c.told.length).toBe(2)
      // The owner writes to a clone 2 minutes into the notice.
      c.t.clock.t = t0 + 32 * MIN
      c.act['i-bbbbbbbb'] = { at: t0 + 32 * MIN, ownerAt: t0 + 32 * MIN }
      await c.t.report()
      await c.quiet.tick()
      expect(c.told.slice(2).map(x => x.text)).toEqual([CLONE_WITHDRAWN_TEXT, CLONE_WITHDRAWN_TEXT])
      expect((await c.t.state())['old-box']!.clonesToldAt).toBeUndefined()
      // The old notice time passes: nothing ends.
      c.t.clock.t = t0 + 40 * MIN
      await c.t.report()
      await c.quiet.tick()
      expect(c.ended).toEqual([])
      expect(c.told.length).toBe(4)
      // Quiet for the grace again: told anew.
      c.t.clock.t = t0 + 62 * MIN
      await c.t.report()
      await c.quiet.tick()
      expect(c.told.length).toBe(6)
      expect(c.told[4]!.text).toContain('will end in 5 minutes')
    } finally { c.t.svc.close() }
  })

  test('the ceiling: a clone active the whole time no longer holds the update after WORKER_CLONE_MAX_WAIT_HOURS', async () => {
    expect(cloneMaxWaitMs({})).toBe(24 * 60 * MIN)
    expect(cloneMaxWaitMs({ WORKER_CLONE_MAX_WAIT_HOURS: '2' })).toBe(120 * MIN)
    expect(cloneMaxWaitMs({ WORKER_CLONE_MAX_WAIT_HOURS: 'x' })).toBe(24 * 60 * MIN)
    const c = await withClones()
    try {
      const t0 = c.t.clock.t
      const forced = createWorkerAutoUpdater({
        home: c.t.home, authDirPath: authDir(c.t.home), service: c.t.svc, now: () => c.t.clock.t, log: () => {},
        version: () => c.t.settings.version, source: () => c.t.settings.source, enabled: () => true,
        clones: async () => c.w.clones, maxWaitMs: () => 2 * 60 * MIN,
        activity: async () => ({ at: c.t.clock.t - MIN, ownerAt: c.t.clock.t - MIN }),
        tellClone: async (id, text) => { c.told.push({ id, text }) },
        endClone: async (id, reason) => { c.ended.push({ id, reason }); c.w.clones = c.w.clones.filter(x => x !== id) },
      })
      await forced.tick()
      for (const m of [30, 60, 90, 119]) { c.t.clock.t = t0 + m * MIN; await c.t.report(); await forced.tick() }
      expect(c.told).toEqual([])
      c.t.clock.t = t0 + 120 * MIN
      await c.t.report()
      await forced.tick()
      expect(c.told.length).toBe(2)
      // Writing to a clone does not withdraw a forced notice.
      c.t.clock.t = t0 + 125 * MIN
      await c.t.report()
      await forced.tick()
      expect(c.ended.length).toBe(2)
      expect(await c.queued()).toBe(true)
    } finally { c.t.svc.close() }
  })
})

describe('why an update failed, in one line', () => {
  const said = (stdout: string, stderr = '', code = 1) => updateFailureReason({ code, stdout, stderr })

  test('the line that says the outcome wins over what is printed around it', () => {
    expect(said('checking for updates…\nNot updated: could not download example (HTTP 503). Nothing was changed.', 'warn: something small')).toBe('Not updated: could not download example (HTTP 503). Nothing was changed.')
    expect(said('UPDATE FAILED AND DID NOT FULLY RECOVER. Why: no answer\nLook at it with: seeyourai doctor')).toStartWith('UPDATE FAILED')
    expect(said('', '12 | throw x\n         ^\nerror: disk is full\n      at run (/example/a.ts:1:2)\n\nBun v1.3.0 (Linux x64)')).toBe('error: disk is full')
    expect(said('one\ntwo')).toBe('two')
    expect(said('', '', 137)).toBe('the update ended with code 137 and printed nothing')
  })

  test('masked before it is split or cut, one line, never longer than the limit', () => {
    const key = `ghp_${'a1'.repeat(12)}`
    // The cut would fall inside the token: what is left of it must not show.
    const cut = said(`Not updated: ${'x '.repeat((FAILURE_REASON_MAX - 24) / 2)}${key}`)
    expect(cut.length).toBeLessThanOrEqual(FAILURE_REASON_MAX)
    expect(cut).not.toContain('ghp_')
    const block = `-----BEGIN PRIVATE KEY-----\n${'QUJD'.repeat(12)}\n${'REVG'.repeat(3)}`
    expect(said(block)).not.toContain('REVG')
    expect(failureReason('a\u202e\u00adb\r\nc\u001b]0;title\u0007 d')).toBe('ab c d')
    expect(failureReason('y '.repeat(FAILURE_REASON_MAX))!.length).toBe(FAILURE_REASON_MAX)
    for (const v of [undefined, null, 7, {}, '', ' \n', 'z'.repeat(1025)]) expect(failureReason(v)).toBeUndefined()
  })
})
