import { describe, expect, test } from 'bun:test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { nextToRestart, RestartQueue, SETTLE_MS } from '../src/commands/restart-queue.ts'
import { staleBots } from '../src/commands/stale-bots.ts'
import { markCodeUpdated, readCodeUpdatedMs, runsOldCode } from '../src/commands/update-state.ts'
import { paneFree } from '../src/commands/idle-clear.ts'
import { mkdtempSync } from './tmp'
import { CLAUDE_CODE_SCREENS } from './fixtures/claude-code-screens.ts'

// Recorded screens, captured with escapes as the dashboard captures them: only the empty input box is idle.
const IDLE = CLAUDE_CODE_SCREENS.idle
const BUSY = CLAUDE_CODE_SCREENS.busyFooter
const PROMPT = CLAUDE_CODE_SCREENS.toolPermission

describe('stale detection', () => {
  test('a session older than the last update runs old code', () => {
    expect(runsOldCode({ startedMs: 1000, updatedMs: 2000 })).toBe(true)
    expect(runsOldCode({ startedMs: 3000, updatedMs: 2000 })).toBe(false)
  })
  test('no update recorded, or an unreadable start, is never stale', () => {
    expect(runsOldCode({ startedMs: 1000, updatedMs: null })).toBe(false)
    expect(runsOldCode({ startedMs: null, updatedMs: 2000 })).toBe(false)
  })

  test('only running bots that started before the update are listed', async () => {
    const home = mkdtempSync(join(tmpdir(), 'stale-'))
    mkdirSync(join(home, 'bots'), { recursive: true })
    for (const n of ['helperbot', 'newbot', 'stoppedbot']) writeFileSync(join(home, 'bots', `${n}.env`), `BOT_CMD=claude\n`)
    expect(readCodeUpdatedMs(home)).toBeNull()
    expect(await staleBots(home, async () => true, async () => new Date(1000).toISOString())).toEqual([])
    await markCodeUpdated(home, 5_000)
    expect(readCodeUpdatedMs(home)).toBe(5_000)
    const started: Record<string, string | null> = {
      helperbot: new Date(1_000).toISOString(),
      newbot: new Date(9_000).toISOString(),
      stoppedbot: null,
    }
    const running = async (s: string) => s !== 'stoppedbot'
    expect(await staleBots(home, running, async s => started[s] ?? null)).toEqual(['helperbot'])
  })
})

describe('idle guard', () => {
  test('busy, blocked on a prompt, unreadable, idle', () => {
    expect(paneFree(BUSY)).toBe('busy')
    expect(paneFree(PROMPT)).toBe('blocked')
    expect(paneFree(null)).toBe('busy')
    expect(paneFree(IDLE)).toBe('free')
  })

  test('nextToRestart skips busy and prompting bots, takes the first idle one', () => {
    const panes: Record<string, string> = { a: BUSY, b: PROMPT, c: IDLE, d: IDLE }
    const base = { queue: ['a', 'b', 'c', 'd'], restarting: false, now: 10, notBefore: 0, paneOf: (b: string) => panes[b]! }
    expect(nextToRestart(base)).toBe('c')
    expect(nextToRestart({ ...base, queue: ['a', 'b'] })).toBeNull()
  })

  test('nothing goes while one restarts or inside the settle gap', () => {
    const base = { queue: ['c'], restarting: false, now: 10, notBefore: 0, paneOf: () => IDLE }
    expect(nextToRestart({ ...base, restarting: true })).toBeNull()
    expect(nextToRestart({ ...base, notBefore: 11 })).toBeNull()
    expect(nextToRestart({ ...base, notBefore: 10 })).toBe('c')
  })
})

describe('RestartQueue (injected clock)', () => {
  const make = (panes: Record<string, string | null>) => {
    let t = 1_000
    const restarted: string[] = []
    const q = new RestartQueue({
      now: () => t,
      paneOf: async b => panes[b] ?? null,
      restart: async b => { restarted.push(b) },
    })
    return { q, restarted, advance: (ms: number) => { t += ms }, panes }
  }

  test('waits while busy, restarts once idle', async () => {
    const { q, restarted, panes } = make({ helperbot: BUSY })
    q.add('helperbot')
    expect(q.stateOf('helperbot')).toBe('waiting')
    expect(await q.tick()).toBeNull()
    expect(restarted).toEqual([])
    panes.helperbot = IDLE
    expect(await q.tick()).toBe('helperbot')
    expect(restarted).toEqual(['helperbot'])
    expect(q.stateOf('helperbot')).toBeNull()
    expect(q.pending).toBe(false)
  })

  test('several bots restart one at a time with a settle gap', async () => {
    const { q, restarted, advance } = make({ a: IDLE, b: IDLE, c: IDLE })
    for (const b of ['a', 'b', 'c']) q.add(b)
    expect(await q.tick()).toBe('a')
    expect(await q.tick()).toBeNull() // b and c are idle but a's gap has not passed
    advance(SETTLE_MS - 1)
    expect(await q.tick()).toBeNull()
    advance(1)
    expect(await q.tick()).toBe('b')
    expect(await q.tick()).toBeNull()
    advance(SETTLE_MS)
    expect(await q.tick()).toBe('c')
    expect(restarted).toEqual(['a', 'b', 'c'])
  })

  test('a busy bot at the front does not hold up an idle one behind it', async () => {
    const { q, restarted } = make({ a: BUSY, b: IDLE })
    q.add('a'); q.add('b')
    expect(await q.tick()).toBe('b')
    expect(q.stateOf('a')).toBe('waiting')
    expect(restarted).toEqual(['b'])
  })

  test('a failed restart still holds the gap, and cancel takes a bot out', async () => {
    let t = 0
    const q = new RestartQueue({ now: () => t, paneOf: async () => IDLE, restart: async () => { throw new Error('boom') } })
    q.add('a'); q.add('b')
    expect(await q.tick()).toBe('a')
    expect(await q.tick()).toBeNull()
    q.cancel('b')
    expect(q.pending).toBe(false)
    t = SETTLE_MS
  })

  test('adding twice queues once', async () => {
    const { q, restarted } = make({ a: IDLE })
    q.add('a'); q.add('a')
    await q.tick()
    expect(restarted).toEqual(['a'])
  })
})
