// The worker's room check: may it ask the primary for another job now? Pure, with injected disk, machine and clock.
import type { JobLink } from '../src/workers/worker-types.ts'
import { trackAsking } from '../src/workers/worker-run-job.ts'
import { describe, expect, test } from 'bun:test'
import { roomForAnotherJob } from '../src/workers/worker-agent.ts'
import type { ToolResult } from '../src/workers/job-tools.ts'
import type { WorkerCapacity } from '../src/workers/worker-tokens.ts'

const GB = 1024 ** 3
const auto: WorkerCapacity = { auto: true, cap: 10, memoryPct: 70, cpuPct: 80, minFreeDiskGb: 10, inUseCap: 3 }
const roomy = { totalMemBytes: 32 * GB, availableMemBytes: 28 * GB, cores: 8, load1: 0.5 }
const full = { totalMemBytes: 32 * GB, availableMemBytes: 2 * GB, cores: 8, load1: 0.5 }
const cpuFull = { totalMemBytes: 32 * GB, availableMemBytes: 28 * GB, cores: 8, load1: 2, cpuBusy: 0.9 }
const highLoadIdleCpu = { totalMemBytes: 32 * GB, availableMemBytes: 28 * GB, cores: 8, load1: 15, cpuBusy: 0.3 }

function check(o: { running?: number; blocked?: number; reviewed?: number; slots?: number; inUseMost?: number | null; capacity?: WorkerCapacity | null; starts?: number[]; now?: number; disk?: number | null; machine?: (typeof roomy & { cpuBusy?: number }) | null }) {
  const lines: string[] = []
  const starts = o.starts ?? []
  const state = { diskSaid: false }
  const go = () => roomForAnotherJob({
    running: o.running ?? 0, blocked: o.blocked, reviewed: o.reviewed, slots: o.slots ?? 10, inUseMost: o.inUseMost, capacity: o.capacity === undefined ? auto : o.capacity, starts, now: () => o.now ?? 1_000_000,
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

  test('someone is using it: a job that waits for its reviewer holds no place against that reviewer', async () => {
    for (const capacity of [auto, null]) {
      const at = (running: number, reviewed: number, inUseMost: number | null = 3) => check({ running, reviewed, blocked: reviewed, inUseMost, capacity }).go()
      expect([await at(2, 0), await at(3, 0), await at(3, 3), await at(3, 1)]).toEqual([true, false, 'reviewer', 'reviewer'])
      // Three wait and their three reviewers run: that is three at work, so no more.
      expect([await at(5, 3), await at(6, 3), await at(5, 0, null)]).toEqual(['reviewer', false, true])
    }
    // The other limits still hold: the normal number, memory and disk.
    expect(await check({ running: 10, reviewed: 9, inUseMost: 3 }).go()).toBe(false)
    expect(await check({ running: 4, reviewed: 3, blocked: 3, inUseMost: 3, machine: full }).go()).toBe(false)
    expect(await check({ running: 3, reviewed: 3, blocked: 3, inUseMost: 3, disk: 5 * GB }).go()).toBe(false)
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

  test('disk: a job that just started is counted at what it will still take, for ten minutes', async () => {
    // 30 GB free, 10 kept: 20 to give, so the seventh is the last one, not the tenth.
    const taken = async (free: number) => {
      const starts: number[] = []
      while (starts.length < 10 && await check({ running: starts.length, disk: free * GB, starts, machine: { ...roomy, totalMemBytes: 256 * GB, availableMemBytes: 250 * GB, cores: 64 } }).go()) starts.push(1_000_000)
      return starts.length
    }
    expect([await taken(30), await taken(12), await taken(500)]).toEqual([7, 1, 10])
    const young = check({ running: 2, disk: 15 * GB, starts: [900_000, 950_000] })
    expect(await young.go()).toBe(false)
    expect(young.lines[0]).toContain('15.0 GB of disk is free, and the jobs that just started may still take 6 GB: that is under the 10 GB')
    // Ten minutes on they have taken what they need, and one that has ended needs nothing.
    expect(await check({ running: 2, disk: 15 * GB, starts: [300_000, 350_000] }).go()).toBe(true)
    expect(await check({ running: 1, disk: 15 * GB, starts: [900_000, 950_000] }).go()).toBe(true)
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
    expect(old.starts).toEqual([]) // forgotten once they are ten minutes old
  }, 10_000)
})

describe('the CPU decision', () => {
  test('measured CPU decides, not a high load average', async () => {
    expect(await check({ running: 3, machine: highLoadIdleCpu }).go()).toBe(true)
    expect(await check({ running: 3, machine: cpuFull }).go()).toBe(false)
  }, 10_000)

  test('jobs blocked on a question are idle: left out of the CPU decision, never out of the slots', async () => {
    // Every running job waits on a question: the next is taken as on an idle worker, however busy the machine reads.
    expect(await check({ running: 3, blocked: 3, machine: cpuFull }).go()).toBe(true)
    // One of three is working: the numbers decide again.
    expect(await check({ running: 3, blocked: 2, machine: cpuFull }).go()).toBe(false)
    // The slot cap still counts them.
    expect(await check({ running: 2, blocked: 2, slots: 2, machine: roomy }).go()).toBe(false)
  }, 10_000)

  test('only the CPU share says no: the reviewer of a job that waits here may start, never past the count, the memory or the disk', async () => {
    const waits = { running: 3, blocked: 1, reviewed: 1 }
    expect(await check({ ...waits, machine: cpuFull }).go()).toBe('reviewer')
    expect(await check({ running: 3, blocked: 1, machine: cpuFull }).go()).toBe(false) // it waits on a question
    expect(await check({ ...waits, machine: roomy }).go()).toBe(true)
    expect(await check({ ...waits, machine: { ...cpuFull, availableMemBytes: 2 * GB } }).go()).toBe(false)
    expect(await check({ ...waits, slots: 3, machine: cpuFull }).go()).toBe(false)
    expect(await check({ ...waits, disk: 3 * GB, machine: cpuFull }).go()).toBe(false)
    expect(await check({ ...waits, machine: null }).go()).toBe(false)
  }, 10_000)

  test('trackAsking: a job that waits for its reviewer is told apart from one that waits for anything else', async () => {
    const seen: unknown[] = []
    const answers: ToolResult[] = [{ ok: true, job: 'j-0123456789' }, { ok: true, ended: false }, { ok: true, ended: true }, { ok: true }]
    const link = trackAsking({ tool: async () => answers.shift()! } as unknown as JobLink, (a, review) => seen.push([a, !!review]))
    for (const tool of ['helper', 'helper_wait', 'helper_wait', 'land']) await link.tool!({ tool })
    expect(seen).toEqual([[true, true], [true, true], [false, false], [true, false]])
  })

  test('trackAsking: a job that writes a note while its reviewer waits, then waits again, is waiting for its reviewer again', async () => {
    const seen: [boolean, boolean][] = []
    const answers = [{ ok: true, job: 'j-1' }, { ok: true, ended: false }, { ok: true }, { ok: true, ended: false }, { ok: true, ended: true }]
    const link = trackAsking({ tool: async () => answers.shift()! } as unknown as JobLink, (a, review) => seen.push([a, !!review]))
    for (const tool of ['helper', 'helper_wait', 'note', 'helper_wait']) await link.tool!({ tool })
    expect(seen.at(-1)).toEqual([true, true])
    await link.tool!({ tool: 'helper_wait' })
    expect(seen.at(-1)).toEqual([false, false])
  })
  test('trackAsking: an ask the primary took marks the job asking until its answer comes back or it works again', async () => {
    const seen: boolean[] = []
    const answers: ToolResult[] = [
      { ok: true, question: 'q1' }, { ok: true, answered: false }, { ok: true, answered: true, answer: 'blue' },
      { ok: true, question: 'q2' }, { ok: true },
      { ok: false, error: 'this job has used its 5 ask calls', status: 429 },
    ]
    const link = trackAsking({ tool: async () => answers.shift()! } as unknown as JobLink, a => seen.push(a))
    await link.tool!({ tool: 'ask', question: 'blue or green?' })
    expect(seen.at(-1)).toBe(true)
    await link.tool!({ tool: 'wait', question: 'q1' })
    expect(seen.at(-1)).toBe(true) // still waiting
    await link.tool!({ tool: 'wait', question: 'q1' })
    expect(seen.at(-1)).toBe(false) // answered
    await link.tool!({ tool: 'ask', question: 'which branch?' })
    expect(seen.at(-1)).toBe(true)
    await link.tool!({ tool: 'note', text: 'working on it' })
    expect(seen.at(-1)).toBe(false) // it went on working
    const before = seen.length
    await link.tool!({ tool: 'ask', question: 'again?' })
    expect(seen.length).toBe(before) // a refused ask asks nothing
  })
})
