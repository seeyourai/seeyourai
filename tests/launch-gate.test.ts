import { describe, expect, test } from 'bun:test'
import { mkdir, readFile, rmdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { awaitLaunchSlot, isStaleHolder, staggerDelay, MAX_HOLD_MS, STAGGER_MS } from '../src/lib/channels/launch-gate.ts'
import { mkdtemp } from './tmp'

const home = () => mkdtemp(join(tmpdir(), 'launch-gate-'))

describe('staggerDelay', () => {
  test('no previous launch — go immediately', () => {
    expect(staggerDelay(null, 1_000_000)).toBe(0)
  })

  test('waits out the remainder of the stagger window', () => {
    // last launch 1s ago, 5s window → 4s left
    expect(staggerDelay(1_000_000, 1_001_000, 5000)).toBe(4000)
  })

  test('window already elapsed — no wait', () => {
    expect(staggerDelay(1_000_000, 1_009_000, 5000)).toBe(0)
  })

  test('a stamp in the future cannot produce an unbounded sleep', () => {
    // clock skew / hand-edited stamp: clamp to one full window, never more
    expect(staggerDelay(2_000_000, 1_000_000, 5000)).toBe(5000)
  })

  test('defaults to the exported STAGGER_MS', () => {
    expect(staggerDelay(1_000_000, 1_000_000)).toBe(STAGGER_MS)
  })
})

describe('awaitLaunchSlot', () => {
  test('first launch is not delayed, and stamps the launch time', async () => {
    const dir = await home()
    const started = Date.now()
    await awaitLaunchSlot(dir, undefined, 5000)
    expect(Date.now() - started).toBeLessThan(1000)

    const stamp = Number.parseInt(await readFile(join(dir, '.launch-gate.stamp'), 'utf8'), 10)
    expect(stamp).toBeGreaterThanOrEqual(started)
  })

  test('a second launch is spaced behind the first', async () => {
    const dir = await home()
    await awaitLaunchSlot(dir, undefined, 300)
    const started = Date.now()
    await awaitLaunchSlot(dir, undefined, 300)
    // must have waited out most of the 300ms window (timer slop tolerated)
    expect(Date.now() - started).toBeGreaterThanOrEqual(250)
  })

  test('releases the lock so the next launch can acquire it', async () => {
    const dir = await home()
    await awaitLaunchSlot(dir, undefined, 0)
    expect(await Bun.file(join(dir, '.launch-gate.lock')).exists()).toBe(false)
    // proves it: acquiring by hand now succeeds
    await mkdir(join(dir, '.launch-gate.lock'))
    await rmdir(join(dir, '.launch-gate.lock'))
  })

  test('concurrent launches are serialized, not simultaneous', async () => {
    const dir = await home()
    const started = Date.now()
    await Promise.all([
      awaitLaunchSlot(dir, undefined, 200),
      awaitLaunchSlot(dir, undefined, 200),
      awaitLaunchSlot(dir, undefined, 200),
    ])
    // three bots launching at once: 1st free, 2nd +200, 3rd +200
    expect(Date.now() - started).toBeGreaterThanOrEqual(350)
  })

  test('a live holder past the fail-CLOSED ceiling is reclaimed, never launched unstaggered', async () => {
    const dir = await home()
    const lock = join(dir, '.launch-gate.lock')
    await mkdir(lock)
    // A holder that exists and is YOUNG (acquiredMs = now): the stale check will
    // not fire, so only the ceiling can end the wait. In prod that ceiling sits
    // above MAX_HOLD_MS; here it is shrunk so the suite stays fast.
    await writeFile(join(lock, 'holder'), `${process.pid}\n${Date.now()}\n`)

    const logged: string[] = []
    const started = Date.now()
    await awaitLaunchSlot(dir, async m => void logged.push(m), 0, 400)
    const waited = Date.now() - started
    expect(waited).toBeGreaterThanOrEqual(350) // it waited out the ceiling
    expect(waited).toBeLessThan(5_000) // then acted, rather than hanging forever
    // FAIL CLOSED: it reclaimed and took a serialized slot — it did NOT launch unstaggered.
    expect(logged.join('\n')).toContain('reclaiming and taking a serialized slot')
    expect(logged.join('\n')).not.toContain('launching anyway')
    // The gate was actually held and released (proves it took a real slot).
    expect(await Bun.file(lock).exists()).toBe(false)
  })

  test('a stale lock from a crashed process is reclaimed AND the launch stays staggered', async () => {
    // A crashed process left a lock behind.
    // The gate must reclaim it (not sit out a timeout, not launch unstaggered)
    // AND still enforce the stagger — the whole reason the gate exists.
    const dir = await home()
    const lock = join(dir, '.launch-gate.lock')
    await mkdir(lock)

    // A pid that is definitely gone: run something to completion, then reuse it.
    const corpse = Bun.spawn(['true'])
    await corpse.exited
    await writeFile(join(lock, 'holder'), `${corpse.pid}\n${Date.now()}\n`)

    // A recent prior launch, so a real stagger is owed once we get the slot.
    await writeFile(join(dir, '.launch-gate.stamp'), `${Date.now()}\n`)

    const logged: string[] = []
    const started = Date.now()
    await awaitLaunchSlot(dir, async m => void logged.push(m), 300, 10_000)
    const waited = Date.now() - started

    // Reclaimed the corpse's lock immediately — NOT sat out the 10s ceiling.
    expect(logged.join('\n')).toContain('reclaiming a stale lock')
    expect(logged.join('\n')).not.toContain('launching anyway')
    // ...and STILL staggered behind the recent stamp (took a proper slot, did
    // not race ahead unstaggered). Comfortably under the ceiling.
    expect(waited).toBeGreaterThanOrEqual(250)
    expect(waited).toBeLessThan(3_000)
    // Left nothing behind.
    expect(await Bun.file(lock).exists()).toBe(false)
  })

  test('records a holder while held, and leaves nothing behind on release', async () => {
    const dir = await home()
    const lock = join(dir, '.launch-gate.lock')
    let holderDuringHold: string | null = null
    // The stagger sleep is the only window in which the lock is held, so read
    // the holder from inside it via the logger the gate calls first.
    await awaitLaunchSlot(dir, undefined, 0)
    await awaitLaunchSlot(
      dir,
      async () => {
        holderDuringHold = await readFile(join(lock, 'holder'), 'utf8').catch(() => null)
      },
      300,
    )
    expect(holderDuringHold).not.toBeNull()
    expect(Number.parseInt(holderDuringHold!.split('\n')[0]!, 10)).toBe(process.pid)
    expect(await Bun.file(lock).exists()).toBe(false)
  })
})

describe('isStaleHolder', () => {
  const alive = () => true
  const dead = () => false

  test('a holder whose process is gone is stale, however recently it started', () => {
    expect(isStaleHolder({ pid: 1234, acquiredMs: 1_000_000 }, 0, 1_000_000, dead)).toBe(true)
  })

  test('a live holder inside the hold window is NOT stale', () => {
    expect(isStaleHolder({ pid: 1234, acquiredMs: 1_000_000 }, 0, 1_000_500, alive)).toBe(false)
  })

  test('a live holder past the ceiling is stale — covers pid reuse', () => {
    expect(isStaleHolder({ pid: 1234, acquiredMs: 1_000_000 }, 0, 1_000_000 + MAX_HOLD_MS + 1, alive)).toBe(true)
  })

  test('no holder file: judged on lock age, never broken young', () => {
    expect(isStaleHolder(null, 5_000, 1_000_000, dead)).toBe(false)
    expect(isStaleHolder(null, MAX_HOLD_MS + 1, 1_000_000, dead)).toBe(true)
  })
})
