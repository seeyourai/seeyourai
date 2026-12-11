// The page's read deadline (src/ui/fetch-deadline.ts) and Home's can't-reach state (src/ui/home-load.ts).
// A fake clock: timers are collected and fired by hand, nothing sleeps.
import { describe, expect, test } from 'bun:test'
import { DeadlineError, deadlineFor, fetchWithin, READ_DEADLINE_MS, type DeadlineTimers } from '../src/ui/fetch-deadline.ts'
import { computerLabel, homeLoad } from '../src/ui/home-load.ts'

function fakeClock() {
  const pending = new Map<number, { fn: () => void; ms: number }>()
  let n = 0
  const timers: DeadlineTimers = {
    setTimeout: (fn, ms) => { pending.set(++n, { fn, ms }); return n },
    clearTimeout: h => { pending.delete(h as number) },
  }
  return { timers, pending, fire: () => [...pending.values()].forEach(t => t.fn()) }
}

/** A fetch that never answers, and rejects when its signal aborts. */
const hung = (seen: { signal?: AbortSignal | null }[]) => (_u: string, init: RequestInit) => new Promise<Response>((_res, rej) => {
  seen.push({ signal: init.signal })
  init.signal?.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError')))
})

describe('deadlineFor', () => {
  test('plain reads get the deadline', () => {
    expect(deadlineFor('/api/bots')).toBe(READ_DEADLINE_MS)
    expect(deadlineFor('/healthz', 'HEAD')).toBe(READ_DEADLINE_MS)
  })
  test('long-polls, streams, writes and caller-managed signals are exempt', () => {
    expect(deadlineFor('/api/workers/w/commands/c?wait=25')).toBeNull()
    expect(deadlineFor('/api/chat/thread?since=3&wait=30')).toBeNull()
    expect(deadlineFor('/api/chat/x/ws')).toBeNull()
    expect(deadlineFor('/api/events')).toBeNull()
    expect(deadlineFor('/api/bots', 'POST')).toBeNull()
    expect(deadlineFor('/api/bots', 'GET', true)).toBeNull()
  })
})

describe('fetchWithin', () => {
  test('aborts a read nobody answers, with a DeadlineError', async () => {
    const clock = fakeClock()
    const seen: { signal?: AbortSignal | null }[] = []
    const p = fetchWithin(hung(seen), '/api/bots', {}, 10_000, clock.timers)
    expect([...clock.pending.values()].map(t => t.ms)).toEqual([10_000])
    clock.fire()
    await expect(p).rejects.toBeInstanceOf(DeadlineError)
    expect(seen[0]!.signal?.aborted).toBe(true)
  })
  test('an answer in time clears the timer and passes through', async () => {
    const clock = fakeClock()
    const res = await fetchWithin(async () => new Response('ok'), '/api/bots', {}, 10_000, clock.timers)
    expect(await res.text()).toBe('ok')
    expect(clock.pending.size).toBe(0)
  })
  test('a failure that is not the deadline is not renamed', async () => {
    const clock = fakeClock()
    await expect(fetchWithin(async () => { throw new TypeError('network') }, '/x', {}, 10_000, clock.timers)).rejects.toBeInstanceOf(TypeError)
  })
})

describe('homeLoad', () => {
  test('loading -> cant-reach -> retry -> loaded', () => {
    expect(homeLoad({ data: null, error: null }).kind).toBe('loading')
    // the read gave up (read number 1)
    const failed = { data: null, error: "The computer didn't answer in time.", seq: 1 }
    expect(homeLoad(failed).kind).toBe('cant-reach')
    // Retry tapped: loading until the next read comes back
    expect(homeLoad(failed, 1).kind).toBe('loading')
    // that read failed too (read number 2): can't reach again
    expect(homeLoad({ ...failed, seq: 2 }, 1).kind).toBe('cant-reach')
    // or it worked
    expect(homeLoad({ data: { bots: [] }, error: null, seq: 2 }, 1).kind).toBe('loaded')
  })
  test('computerLabel drops the port and falls back for loopback', () => {
    expect(computerLabel('demo-host.example.net:4300')).toBe('demo-host.example.net')
    expect(computerLabel('127.0.0.1:4300')).toBe('this computer')
    expect(computerLabel(undefined)).toBe('this computer')
  })
})

test('slow reports (insights, usage) keep no deadline', () => {
  expect(deadlineFor('/api/computer/insights')).toBeNull()
  expect(deadlineFor('/api/computer/insights?computer=demo-host')).toBeNull()
  expect(deadlineFor('/api/usage')).toBeNull()
  expect(deadlineFor('/api/bots')).toBe(READ_DEADLINE_MS)
})
