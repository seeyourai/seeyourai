// Jobs and the computers that run them (src/workers/index.ts, view.ts): what a caller can ask without starting anything.
// The routes and services behind it are tested where they are built (jobs-store, workers, worker-e2e, local-jobs).

import { describe, expect, test } from 'bun:test'
import { mkdirSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { isFinal, jobsAt, LOCAL_WORKER, pickPlacement, workersAt } from '../src/workers/index.ts'
import { newJob } from '../src/workers/job-store.ts'
import { cardWorker, DEFAULT_SLOTS, TIER_NAMES, type Tier } from '../src/workers/view.ts'
import { mkdtempSync } from './tmp'

const NOW = Date.now()
const write = (home: string, id: string, o: { worker?: string; status?: 'queued' | 'done'; clone?: boolean } = {}) => {
  const job = { ...newJob({ id, worker: o.worker ?? 'demo-host', prompt: 'say hello' }, NOW), status: o.status ?? 'queued', ...(o.clone ? { clone: { agent: 'helperbot', id: 'i-0123abcd' } } : {}) }
  mkdirSync(join(home, 'jobs'), { recursive: true })
  writeFileSync(join(home, 'jobs', `${id}.json`), JSON.stringify(job))
  return job
}

describe('jobsAt(home)', () => {
  test('a home with no jobs has none to read', async () => {
    const home = mkdtempSync('workers-door-')
    expect(await jobsAt(home).reader()()).toEqual([])
    expect(await jobsAt(home).clones()()).toEqual([])
    expect(jobsAt(home).dir).toBe(join(home, 'jobs'))
  })

  test('the reader returns every record; clones() only the jobs that are copies of an agent', async () => {
    const home = mkdtempSync('workers-door-')
    write(home, 'j-aaaaaa', { status: 'done' })
    write(home, 'j-bbbbbb', { clone: true })
    expect((await jobsAt(home).reader()()).map(j => j.id).sort()).toEqual(['j-aaaaaa', 'j-bbbbbb'])
    expect((await jobsAt(home).clones()()).map(j => j.id)).toEqual(['j-bbbbbb'])
  })

  test('since: a record not written since then is not read', async () => {
    const home = mkdtempSync('workers-door-')
    write(home, 'j-aaaaaa', { status: 'done' })
    const old = (NOW - 3 * 86_400_000) / 1000
    utimesSync(join(home, 'jobs', 'j-aaaaaa.json'), old, old)
    write(home, 'j-bbbbbb', { status: 'done' })
    expect((await jobsAt(home).reader({ since: NOW - 86_400_000 })()).map(j => j.id)).toEqual(['j-bbbbbb'])
  })

  test('a file that is not a job record is skipped, and a finished job is final', async () => {
    const home = mkdtempSync('workers-door-')
    write(home, 'j-aaaaaa', { status: 'done' })
    writeFileSync(join(home, 'jobs', 'j-bbbbbb.json'), 'not json')
    writeFileSync(join(home, 'jobs', 'notes.json'), '{}')
    const read = await jobsAt(home).reader()()
    expect(read.map(j => j.id)).toEqual(['j-aaaaaa'])
    expect(isFinal(read[0]!.status)).toBe(true)
    expect(isFinal('queued')).toBe(false)
  })
})

describe('workersAt(home)', () => {
  test('a home that has enrolled none lists none, and says why a computer cannot take a job', async () => {
    const home = mkdtempSync('workers-door-')
    const workers = workersAt(home)
    expect(await workers.list()).toEqual([])
    expect(await workers.file()).toEqual({ workers: [], invites: [] })
    expect(await workers.away('demo-host', NOW)).toBe('demo-host is not a computer of this one any more')
  })

  test('this computer\'s own runner is never away', async () => {
    expect(await workersAt(mkdtempSync('workers-door-')).away(LOCAL_WORKER, NOW)).toBeNull()
  })

  test('a damaged workers file lists none and does not throw', async () => {
    const home = mkdtempSync('workers-door-')
    mkdirSync(join(home, 'auth'))
    writeFileSync(join(home, 'auth', 'workers.json'), '{ broken')
    expect(await workersAt(home).list()).toEqual([])
  })
})

describe('placement and the pages\' words', () => {
  test('a job that asks for a computer that is not there is refused with a reason, not placed', () => {
    const p = pickPlacement({ on: 'demo-host', harness: 'claude' } as never, [])
    expect(p.ok).toBe(false)
  })

  test('the card label says where to run, and the tiers have names', () => {
    expect(cardWorker({ labels: ['on: demo-linux'] })).toBe('demo-linux')
    expect(cardWorker({ labels: ['bug'] })).toBeNull()
    expect(Object.keys(TIER_NAMES).length).toBeGreaterThan(2)
    const t: Tier = 'workhorse'
    expect(TIER_NAMES[t]).toBeTruthy()
    expect(DEFAULT_SLOTS).toBeGreaterThan(0)
  })
})
