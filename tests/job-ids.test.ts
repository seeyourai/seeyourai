// The names of the job records in a jobs folder, kept while the folder is the same (workers/job-ids.ts): nobody ever
// misses a record that exists, whoever wrote it and however coarsely the file system keeps its times.
import { describe, expect, test } from 'bun:test'
import { mkdir, readdir, rename, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authDir } from '../src/access/auth-store.ts'
import { allJobsReader, cloneJobReader, jobNumbers } from '../src/workers/clone-jobs.ts'
import { createJobService, jobsDir } from '../src/workers/job-files.ts'
import { createJobIds, jobRecordIds, SETTLED_COARSE_MS, SETTLED_MS } from '../src/workers/job-ids.ts'
import { workerLines } from '../src/workers/worker-list.ts'
import { consumeInvite, createInvite } from '../src/workers/worker-tokens.ts'
import { newWorkerKeys } from '../src/workers/worker-trust.ts'
import { mkdtemp } from './tmp.ts'

async function home() {
  const h = await mkdtemp(join(tmpdir(), 'syai-ids-'))
  await mkdir(jobsDir(h), { recursive: true })
  return h
}
const A = 'j-aaaaaaaaaa'
const B = 'j-bbbbbbbbbb'
const C = 'j-cccccccccc'
const record = (id: string, o: Record<string, unknown> = {}) => JSON.stringify({ id, status: 'done', createdAt: 1, endedAt: Date.now(), events: 0, eventBytes: 0, seq: 0, prompt: 'x', timeoutSec: 60, worker: 'demo-host', ...o })
const put = (h: string, id: string, o: Record<string, unknown> = {}) => writeFile(join(jobsDir(h), `${id}.json`), record(id, o))
const sorted = async (ids: Promise<readonly string[]>) => [...await ids].sort()

/** A reader on the real file system whose clock is an hour ahead, so each folder has long settled, and how often it listed. */
function settled() {
  const n = { lists: 0, looks: 0 }
  const names = createJobIds({ now: () => Date.now() + 3_600_000, stat: d => { n.looks++; return stat(d, { bigint: true }) }, list: d => { n.lists++; return readdir(d) } })
  return { n, ids: names.ids }
}

describe('the names are listed again only when the folder changed', () => {
  test('100 calls on an unchanged folder list it once and give the same array', async () => {
    const h = await home()
    await put(h, A)
    await writeFile(join(jobsDir(h), `${A}.events.jsonl`), '')
    await writeFile(join(jobsDir(h), 'j-short.json'), '{}')
    const { ids, n } = settled()
    const first = await ids(jobsDir(h))
    expect(first).toEqual([A])
    for (let i = 0; i < 99; i++) expect(await ids(jobsDir(h))).toBe(first)
    expect(n).toEqual({ lists: 1, looks: 100 })
  })

  test('a record another process writes right after a listing is there at the next call; a deleted one is gone', async () => {
    const h = await home()
    await put(h, A)
    expect(await sorted(jobRecordIds(jobsDir(h)))).toEqual([A])
    const wrote = Bun.spawnSync([process.execPath, '-e', 'require("fs").writeFileSync(process.argv[1], "{}")', join(jobsDir(h), `${B}.json`)])
    expect(wrote.exitCode).toBe(0)
    expect(await sorted(jobRecordIds(jobsDir(h)))).toEqual([A, B])
    await rm(join(jobsDir(h), `${A}.json`))
    expect(await sorted(jobRecordIds(jobsDir(h)))).toEqual([B])
  })

  test('hundreds of records written one right after another: each is there at the next call', async () => {
    const h = await home()
    for (let i = 0; i < 300; i++) {
      const id = `j-d${String(i).padStart(9, '0')}`
      await put(h, id)
      expect(await jobRecordIds(jobsDir(h))).toContain(id)
    }
  })

  test('a record written again changes the folder and not the names: the same array', async () => {
    const h = await home()
    await put(h, A)
    const { ids, n } = settled()
    const first = await ids(jobsDir(h))
    await writeFile(join(jobsDir(h), '.next.tmp'), record(A, { result: 'more' }))
    await rename(join(jobsDir(h), '.next.tmp'), join(jobsDir(h), `${A}.json`))
    expect(await ids(jobsDir(h))).toBe(first)
    expect(n.lists).toBe(2)
  })

  test('the folder missing, then made, then replaced by another, then missing again', async () => {
    const h = await mkdtemp(join(tmpdir(), 'syai-ids-'))
    const { ids } = settled()
    const dir = jobsDir(h)
    expect(await ids(dir)).toEqual([])
    await mkdir(dir)
    await put(h, A)
    expect(await ids(dir)).toEqual([A])
    const other = await home()
    await put(other, B)
    // The same modification time: it is another folder all the same.
    const { atime, mtime } = await stat(dir)
    await utimes(jobsDir(other), atime, mtime)
    await rename(dir, `${dir}.old`)
    await rename(jobsDir(other), dir)
    expect(await ids(dir)).toEqual([B])
    await rm(dir, { recursive: true })
    expect(await ids(dir)).toEqual([])
  })
})

describe('a file system that keeps its times coarsely', () => {
  /** A made-up folder whose clock moves every `tick` ms, on a clock the test moves. */
  function coarse(tick: number, tail: bigint) {
    const s = { t: 1_000_000_000, changed: 1_000_000_000, files: [`${A}.json`], lists: 0, during: null as null | (() => void) }
    const { ids } = createJobIds({
      now: () => s.t,
      stat: async () => { const ns = BigInt(Math.floor(s.changed / tick) * tick) * 1_000_000n + tail; return { dev: 1n, ino: 1n, ctimeNs: ns, mtimeNs: ns } },
      list: async () => { s.lists++; const got = [...s.files]; s.during?.(); s.during = null; return got },
    })
    return { s, ids: () => ids('/demo/jobs'), add: (id: string) => { s.files.push(`${id}.json`); s.changed = s.t } }
  }

  for (const [what, tick, tail, wait] of [['10 ms', 10, 7n, SETTLED_MS], ['2 seconds', 2000, 0n, SETTLED_COARSE_MS]] as const) {
    test(`times kept to ${what}: two writes under one time are both seen, and the names are kept once it settled`, async () => {
      const { s, ids, add } = coarse(tick, tail)
      add(B)
      expect(await ids()).toEqual([A, B])
      s.t += 1
      add(C)
      expect(await ids()).toEqual([A, B, C])
      s.t += tick + wait
      await ids()
      const lists = s.lists
      for (let i = 0; i < 10; i++) expect(await ids()).toEqual([A, B, C])
      expect(s.lists).toBe(lists)
    })
  }

  test('a record written while the folder is being listed is there at the next call', async () => {
    const { s, ids, add } = coarse(10, 7n)
    s.t += 10_000
    s.during = () => add(B)
    expect(await ids()).toEqual([A])
    s.t += 10_000
    expect(await ids()).toEqual([A, B])
  })

  test('another folder with the very same times is listed', async () => {
    let ino = 1n
    const { ids } = createJobIds({ stat: async () => ({ dev: 1n, ino, ctimeNs: 7n, mtimeNs: 7n }), list: async () => [ino === 1n ? `${A}.json` : `${B}.json`] })
    expect(await ids('/demo/jobs')).toEqual([A])
    ino = 2n
    expect(await ids('/demo/jobs')).toEqual([B])
  })

  test('a folder time ahead of the clock is never trusted', async () => {
    const { s, ids } = coarse(10, 7n)
    s.t -= 60_000
    for (let i = 0; i < 5; i++) await ids()
    expect(s.lists).toBe(5)
  })
})

describe('callers that asked together', () => {
  test('one listing answers those who asked before it began; a record this program wrote since is not left out', async () => {
    const files = [`${A}.json`]
    let lists = 0
    const names = createJobIds({ now: () => 0, stat: async () => ({ dev: 1n, ino: 1n, ctimeNs: 1n, mtimeNs: 1n }), list: async () => { lists++; return [...files] } })
    const since = performance.now()
    await Bun.sleep(1)
    for (let i = 0; i < 5; i++) expect(await names.ids('/demo/jobs', { since })).toEqual([A])
    expect(lists).toBe(1)
    // Asked after that listing: a new one.
    await names.ids('/demo/jobs', { since: performance.now() })
    expect(lists).toBe(2)
    // A known record written again changes nothing; a new one does.
    names.wrote('/demo/jobs', A)
    await names.ids('/demo/jobs', { since })
    expect(lists).toBe(2)
    files.push(`${B}.json`)
    names.wrote('/demo/jobs', B)
    expect(await names.ids('/demo/jobs', { since })).toEqual([A, B])
  })

  test('workers that wait for a job: one made while they are being answered reaches the one it is for', async () => {
    const h = await home()
    for (const name of ['demo-a', 'demo-b', 'demo-c']) {
      const inv = await createInvite(authDir(h), name)
      if (!inv.ok) throw new Error(inv.error)
      const joined = await consumeInvite(authDir(h), inv.token, { nodeId: `n${name}`, publicKey: newWorkerKeys().publicKey })
      if (!joined.ok) throw new Error(joined.error)
    }
    const svc = createJobService({ home: h, authDirPath: authDir(h), botDir: async () => null, log: () => {} })
    // Asked in this order, so the job is made after the first worker's look and before the last one's.
    const first = svc.claimNext('demo-a', 0, 1)
    const made = svc.create({ worker: 'demo-c', prompt: 'An example task.' } as Parameters<typeof svc.create>[0])
    const last = svc.claimNext('demo-c', 0, 1)
    expect(await first).toBeNull()
    const got = await made
    if (!got.ok) throw new Error(got.error)
    expect((await last)?.job.id).toBe(got.job.id)
  })
})

describe('the readers on top see each change', () => {
  test('clones, all records, the numbers and the worker lines', async () => {
    const h = await home()
    const clone = (id: string) => ({ status: 'running', endedAt: undefined, clone: { id } })
    const worker = [{ name: 'demo-host', tokenHash: 'h' }]
    const clones = cloneJobReader(h)
    const every = allJobsReader(h)
    const see = async () => ({ clones: (await clones()).map(j => j.id).sort(), all: (await every()).map(j => j.id).sort(), numbers: (await jobNumbers(h)).map(j => j.id).sort(), busy: (await workerLines(h, worker, 1)).get('demo-host')!.busy })
    await put(h, A)
    expect(await see()).toEqual({ clones: [], all: [A], numbers: [A], busy: 0 })
    await put(h, B, clone('i-00000001'))
    expect(await see()).toEqual({ clones: [B], all: [A, B], numbers: [A, B], busy: 1 })
    // Torn, then whole: found once it can be read.
    await writeFile(join(jobsDir(h), `${C}.json`), '{"id": "j-cc')
    expect((await see()).clones).toEqual([B])
    await put(h, C, clone('i-00000002'))
    expect(await see()).toEqual({ clones: [B, C], all: [A, B, C], numbers: [A, B, C], busy: 2 })
    await put(h, B, { clone: { id: 'i-00000001' } })
    await rm(join(jobsDir(h), `${A}.json`))
    expect(await see()).toEqual({ clones: [B, C], all: [B, C], numbers: [B, C], busy: 1 })
  })
})
