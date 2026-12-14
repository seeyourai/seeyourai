// Plan spend of jobs as cost buckets (lib/claude/plan-job-costs.ts). Invented data only.

import { describe, expect, test } from 'bun:test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { jobCostBuckets, mergeJobBuckets } from '../src/lib/claude/plan-job-costs.ts'
import { gatherPlanMeter } from '../src/commands/plan-meter-run.ts'
import { LOCAL_WORKER } from '../src/lib/jobs/run-record.ts'
import { mkdtempSync } from './tmp'

const B = 600_000
const T0 = Date.parse('2026-03-10T10:00:00Z')
const job = (o: Record<string, unknown> = {}) => ({ worker: 'demo-linux', status: 'done', startedAt: T0, endedAt: T0 + 3 * B, costUsd: 3, ...o }) as never
const sum = (b: Record<string, number> | undefined) => Object.values(b ?? {}).reduce((a, v) => a + v, 0)
const opts = { computer: 'demo-host', from: T0 - 86_400_000 }

describe('jobCostBuckets', () => {
  test('spreads the cost evenly over the buckets of the run, by time spent in each', () => {
    const r = jobCostBuckets([job()], opts)['demo-linux']!
    expect(Object.keys(r).sort()).toEqual([T0, T0 + B, T0 + 2 * B].map(String))
    for (const v of Object.values(r)) expect(v).toBeCloseTo(1)
    // starts halfway into a bucket: half a bucket, two whole ones, half a bucket
    const odd = jobCostBuckets([job({ startedAt: T0 + B / 2, endedAt: T0 + 2.5 * B, costUsd: 4 })], opts)['demo-linux']!
    expect(odd[String(T0)]).toBeCloseTo(1)
    expect(odd[String(T0 + B)]).toBeCloseTo(2)
    expect(odd[String(T0 + 2 * B)]).toBeCloseTo(1)
    expect(sum(odd)).toBeCloseTo(4)
  })

  test('buckets before the window are dropped, the rest keep their share', () => {
    const r = jobCostBuckets([job()], { computer: 'demo-host', from: T0 + B })['demo-linux']!
    expect(sum(r)).toBeCloseTo(2)
  })

  test('a clone is not counted again: it leaves a transcript; an instance job on a worker does not', () => {
    expect(jobCostBuckets([job({ clone: { id: 'i-3f9a' } })], opts)).toEqual({})
    expect(sum(jobCostBuckets([job({ instance: 'helperbot' })], opts)['demo-linux'])).toBeCloseTo(3)
  })

  test('API key billing, the Agent SDK and other harnesses are left out; unknown billing counts as the plan', () => {
    expect(jobCostBuckets([job({ billing: 'api-key' }), job({ runner: 'agent-sdk' }), job({ harness: 'grok' }), job({ harness: 'ollama' }), job({ harness: 'codex' })], opts)).toEqual({})
    expect(sum(jobCostBuckets([job({ billing: 'plan' }), job({ harness: 'claude' }), job({ billing: undefined })], opts)['demo-linux'])).toBeCloseTo(9)
  })

  test('the local worker is this computer; an enrolled worker keeps its own name', () => {
    const r = jobCostBuckets([job({ worker: LOCAL_WORKER }), job({ worker: 'demo-mac' })], opts)
    expect(Object.keys(r).sort()).toEqual(['demo-host', 'demo-mac'])
    expect(jobCostBuckets([job({ worker: '' })], opts)).toEqual({})
  })

  test('a running job, no cost, and bad times are left out', () => {
    expect(jobCostBuckets([
      job({ status: 'running', endedAt: undefined }), job({ status: 'queued' }), job({ costUsd: undefined }), job({ costUsd: 0 }), job({ costUsd: NaN }), job({ costUsd: -1 }),
      job({ startedAt: undefined }), job({ endedAt: undefined }), job({ endedAt: T0 - B }), job({ startedAt: NaN }), job({ endedAt: T0 + 20 * 86_400_000 }),
      job({ startedAt: T0 - 5 * 86_400_000, endedAt: T0 - 4 * 86_400_000 }),
    ], opts)).toEqual({})
  })

  test('a failed or cancelled job counts; an instant one lands in one bucket', () => {
    expect(sum(jobCostBuckets([job({ status: 'failed' }), job({ status: 'cancelled' })], opts)['demo-linux'])).toBeCloseTo(6)
    expect(jobCostBuckets([job({ endedAt: T0 })], opts)['demo-linux']).toEqual({ [String(T0)]: 3 })
  })
})

describe('mergeJobBuckets', () => {
  test('adds to a computer that has transcript buckets, and never gives one to a computer that has none', () => {
    const m = mergeJobBuckets({ 'demo-linux': { [String(T0)]: 1 } }, { 'demo-linux': { [String(T0)]: 2, [String(T0 + B)]: 1 }, 'demo-mac': { [String(T0)]: 5 } })
    expect(m).toEqual({ 'demo-linux': { [String(T0)]: 3, [String(T0 + B)]: 1 } })
  })
})

describe('gatherPlanMeter with jobs', () => {
  test('the hourly bars hold a worker\'s job cost, and a computer with no entry is still named missing', async () => {
    const home = mkdtempSync('planjobs-')
    const now = T0 + 6 * 3_600_000
    const reset = new Date(now + 86_400_000).toISOString()
    const at = (ms: number) => new Date(ms).toISOString()
    const sample = (computer: string, ms: number) => JSON.stringify({ at: at(ms), account: 'demo-account', computer, fiveHourPct: 1, sevenDayPct: 10, sevenDayResetsAt: reset })
    mkdirSync(join(home, 'usage'), { recursive: true })
    writeFileSync(join(home, 'usage', 'plan-meter.jsonl'), [sample('demo-linux', T0), sample('demo-mac', T0), sample('demo-host', T0)].join('\n') + '\n')
    const fresh = await gatherPlanMeter({ home, computer: 'demo-host', now, jobs: async () => [] })
    const withJobs = await gatherPlanMeter({ home, computer: 'demo-host', now, jobs: async () => [job({ worker: 'demo-linux' }), job({ worker: LOCAL_WORKER, costUsd: 6 }), job({ worker: 'demo-mac', billing: 'api-key' })] })
    const total = (r: typeof fresh) => (r.accounts[0]!.hourly?.costs ?? []).reduce((a, v) => a + v, 0)
    // The local computer's jobs are in; the workers have no transcript entry, so they stay named missing, and the api-key job is not there.
    expect(total(withJobs) - total(fresh)).toBeCloseTo(6, 1)
    expect(withJobs.accounts[0]!.hourlyMissing).toEqual(['demo-linux', 'demo-mac'])
  })
})
