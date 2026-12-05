// How a channel server keeps watch on its folder (channels/follow.ts), on a fake clock and a
// fake fs.watch: the order of things, the debounce and the sweep, without waiting on either.
import { describe, expect, test } from 'bun:test'
import { DEBOUNCE_MS, followDir } from '../channels/follow.ts'
import { fakeClock } from './talk-sdk-fakes.ts'

function setup(o: { watchThrows?: boolean } = {}) {
  const clock = fakeClock()
  const log: string[] = []
  let changed: (() => void) | null = null
  const said: string[] = []
  followDir('/inbox', () => log.push(`drain @${clock.now() - 1_000_000}`), s => said.push(s), {
    watch: (dir, onChange) => {
      if (o.watchThrows) throw new Error('EMFILE')
      log.push(`watch ${dir}`)
      changed = onChange
    },
    setTimeout: clock.setTimeout,
    setInterval: clock.setInterval,
    sweepMs: 1000,
  })
  return { clock, log, said, change: () => changed!() }
}

describe('following a folder', () => {
  test('the watch is in place when it returns, before the caller drains, and nothing is drained yet', () => {
    const { log } = setup()
    expect(log).toEqual(['watch /inbox'])
  })

  test('events that come together make one drain, after the debounce', () => {
    const { clock, log, change } = setup()
    change()
    change()
    clock.advance(DEBOUNCE_MS - 1)
    expect(log).toEqual(['watch /inbox'])
    change()
    clock.advance(1)
    expect(log).toEqual(['watch /inbox', `drain @${DEBOUNCE_MS}`])
    change() // a later one: another drain
    clock.advance(DEBOUNCE_MS)
    expect(log.slice(2)).toEqual([`drain @${2 * DEBOUNCE_MS}`])
  })

  test('with no events at all, the sweep drains every so often', () => {
    const { clock, log } = setup()
    clock.advance(3000)
    expect(log.slice(1)).toEqual(['drain @1000', 'drain @2000', 'drain @3000'])
  })

  test('a watch that cannot be started: it says so, and the sweep still delivers', () => {
    const { clock, log, said } = setup({ watchThrows: true })
    expect(said).toEqual(['fs.watch failed (Error: EMFILE); relying on the fallback sweep'])
    clock.advance(1000)
    expect(log).toEqual(['drain @1000'])
  })
})
