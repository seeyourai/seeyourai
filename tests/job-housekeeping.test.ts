// Finished jobs stop piling up: old ended jobs move to the archive (still found by id), and a worker's
// kept checkouts and leftover folders go on a timer, never while a job runs.
import { describe, expect, test } from 'bun:test'
import { mkdir, readdir, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authDir } from '../src/access/auth-store.ts'
import { ARCHIVE_AFTER_MS, createJobService, jobsArchiveDir, jobsDir } from '../src/workers/job-files.ts'
import { tryAllJobSlots, tryJobSlot } from '../src/workers/worker-maintenance.ts'
import { keepJobDir, keptRoot, pruneKept } from '../src/workers/workspace.ts'
import { mkdtemp } from './tmp.ts'
import { sweepLeftovers } from '../src/workers/worker-run-job.ts'
import { commandTmpRoot, makeCommandTmp } from '../src/workers/job-tmp.ts'

const DAY = 24 * 60 * 60 * 1000
const exists = (p: string) => stat(p).then(() => true, () => false)

async function home() {
  const h = await mkdtemp(join(tmpdir(), 'syai-hk-'))
  await mkdir(jobsDir(h), { recursive: true })
  return h
}
const record = (id: string, status: string, endedAt?: number) => ({ id, status, createdAt: 1, endedAt, events: 1, prompt: 'x', timeoutSec: 60, worker: 'demo-host' })
async function put(h: string, id: string, status: string, endedAt?: number) {
  await writeFile(join(jobsDir(h), `${id}.json`), JSON.stringify(record(id, status, endedAt)))
  await writeFile(join(jobsDir(h), `${id}.events.jsonl`), `${JSON.stringify({ type: 'note', text: `hello ${id}`, at: 1 })}\n`)
}

describe('the job list archives old ended jobs', () => {
  test('an ended job older than 30 days moves; list leaves it out; status and logs still find it', async () => {
    const h = await home()
    const now = Date.now()
    await put(h, 'j-aaaaaaaaaa', 'done', now - ARCHIVE_AFTER_MS - DAY)
    await put(h, 'j-bbbbbbbbbb', 'done', now - 2 * DAY)
    await put(h, 'j-cccccccccc', 'running')
    const lines: string[] = []
    const svc = createJobService({ home: h, authDirPath: authDir(h), botDir: async () => null, now: () => now, log: l => lines.push(l) })
    const ids = (await svc.list()).map(j => j.id).sort()
    expect(ids).toEqual(['j-bbbbbbbbbb', 'j-cccccccccc'])
    expect(await exists(join(jobsArchiveDir(h), 'j-aaaaaaaaaa.json'))).toBe(true)
    expect(await exists(join(jobsDir(h), 'j-aaaaaaaaaa.json'))).toBe(false)
    expect(lines.filter(l => l.includes('archived'))).toHaveLength(1)
    expect((await svc.get('j-aaaaaaaaaa'))?.status).toBe('done')
    const ev = await svc.events('j-aaaaaaaaaa', 0)
    expect(JSON.stringify(ev?.events)).toContain('hello j-aaaaaaaaaa')
  })
})

describe('a worker clears checkouts it no longer needs', () => {
  test('a kept checkout stays under 3 days and goes after; a folder outside the jobs root is never touched', async () => {
    const h = await home()
    const outside = join(h, 'precious'); await mkdir(outside); await writeFile(join(outside, 'f'), 'keep me')
    for (const id of ['j-dddddddddd', 'j-eeeeeeeeee']) { await mkdir(join(jobsDir(h), id)); await writeFile(join(jobsDir(h), id, 'w'), id) }
    const t0 = Date.now()
    await keepJobDir(h, 'j-dddddddddd', [], undefined, () => t0)
    await keepJobDir(h, 'j-eeeeeeeeee', [], undefined, () => t0 - 4 * DAY)
    // The older one is already past its time when the next keep prunes; the fresh one stays.
    expect(await pruneKept(h, [], { now: t0 + DAY })).toEqual(['j-eeeeeeeeee'])
    expect(await readdir(keptRoot(h))).toEqual(['j-dddddddddd'])
    expect(await pruneKept(h, [], { now: t0 + 4 * DAY })).toEqual(['j-dddddddddd'])
    expect(await exists(join(outside, 'f'))).toBe(true)
  })

  test('the folder of a job that has not ended stays, however old and however many; it goes once the job ended', async () => {
    const h = await home()
    const t0 = Date.now()
    const keep = async (id: string) => { await mkdir(join(jobsDir(h), id)); await writeFile(join(jobsDir(h), id, 'w'), id); await keepJobDir(h, id, [], undefined, () => t0) }
    await put(h, 'j-dddddddddd', 'queued')
    await keep('j-dddddddddd')
    expect(await pruneKept(h, [], { now: t0 + 9 * DAY })).toEqual([])
    expect(await pruneKept(h, [], { now: t0, max: 0 })).toEqual([])
    expect(await exists(join(keptRoot(h), 'j-dddddddddd', 'w'))).toBe(true)
    await writeFile(join(jobsDir(h), 'j-dddddddddd.json'), '{"id": "j-dd')
    expect(await pruneKept(h, [], { now: t0 + 9 * DAY })).toEqual([])
    await put(h, 'j-dddddddddd', 'done', t0)
    expect(await pruneKept(h, [], { now: t0 + 9 * DAY })).toEqual(['j-dddddddddd'])
  })
})

describe('the worker timer sweep', () => {
  test('sweepLeftovers removes a leftover folder with one log line and keeps the records beside it', async () => {
    const h = await home()
    await put(h, 'j-ffffffffff', 'done', Date.now())
    await mkdir(join(jobsDir(h), 'j-ffffffffff'))
    await writeFile(join(jobsDir(h), 'j-ffffffffff', 'big'), 'x')
    await mkdir(join(jobsDir(h), '.tmp', 'j-ffffffffff', 'deep'), { recursive: true })
    const lines: string[] = []
    await sweepLeftovers({ home: h, botDirs: [], env: { CLAUDE_CONFIG_DIR: join(h, 'claude') } } as never, l => lines.push(l))
    expect(await exists(join(jobsDir(h), 'j-ffffffffff'))).toBe(false)
    expect(await exists(join(jobsDir(h), '.tmp'))).toBe(false)
    expect(lines.filter(l => l.includes('removed a folder left by an earlier run'))).toHaveLength(1)
    expect(await exists(join(jobsDir(h), 'j-ffffffffff.json'))).toBe(true)
    expect(await exists(join(jobsDir(h), 'j-ffffffffff.events.jsonl'))).toBe(true)
  })
  test('it removes the temp folders left outside the jobs folder, only those named as jobs', async () => {
    const h = await home()
    const base = await mkdtemp(join(tmpdir(), 'syai-hkt-'))
    const log: string[] = []
    const left = await makeCommandTmp({ home: h, id: 'j-ffffffffff', jobsRoot: jobsDir(h), base, log: l => log.push(l) })
    const other = join(commandTmpRoot(jobsDir(h), base), 'not-a-job')
    await mkdir(other)
    await sweepLeftovers({ home: h, botDirs: [], tmpBase: base, env: { CLAUDE_CONFIG_DIR: join(h, 'claude') } } as never, l => log.push(l))
    expect(await exists(left)).toBe(false)
    expect(await exists(other)).toBe(true)
    expect(log).toEqual([])
  })

  test('the timer takes every slot first: while a job holds one it gets none, so the sweep does not run', async () => {
    const h = await home()
    const hold = tryJobSlot(h, 3, false)!
    expect(tryAllJobSlots(h)).toBeNull()
    hold()
    const all = tryAllJobSlots(h)
    expect(all).not.toBeNull()
    all!()
  })
})
