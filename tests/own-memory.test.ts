// The dashboard service's look at its own memory (lib/system/own-memory.ts) and the line doctor and "This computer" show.
import { expect, test } from 'bun:test'
import { createMemoryWatch, MEMORY_BUDGET, OVER_FOR_MS, ownMemory, parseOwnPages } from '../src/lib/system/own-memory.ts'

const MB = 1024 ** 2

test('it says so only when no reading in ten minutes was under the budget, and logs it once', () => {
  let now = 1_000_000
  let bytes: number | null = 600 * MB
  const lines: string[] = []
  const w = createMemoryWatch({ read: () => bytes, now: () => now, log: l => lines.push(l) })
  w.look()
  now += OVER_FOR_MS - 1
  w.look()
  expect(w.over()).toBeNull()
  bytes = MEMORY_BUDGET // a moment under it: the ten minutes start again
  w.look()
  bytes = 700 * MB
  w.look()
  const since = now
  now += OVER_FOR_MS
  w.look()
  w.look()
  expect(w.over()).toEqual({ bytes: 700 * MB, since })
  expect(lines).toEqual(['this service has held more than 512 MB of memory for 10 minutes (now 700 MB)'])
  bytes = null // cannot be read: nothing is said
  w.look()
  expect(w.over()).toBeNull()
})

test("the number is the program's own pages, swapped out ones too", () => {
  expect(parseOwnPages('Name:\tdemo\nVmRSS:\t  900 kB\nRssAnon:\t  300 kB\nVmSwap:\t  20 kB\n')).toBe(320 * 1024)
  expect(parseOwnPages('Name:\tdemo\n')).toBeNull()
  expect(ownMemory()).toBeGreaterThan(10 * MB)
})
