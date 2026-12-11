import { expect, test } from 'bun:test'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checkLowDisk } from '../src/commands/low-disk-notice.ts'
import { createInsightsCache, type UsageResult } from '../src/lib/insights/computer-insights.ts'
import type { DiskInfo } from '../src/lib/insights/types.ts'
import { mkdtemp } from './tmp.ts'

const GB = 1024 ** 3
const disk = (free: number, total = 200): DiskInfo => ({ path: '/', freeBytes: free * GB, totalBytes: total * GB })
const emptyUsage: UsageResult = { totalBytes: 0, sharedBytes: 0, partial: false, agents: [] }

async function fixture(measure: () => Promise<UsageResult> = async () => emptyUsage) {
  const home = await mkdtemp(join(tmpdir(), 'low-disk-'))
  const sent: string[] = []
  let day = 10
  let reading: DiskInfo | null = disk(8.2)
  const now = () => new Date(2026, 11, day, 12).getTime()
  const cache = createInsightsCache({
    name: 'demo-host', now, measure,
    disk: async () => reading,
    specs: async () => ({ model: null, chip: 'demo', cores: 1, memoryBytes: GB, os: 'demo', osVersion: '1', arch: 'demo', uptimeSec: 1 }),
  })
  const tick = (send = async (message: string) => { sent.push(message); return true }) => checkLowDisk({ home, insights: cache, now, send })
  return {
    sent, tick, cache,
    setDisk: (next: DiskInfo | null) => { reading = next },
    nextDay: () => { day++ },
    state: async () => JSON.parse(await readFile(join(home, '.watchdog', 'low-disk-notice.json'), 'utf8')),
  }
}

test('sends at most once per local day even if space recovers and falls again', async () => {
  const f = await fixture()
  await f.tick()
  await f.tick()
  f.setDisk(disk(50))
  await f.tick()
  f.setDisk(disk(8.2))
  await f.tick()
  expect(f.sent).toHaveLength(1)
  expect(await f.state()).toEqual({ lastNoticeDate: '2026-12-10', notifiedWhileLow: false })
  f.nextDay()
  await f.tick()
  expect(f.sent).toHaveLength(2)
})

test.each([
  ['at both limits', disk(10, 100), 0],
  ['below 10 GB only', disk(9, 50), 1],
  ['below 10% only', disk(15, 200), 1],
  ['above both limits', disk(21, 200), 0],
] as const)('checks the threshold %s', async (_label, reading, count) => {
  const f = await fixture()
  f.setDisk(reading)
  await f.tick()
  expect(f.sent).toHaveLength(count)
})

test('stays quiet across days until a healthy reading and a new drop', async () => {
  const f = await fixture()
  await f.tick()
  f.nextDay()
  await f.tick()
  f.setDisk(null)
  await f.tick()
  f.setDisk(disk(11)) // Still below 10%.
  await f.tick()
  expect(f.sent).toHaveLength(1)
  f.setDisk(disk(20))
  await f.tick()
  expect(f.sent).toHaveLength(1)
  f.setDisk(disk(8.2))
  await f.tick()
  expect(f.sent).toHaveLength(2)
  expect(await f.state()).toEqual({ lastNoticeDate: '2026-12-11', notifiedWhileLow: true })
})

test('uses the cached total and biggest agent category in the notice', async () => {
  const cat = (bytes: number) => ({ bytes, files: bytes ? 1 : 0, newestMs: 0, partial: false })
  let measures = 0
  const f = await fixture(async () => {
    measures++
    return {
      ...emptyUsage, totalBytes: 3.1 * GB, sharedBytes: 1.1 * GB,
      agents: [{ name: 'helperbot', bytes: 2 * GB, newestMs: 0, partial: false,
        categories: { messages: cat(2 * GB), media: cat(0), logs: cat(0), transcripts: cat(0), brain: cat(0) } }],
    }
  })
  expect((await f.cache.get()).usage.measuredAt).toBeGreaterThan(0)
  await f.tick()
  expect(measures).toBe(1)
  expect(f.sent).toEqual(['Low disk on demo-host: 8.2 GB free (4%). See Your AI uses 3.1 GB; biggest: helperbot messages.'])
})

test('omits the biggest agent when the cache has no agent usage', async () => {
  const f = await fixture(async () => ({ ...emptyUsage, totalBytes: GB, sharedBytes: GB }))
  await f.tick()
  expect(f.sent).toEqual(['Low disk on demo-host: 8.2 GB free (4%). See Your AI uses 1.0 GB.'])
})

test('sends the disk reading while the first usage measurement is pending', async () => {
  const measurement = Promise.withResolvers<UsageResult>()
  const f = await fixture(() => measurement.promise)
  await f.tick()
  measurement.resolve(emptyUsage)
  expect(f.sent).toEqual(['Low disk on demo-host: 8.2 GB free (4%).'])
})

test('retries after a failed handoff and excludes overlapping checks', async () => {
  const f = await fixture()
  const reachedSend = Promise.withResolvers<void>()
  const delivery = Promise.withResolvers<boolean>()
  const pending = f.tick(() => { reachedSend.resolve(); return delivery.promise })
  await reachedSend.promise
  await f.tick()
  expect(f.sent).toHaveLength(0)
  delivery.resolve(false)
  await pending
  await f.tick()
  expect(f.sent).toHaveLength(1)
})
