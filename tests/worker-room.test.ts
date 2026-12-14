// The worker's room check: may it ask the primary for another job now? Pure, with injected disk, machine and clock.
import { describe, expect, test } from 'bun:test'
import { roomForAnotherJob } from '../src/commands/worker-agent.ts'
import type { WorkerCapacity } from '../src/lib/jobs/worker-tokens.ts'

const GB = 1024 ** 3
const auto: WorkerCapacity = { auto: true, cap: 10, memoryPct: 70, cpuPct: 80, minFreeDiskGb: 10 }
const roomy = { totalMemBytes: 32 * GB, availableMemBytes: 28 * GB, cores: 8, load1: 0.5 }
const full = { totalMemBytes: 32 * GB, availableMemBytes: 2 * GB, cores: 8, load1: 0.5 }

function check(o: { running?: number; slots?: number; capacity?: WorkerCapacity | null; starts?: number[]; now?: number; disk?: number | null; machine?: typeof roomy | null }) {
  const lines: string[] = []
  const starts = o.starts ?? []
  const state = { diskSaid: false }
  const go = () => roomForAnotherJob({
    running: o.running ?? 0, slots: o.slots ?? 10, capacity: o.capacity === undefined ? auto : o.capacity, starts, now: () => o.now ?? 1_000_000,
    log: l => lines.push(l), state,
    freeDiskBytes: async () => o.disk === undefined ? 500 * GB : o.disk,
    machine: async () => o.machine === undefined ? roomy : o.machine,
  })
  return { go, lines, starts }
}

describe('roomForAnotherJob', () => {
  test('fixed: only while fewer than the slots run', async () => {
    expect(await check({ capacity: null, slots: 2, running: 1 }).go()).toBe(true)
    expect(await check({ capacity: null, slots: 2, running: 2 }).go()).toBe(false)
  }, 10_000)

  test('auto: room while memory is under the share; none when it is not, once one job runs', async () => {
    expect(await check({ running: 2 }).go()).toBe(true)
    expect(await check({ running: 2, machine: full }).go()).toBe(false)
  }, 10_000)

  test('auto: with nothing running, one job is always allowed, even with memory over the share', async () => {
    expect(await check({ running: 0, machine: full }).go()).toBe(true)
  }, 10_000)

  test('auto: an idle worker takes its next job at once, even with a job just started and a busy machine', async () => {
    expect(await check({ running: 0, machine: full, starts: [999_900], now: 1_000_000 }).go()).toBe(true)
  }, 10_000)

  test('disk floor: with nothing running it never blocks the first job; with a job running it blocks more', async () => {
    const low = 3 * GB
    const idle = check({ running: 0, disk: low })
    expect(await idle.go()).toBe(true)
    expect(idle.lines).toEqual([])
    const busy = check({ running: 1, disk: low })
    expect(await busy.go()).toBe(false)
    expect(await busy.go()).toBe(false)
    expect(busy.lines.length).toBe(1) // said once
    expect(busy.lines[0]).toContain('3.0 GB')
    expect(await check({ running: 1, disk: 50 * GB }).go()).toBe(true)
  }, 10_000)

  test('memory unreadable: one job at a time', async () => {
    expect(await check({ running: 0, machine: null }).go()).toBe(true)
    expect(await check({ running: 1, machine: null }).go()).toBe(false)
  }, 10_000)

  test('jobs started in the last 60 s count at their estimated cost; older ones are dropped', async () => {
    // 8 GB free of 32 at 70%: used 24 GB would leave 22.4 - 24 < 0 for a third; a 2 GB start each is counted.
    const tight = { totalMemBytes: 32 * GB, availableMemBytes: 14 * GB, cores: 16, load1: 0 } // used 18 GB, limit 22.4 GB: room for 2
    expect(await check({ running: 1, machine: tight }).go()).toBe(true)
    const fresh = check({ running: 1, machine: tight, starts: [999_000, 999_500, 999_900], now: 1_000_000 })
    expect(await fresh.go()).toBe(false)
    expect(fresh.starts.length).toBe(3)
    const old = check({ running: 1, machine: tight, starts: [100_000, 200_000, 300_000], now: 1_000_000 })
    expect(await old.go()).toBe(true)
    expect(old.starts).toEqual([]) // forgotten after 60 s
  }, 10_000)
})
