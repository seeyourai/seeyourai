// The job store on a busy computer (workers/job-files.ts): a record is read again only after it changed, by the
// service or by anything else; `list` sweeps at most every LIST_SWEEP_FRESH_MS, and says how old its time-based
// part may be; sweeps asked for together are one; what a sweep or a worker's request looks at does not grow with every
// step and every kept job. tools/perf/daemon-busy.ts measures what this saves.
import { describe, expect, test } from 'bun:test'
import { mkdir, readdir, rename, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authDir } from '../src/access/auth-store.ts'
import { ARCHIVE_AFTER_MS, createJobService, jobsArchiveDir, jobsDir, LIST_SWEEP_FRESH_MS } from '../src/workers/job-files.ts'
import { newWorkerKeys } from '../src/workers/worker-trust.ts'
import { consumeInvite, createInvite } from '../src/workers/worker-tokens.ts'
import { changeBoard, loadBoard } from '../src/board/store.ts'
import { nodeTranscriptFs } from '../src/lib/claude/transcript-cache.ts'
import { digest } from '../src/lib/core/secrets.ts'
import { mkdtemp } from './tmp.ts'

async function home() {
  const h = await mkdtemp(join(tmpdir(), 'syai-reads-'))
  await mkdir(jobsDir(h), { recursive: true })
  return h
}
const record = (id: string, o: Record<string, unknown> = {}) => ({ id, status: 'done', createdAt: 1, endedAt: Date.now(), events: 0, eventBytes: 0, seq: 0, prompt: 'x', timeoutSec: 60, worker: 'demo-host', ...o })
const put = (h: string, id: string, o: Record<string, unknown> = {}) => writeFile(join(jobsDir(h), `${id}.json`), JSON.stringify(record(id, o)))

describe('a record is read again only when it changed', () => {
  test('a record rewritten in place, or replaced by another file, is seen at once', async () => {
    const h = await home()
    await put(h, 'j-aaaaaaaaaa', { result: 'first' })
    const svc = createJobService({ home: h, authDirPath: authDir(h), botDir: async () => null })
    expect((await svc.get('j-aaaaaaaaaa'))?.result).toBe('first')
    // Same length, written over the same file.
    await put(h, 'j-aaaaaaaaaa', { result: 'other' })
    expect((await svc.get('j-aaaaaaaaaa'))?.result).toBe('other')
    // A new file renamed over it (as every writer of the job store does).
    await writeFile(join(jobsDir(h), '.next.tmp'), JSON.stringify(record('j-aaaaaaaaaa', { result: 'third, longer' })))
    await rename(join(jobsDir(h), '.next.tmp'), join(jobsDir(h), 'j-aaaaaaaaaa.json'))
    expect((await svc.get('j-aaaaaaaaaa'))?.result).toBe('third, longer')
    expect((await svc.whole(await svc.list())).map(j => j.result)).toEqual(['third, longer'])
  })

  test('a damaged record is left out until it is written whole; a removed one is gone', async () => {
    const h = await home()
    await put(h, 'j-aaaaaaaaaa')
    await writeFile(join(jobsDir(h), 'j-bbbbbbbbbb.json'), '{"id": "j-bbbbbbbbbb", "sta')
    const svc = createJobService({ home: h, authDirPath: authDir(h), botDir: async () => null })
    expect((await svc.list()).map(j => j.id)).toEqual(['j-aaaaaaaaaa'])
    await put(h, 'j-bbbbbbbbbb', { createdAt: 5 })
    expect((await svc.list()).map(j => j.id)).toEqual(['j-aaaaaaaaaa', 'j-bbbbbbbbbb'])
    await Bun.file(join(jobsDir(h), 'j-aaaaaaaaaa.json')).delete()
    expect((await svc.list()).map(j => j.id)).toEqual(['j-bbbbbbbbbb'])
    expect(await svc.get('j-aaaaaaaaaa')).toBeNull()
  })

  test('the records it hands out are shared: under test they are frozen, so code that changes one in place fails here', async () => {
    const h = await home()
    await put(h, 'j-aaaaaaaaaa')
    const svc = createJobService({ home: h, authDirPath: authDir(h), botDir: async () => null })
    const [j] = await svc.list()
    expect(Object.isFrozen(j)).toBe(true)
    expect(() => { (j as { status: string }).status = 'failed' }).toThrow()
  })
})

describe('list and the sweep', () => {
  test(`list sweeps unless one ended under ${LIST_SWEEP_FRESH_MS} ms ago: that is how old a lost or revoked worker can look`, async () => {
    const h = await home()
    let now = 1_000_000
    const svc = createJobService({ home: h, authDirPath: authDir(h), botDir: async () => null, now: () => now, log: () => {} })
    expect(await svc.list()).toEqual([])
    // A running job of a worker that is not enrolled (revoked): the next sweep ends it.
    await put(h, 'j-aaaaaaaaaa', { status: 'running', endedAt: undefined, claimedAt: now, beatAt: now })
    now += LIST_SWEEP_FRESH_MS - 1
    expect((await svc.list())[0]!.status).toBe('running')
    // get() always looks at the job itself.
    expect((await svc.get('j-aaaaaaaaaa'))?.status).toBe('failed')
    await put(h, 'j-bbbbbbbbbb', { status: 'running', endedAt: undefined, claimedAt: now, beatAt: now, createdAt: 2 })
    now += 2
    expect((await svc.list()).map(j => `${j.id} ${j.status} ${j.reason}`)).toEqual(['j-aaaaaaaaaa failed worker revoked', 'j-bbbbbbbbbb failed worker revoked'])
  })

  test('sweeps asked for while one waits its turn are that one', async () => {
    const h = await home()
    let now = 1_000_000
    for (let i = 0; i < 5; i++) await put(h, `j-aaaaaaaaa${i}`, { status: 'running', endedAt: undefined, claimedAt: now, beatAt: now, createdAt: i })
    const lines: string[] = []
    const svc = createJobService({ home: h, authDirPath: authDir(h), botDir: async () => null, now: () => now, log: l => lines.push(l) })
    now += 1
    const all = [svc.sweepAll(), svc.sweepAll(), svc.sweepAll(), svc.list(), svc.list()]
    expect(all[0]).toBe(all[1])
    expect(all[1]).toBe(all[2])
    await Promise.all(all)
    expect((await svc.list()).every(j => j.status === 'failed')).toBe(true)
    // Asked after it started: a new one, so nothing that changed meanwhile is missed.
    const later = svc.sweepAll()
    expect(later).not.toBe(all[0])
    await later
  })
})

describe('the work does not grow with the jobs kept', () => {
  const KEPT = 200
  /** A home with KEPT ended jobs and two running on demo-host, and how many record files were looked at. */
  async function busy() {
    const h = await home()
    const inv = await createInvite(authDir(h), 'demo-host')
    if (!inv.ok) throw new Error(inv.error)
    const joined = await consumeInvite(authDir(h), inv.token, { nodeId: 'nDEMO1', publicKey: newWorkerKeys().publicKey })
    if (!joined.ok) throw new Error(joined.error)
    const t = Date.now()
    for (let i = 0; i < KEPT; i++) await put(h, `j-aaaaaaa${String(i).padStart(3, '0')}`, { createdAt: i, endedAt: t })
    for (const id of ['j-bbbbbbbbb1', 'j-bbbbbbbbb2']) await put(h, id, { status: 'running', endedAt: undefined, createdAt: t, claimedAt: t, startedAt: t, beatAt: t, timeoutSec: 3600 })
    const looks = { n: 0 }
    const svc = createJobService({ home: h, authDirPath: authDir(h), botDir: async () => null, log: () => {}, recordStat: p => { looks.n++; return stat(p) } })
    return { h, svc, looks, t }
  }

  test('a sweep and a list look at the open jobs only, once the ended ones are known and nothing else wrote there', async () => {
    const { svc, looks } = await busy()
    await Bun.sleep(80) // a folder changed this moment is not trusted yet (job-ids.ts SETTLED_MS)
    await svc.sweepAll()
    expect(looks.n).toBeGreaterThanOrEqual(KEPT + 2)
    looks.n = 0
    await svc.sweepAll()
    for (let i = 0; i < 5; i++) expect((await svc.list()).length).toBe(KEPT + 2)
    expect(looks.n).toBeGreaterThan(0)
    expect(looks.n).toBeLessThan(40)
  })

  test("the service's own changes of a running job do not send it to the files of the ended ones", async () => {
    const { svc, looks } = await busy()
    await Bun.sleep(80)
    await svc.sweepAll()
    looks.n = 0
    for (let i = 0; i < 5; i++) {
      expect((await svc.cancel('j-bbbbbbbbb1', `reason ${i}`))?.id).toBe('j-bbbbbbbbb1')
      expect((await svc.list()).length).toBe(KEPT + 2)
    }
    expect(looks.n).toBeLessThan(60)
  })

  test("a worker's request for its next job looks at no job known to have ended", async () => {
    const { h, svc, looks } = await busy()
    await svc.sweepAll()
    looks.n = 0
    expect(await svc.claimNext('demo-host', 0, 1)).toBeNull()
    expect(looks.n).toBeGreaterThan(0)
    expect(looks.n).toBeLessThan(20)
    // One written since, by anything, is found all the same.
    await put(h, 'j-cccccccccc', { status: 'queued', endedAt: undefined, createdAt: Date.now() })
    expect((await svc.claimNext('demo-host', 0, 3))?.job.id).toBe('j-cccccccccc')
  })

  test('every kept job is still in the list and found by its id', async () => {
    const { svc } = await busy()
    await svc.claimNext('demo-host', 0, 1)
    expect((await svc.list()).length).toBe(KEPT + 2)
    expect((await svc.get('j-aaaaaaa000'))?.prompt).toBe('x')
  })

  test('one sweep still does all its steps for a job, each on the record as the step before left it', async () => {
    const { h, svc, t } = await busy()
    const old = t - ARCHIVE_AFTER_MS - 1000
    await put(h, 'j-dddddddddd', { endedAt: old, bundle: { bytes: 1, commits: 1, sha256: 'x', branches: [], at: old }, files: [{ name: 'a.txt', type: 'text/plain', bytes: 1, sha256: 'x', at: old }], lost: { at: old, keyHash: 'x' } })
    await svc.sweepAll()
    expect(await readdir(jobsArchiveDir(h))).toEqual(['j-dddddddddd.json'])
    const j = await svc.get('j-dddddddddd')
    expect([j?.bundle, j?.bundleExpired, j?.files, j?.filesExpired, j?.lost]).toEqual([undefined, true, undefined, true, undefined])
    expect((await svc.list()).some(x => x.id === 'j-dddddddddd')).toBe(false)
  })
})

describe("a card's job that talks a lot", () => {
  test('each report reads only what its card does not have yet, and the card gets every note', async () => {
    const h = await home()
    const inv = await createInvite(authDir(h), 'demo-host')
    if (!inv.ok) throw new Error(inv.error)
    const joined = await consumeInvite(authDir(h), inv.token, { nodeId: 'nDEMO1', publicKey: newWorkerKeys().publicKey })
    if (!joined.ok) throw new Error(joined.error)
    const bot = join(h, 'helperbot')
    await changeBoard(bot, { action: 'add', title: 'Example' }, new Date())
    const card = (await loadBoard(bot, 'helperbot')).tasks[0]!.id
    let now = Date.now()
    const id = 'j-aaaaaaaaaa'
    await put(h, id, { status: 'running', endedAt: undefined, createdAt: now, claimedAt: now, startedAt: now, beatAt: now, timeoutSec: 36_000, jobKeyHash: await digest('an-invented-key'), agent: 'helperbot', card: { bot: 'helperbot', id: card, written: 0, noteAt: 0, started: true, closed: false } })
    let read = 0
    const eventFs = { ...nodeTranscriptFs, open: async (p: string) => { const f = await nodeTranscriptFs.open(p); return { read: async (b: Uint8Array, at: number) => { const n = await f.read(b, at); read += n; return n }, close: () => f.close() } } }
    const svc = createJobService({ home: h, authDirPath: authDir(h), botDir: async () => bot, now: () => now, log: () => {}, eventFs })
    let seq = 0
    const report = async (...events: unknown[]) => { now += 1000; const r = await svc.report(id, 'demo-host', 'an-invented-key', ++seq, events); if (!r.ok) throw new Error(r.error) }
    await report(...Array.from({ length: 200 }, (_, i) => ({ type: 'tool', text: `Step ${i} ${'x'.repeat(1000)}` })))
    await report({ type: 'progress', text: 'Reading.' })
    read = 0
    // A note goes on at once; the next ones wait their minute, asked for again at every report meanwhile.
    for (let i = 0; i < 20; i++) await report({ type: 'note', text: `Example note ${i}.` })
    expect(read).toBeGreaterThan(0)
    expect(read).toBeLessThan(60_000)
    now += 61_000
    await svc.sweepAll()
    const notes = JSON.stringify((await loadBoard(bot, 'helperbot')).tasks[0])
    for (let i = 0; i < 20; i++) expect(notes).toContain(`Example note ${i}.`)
    expect((await svc.get(id))?.card?.written).toBe(221)
  })
})
