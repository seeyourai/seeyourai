// The kept job records (workers/job-records.ts): an ended job is kept without its long parts, its file is left as it is, a change by any
// other program is seen, and nothing that was cut off can be written over the whole record.
import { describe, expect, test } from 'bun:test'
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { authDir } from '../src/access/auth-store.ts'
import { createJobService } from '../src/workers/job-files.ts'
import { jobView } from '../src/workers/job-route-kit.ts'
import { jobRoutes } from '../src/workers/job-routes.ts'
import { createJobRecords, isShort, jobRecords, shortRecord, withLongParts } from '../src/workers/job-records.ts'
import { titleOf } from '../src/workers/job-lines.ts'
import type { Job } from '../src/workers/job-store.ts'
import { mkdtemp } from './tmp.ts'

const LONG = 'An example line of a long task.\n'.repeat(500)
const job = (id: string, o: Partial<Job> = {}): Job => ({
  id, worker: 'demo-host', status: 'done', createdAt: 1, endedAt: 2, timeoutSec: 60, seq: 0, events: 0, eventBytes: 0, prompt: `Task EXA-1: an example\n${LONG}`, result: LONG,
  doneCall: { summary: LONG, at: 2 }, package: { sha256: 'x', files: 1, bytes: 9, manifest: { files: [{ path: 'memory/a.md', part: 'memory', bytes: 9 }] } } as unknown as Job['package'], ...o,
})
async function folder(jobs: Job[]) {
  const dir = join(await mkdtemp(join(tmpdir(), 'syai-records-')), 'jobs')
  await mkdir(dir)
  const put = async (j: Job) => { await writeFile(join(dir, '.next.tmp'), JSON.stringify(j)); await rename(join(dir, '.next.tmp'), join(dir, `${j.id}.json`)) }
  for (const j of jobs) await put(j)
  await Bun.sleep(80) // a folder changed this moment is not trusted yet (job-ids.ts SETTLED_MS)
  const looks = { n: 0 }
  return { dir, put, looks, records: createJobRecords(dir, { stat: p => { looks.n++; return stat(p) } }) }
}

describe('what is kept of a job', () => {
  test('an ended one comes from a list without its long parts, and whole when it is asked for', async () => {
    const { dir, records } = await folder([job('j-aaaaaa')])
    const file = await readFile(join(dir, 'j-aaaaaa.json'), 'utf8')
    const [j] = await records.all()
    expect(isShort(j!)).toBe(true)
    expect([j!.result, j!.doneCall?.summary, j!.package]).toEqual([undefined, '', { sha256: 'x', files: 1, bytes: 9 }] as never)
    expect(JSON.stringify(j).length).toBeLessThan(600)
    expect((await records.whole([j!]))[0]).toEqual(JSON.parse(file))
    expect(await records.one('j-aaaaaa')).toEqual(JSON.parse(file))
    expect(await readFile(join(dir, 'j-aaaaaa.json'), 'utf8')).toBe(file)
  })

  test('one that runs, that its card still waits for, or whose owner is still to be told is kept whole', async () => {
    const card = { bot: 'helperbot', id: 'EXA-1', written: 0, noteAt: 0, started: true, closed: false }
    const { records } = await folder([
      job('j-aaaaaa', { status: 'running' }),
      job('j-bbbbbb', { card }),
      job('j-cccccc', { card: { ...card, closed: true }, notice: { state: 'held' } }),
      job('j-dddddd', { card: { ...card, closed: true }, notice: { state: 'sent' } }),
    ])
    expect(Object.fromEntries((await records.all()).map(j => [j.id, isShort(j)]))).toEqual({ 'j-aaaaaa': false, 'j-bbbbbb': false, 'j-cccccc': false, 'j-dddddd': true })
  })

  test('a reviewer keeps its words: a landing is decided by them', () => {
    const short = shortRecord(job('j-aaaaaa', { helper: { commit: 'c', base: 'b' } as Job['helper'], result: 'VERDICT: SHIP' }))
    expect(short.result).toBe('VERDICT: SHIP')
  })

  test('one that went away while a list is sent is left out, never sent cut short', async () => {
    const { dir, records } = await folder([job('j-aaaaaa'), job('j-bbbbbb')])
    const listed = await records.all()
    await rm(join(dir, 'j-aaaaaa.json'))
    expect((await records.whole(listed)).map(j => [j.id, j.result])).toEqual([['j-bbbbbb', LONG]])
  })

  test('a fresh look sees an ended record that was edited in place, which its folder does not show', async () => {
    const { dir, records } = await folder([job('j-aaaaaa')])
    expect((await records.all())[0]!.worker).toBe('demo-host')
    await writeFile(join(dir, 'j-aaaaaa.json'), JSON.stringify(job('j-aaaaaa', { worker: 'demo-other' })))
    expect((await records.all({ fresh: true }))[0]!.worker).toBe('demo-other')
  })

  test('the title of a job is the same from what is kept', () => {
    const prompts = ['', 'one line', '\n\n  Task EXA-1: with its card  \nmore', `Build EXA-1 now\nCommit on the job branch.\n  The real one ${'x'.repeat(900)}\nmore`, 'Build EXA-1 now', 'Task EXA-1:\nmore', 'é'.repeat(700)]
    for (const prompt of prompts) for (const card of [undefined, 'EXA-1']) expect(titleOf(shortRecord(job('j-aaaaaa', { prompt })).prompt, card)).toBe(titleOf(prompt, card))
  })

  test('a changed copy of a short one is written with its long parts back, or not at all', () => {
    const whole = job('j-aaaaaa')
    const changed = { ...shortRecord(whole), bundleExpired: true as const }
    expect(isShort(changed)).toBe(true)
    expect(JSON.parse(JSON.stringify(withLongParts(changed, whole)))).toEqual({ ...whole, bundleExpired: true })
    expect(() => withLongParts(changed, null)).toThrow('cannot be read')
  })
})

describe('a change is seen', () => {
  test('of an ended job, by another program: at the next list, and nothing is looked at when nothing changed', async () => {
    const { dir, put, records, looks } = await folder([job('j-aaaaaa'), job('j-bbbbbb')])
    await records.all()
    looks.n = 0
    expect((await records.all()).length).toBe(2)
    expect(looks.n).toBe(0)
    await put(job('j-aaaaaa', { costUsd: 4 }))
    expect((await records.all()).find(j => j.id === 'j-aaaaaa')?.costUsd).toBe(4)
    await rm(join(dir, 'j-bbbbbb.json'))
    expect((await records.all()).map(j => j.id)).toEqual(['j-aaaaaa'])
  })

  test("by the service itself, while a list is being made: the job is in it, and the next list has the change", async () => {
    const { put, records } = await folder([job('j-aaaaaa'), job('j-bbbbbb')])
    await records.all()
    const lists: Promise<Job[]>[] = []
    for (let i = 1; i <= 20; i++) {
      lists.push(records.all())
      await records.write('j-aaaaaa', () => put(job('j-aaaaaa', { costUsd: i })))
      expect((await records.all()).find(j => j.id === 'j-aaaaaa')?.costUsd).toBe(i)
    }
    for (const l of await Promise.all(lists)) expect(l.map(j => j.id).sort()).toEqual(['j-aaaaaa', 'j-bbbbbb'])
  })

  test('a job that ends, and one that is opened again, are told apart by who asks for the open ones', async () => {
    const { put, records } = await folder([job('j-aaaaaa', { status: 'running' }), job('j-bbbbbb')])
    expect((await records.unfinished()).map(j => j.id)).toEqual(['j-aaaaaa'])
    await records.write('j-aaaaaa', () => put(job('j-aaaaaa')))
    expect(await records.unfinished()).toEqual([])
    await records.write('j-bbbbbb', () => put(job('j-bbbbbb', { status: 'queued' })))
    expect((await records.unfinished()).map(j => j.id)).toEqual(['j-bbbbbb'])
  })
})

test('GET /api/jobs with no limit answers every record whole, oldest first, as it always did; so does one with a limit', async () => {
  for (const many of [0, 1, 50, 120]) {
    const made = Array.from({ length: many }, (_, i) => job(`j-aaa${String(i).padStart(3, '0')}`, { createdAt: i + 1, endedAt: i + 2, ...(i % 40 === 7 ? { status: 'queued' as const, endedAt: undefined, createdAt: Date.now() + i } : {}) }))
    const { dir } = await folder(made)
    const home = dirname(dir)
    const jobs = createJobService({ home, authDirPath: authDir(home), botDir: async () => null, log: () => {} })
    // Queued ones are left alone: nothing sweeps here.
    const o = { seeyouraiHome: home, jobs: { ...jobs, list: async () => (await jobRecords(dir).all()).sort((a, b) => a.createdAt - b.createdAt) }, identify: async () => null, log: () => {} }
    const ask = async (q: string) => {
      const req = new Request(`http://127.0.0.1:4300/api/jobs${q}`)
      const r = (await jobRoutes(req, new URL(req.url), { access: 'full', via: 'loopback', signIn: false } as never, o))!
      expect(r.headers.get('content-type')).toContain('application/json')
      return (await r.json() as { jobs: Job[] }).jobs
    }
    const want = JSON.parse(JSON.stringify(made.sort((a, b) => a.createdAt - b.createdAt).map(jobView)))
    const got = await ask('')
    expect(got.map(j => j.id)).toEqual(want.map((j: Job) => j.id))
    for (const [i, j] of got.entries()) if (j.status === 'done') expect(j).toEqual(want[i])
    for (const j of await ask('?limit=3')) expect(j.result).toBe(LONG)
  }
})
