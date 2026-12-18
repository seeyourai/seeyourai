// The job store on a busy computer (lib/jobs/job-files.ts): a record is read again only after it changed, by the
// service or by anything else; `list` sweeps at most every LIST_SWEEP_FRESH_MS, and says how old its time-based
// part may be; sweeps asked for together are one. tools/perf/daemon-busy.ts measures what this saves.
import { describe, expect, test } from 'bun:test'
import { mkdir, rename, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authDir } from '../src/lib/access/auth-store.ts'
import { createJobService, jobsDir, LIST_SWEEP_FRESH_MS } from '../src/lib/jobs/job-files.ts'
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
    expect((await svc.list()).map(j => j.result)).toEqual(['third, longer'])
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
