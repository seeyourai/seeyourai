// What jobs and clones cost from the job records (lib/jobs/job-usage.ts). Invented data only.

import { describe, expect, test } from 'bun:test'
import { jobUsageReport } from '../src/lib/jobs/job-usage.ts'

const NOW = Date.parse('2026-03-10T12:00:00Z')
const DAY = 86_400_000
const job = (id: string, o: Record<string, unknown> = {}) => ({ id, worker: 'demo-linux', status: 'done' as const, createdAt: NOW - DAY, endedAt: NOW - DAY + 60_000, agent: 'helperbot', ...o })
const tokens = { input: 1000, output: 200 }

describe('jobUsageReport', () => {
  const jobs = [
    job('j-a', { costUsd: 1.5, tokens, modelUsed: 'claude-example-1', card: { bot: 'helperbot', id: 'TASK-1' } }),
    job('j-b', { equivCostUsd: 0.4, tokens }),
    job('j-c', { worker: 'demo-mac', costUsd: 3, tokens }),
    job('j-d', { tokens }), // tokens, nothing priced
    job('j-e'), // reported nothing
    job('j-f', { status: 'running', costUsd: 9 }),
    job('j-g', { costUsd: 7, endedAt: NOW - 60 * DAY, createdAt: NOW - 60 * DAY }), // out of the window
    job('j-h', { worker: 'demo-mac', costUsd: 1, tokens, clone: { id: 'i-3f9a' } }),
    job('j-i', { worker: 'demo-mac', costUsd: 2, tokens, clone: { id: 'i-3f9a' } }), // the same clone again
  ]
  const r = jobUsageReport(jobs, { now: NOW, local: 'demo-host' })

  test('groups by computer and kind; a job with no card counts; approximate cost stays apart from reported cost', () => {
    const linux = r.computers.find(c => c.computer === 'demo-linux')!
    expect(linux).toMatchObject({ jobs: 3, costUsd: 1.5, approxUsd: 0.4, unpriced: 1 })
    const mac = r.computers.find(c => c.computer === 'demo-mac')!
    expect(mac).toMatchObject({ jobs: 2, costUsd: 6, jobKind: { job: 1, clone: 1 } })
    expect(r.computers[0]!.computer).toBe('demo-mac') // dearest first
    expect(r.kinds.job.jobs).toBe(4)
    expect(r.kinds.clone).toMatchObject({ jobs: 1, costUsd: 3 })
    expect(r.noCard.jobs).toBe(4) // j-b, j-c, j-d and the clone
  })
  test('the dearest jobs and clones, with a clone\'s jobs added up; nothing but numbers and ids', () => {
    expect(r.topJobs.map(x => x.id)).toEqual(['j-c', 'j-a', 'j-b', 'j-d'])
    expect(r.topJobs.find(x => x.id === 'j-b')).toMatchObject({ approx: true, costUsd: 0.4 })
    expect(r.topClones).toHaveLength(1)
    expect(r.topClones[0]).toMatchObject({ id: 'i-3f9a', costUsd: 3, tokens: { input: 2000, output: 400 } })
    expect(Object.keys(r.topJobs[0]!).sort()).toEqual(['agent', 'approx', 'approxUsd', 'at', 'computer', 'costUsd', 'id', 'kind', 'model', 'tokens'])
  })
  test('a clone with real and list-price jobs keeps the two sums apart', () => {
    const m = jobUsageReport([
      job('j-1', { costUsd: 2, tokens, clone: { id: 'i-aa11' } }),
      job('j-2', { equivCostUsd: 0.5, tokens, clone: { id: 'i-aa11' } }),
    ], { now: NOW, local: 'demo-host' })
    expect(m.topClones[0]).toMatchObject({ id: 'i-aa11', costUsd: 2.5, approxUsd: 0.5, approx: true })
    expect(m.computers[0]).toMatchObject({ costUsd: 2, approxUsd: 0.5 })
    expect(m.kinds.clone).toMatchObject({ costUsd: 2, approxUsd: 0.5 })
  })
  test('the local worker reads as this computer', () => {
    const l = jobUsageReport([job('j-l', { worker: 'this-computer', costUsd: 1, tokens })], { now: NOW, local: 'demo-host' })
    expect(l.computers[0]!.computer).toBe('demo-host')
  })
})

