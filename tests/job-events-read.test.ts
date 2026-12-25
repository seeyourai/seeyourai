// "events after N" reads from a remembered byte offset, not the whole events file.

import { describe, expect, test } from 'bun:test'
import { JobEventReader } from '../src/workers/job-events-read.ts'
import type { TranscriptFs } from '../src/lib/claude/transcript-cache.ts'

function memFs() {
  let buf = Buffer.alloc(0)
  let ino = 1
  const stats = { bytes: 0 }
  const fs: TranscriptFs = {
    stat: async () => ({ size: buf.length, mtimeMs: 0, ino }),
    open: async () => ({
      read: async (b, at) => { const n = Math.max(0, Math.min(b.length, buf.length - at)); b.set(buf.subarray(at, at + n)); stats.bytes += n; return n },
      close: async () => {},
    }),
  }
  return { fs, stats, append: (t: string) => { buf = Buffer.concat([buf, Buffer.from(t)]) }, set: (t: string) => { buf = Buffer.from(t); ino++ } }
}
const ev = (i: number) => JSON.stringify({ at: i, kind: 'log', text: `event ${i} ${'x'.repeat(300)}` }) + '\n'
const ids = (l: unknown[]) => (l as { at: number }[]).map(e => e.at)

describe('JobEventReader', () => {
  test('a poll with a cursor reads only the bytes after it', async () => {
    const m = memFs()
    m.append(Array.from({ length: 5000 }, (_, i) => ev(i)).join(''))
    const r = new JobEventReader(m.fs)
    expect(ids(await r.from('f', 0, 0)).length).toBe(5000)
    const whole = m.stats.bytes
    m.stats.bytes = 0
    m.append(ev(5000) + ev(5001))
    expect(ids(await r.from('f', 0, 5000))).toEqual([5000, 5001])
    expect(m.stats.bytes).toBeLessThan(1500)
    expect(whole).toBeGreaterThan(1_000_000)
    // a cursor behind the remembered spot still gets the right answer
    expect(ids(await r.from('f', 0, 4999)).slice(0, 2)).toEqual([4999, 5000])
  })

  test("remember 'from': the same events can be asked for again and again, and only they are read", async () => {
    const m = memFs()
    m.append(Array.from({ length: 5000 }, (_, i) => ev(i)).join(''))
    const r = new JobEventReader(m.fs, 'from')
    expect(ids(await r.from('f', 0, 4998))).toEqual([4998, 4999])
    m.stats.bytes = 0
    for (let i = 5000; i < 5003; i++) {
      m.append(ev(i))
      expect(ids(await r.from('f', 0, 4998)).at(-1)).toBe(i)
    }
    expect(ids(await r.from('f', 0, 5002))).toEqual([5002])
    expect(ids(await r.from('f', 0, 5003))).toEqual([])
    expect(m.stats.bytes).toBeLessThan(12_000)
    // Asked for something before that: the whole file, and the right answer.
    expect(ids(await r.from('f', 0, 4000)).length).toBe(1003)
  })

  test('a torn line is skipped, an unterminated one waits for its newline, a prune base shifts numbers', async () => {
    const m = memFs()
    m.append(ev(0) + 'garbage\n' + ev(1) + '{"at":2')
    const r = new JobEventReader(m.fs)
    expect(ids(await r.from('f', 0, 0))).toEqual([0, 1]) // '{"at":2' does not parse yet
    m.append(',"kind":"log","text":"t"}\n' + ev(3))
    expect(ids(await r.from('f', 0, 2))).toEqual([2, 3])
    m.set(ev(2) + ev(3)) // pruned: events 0 and 1 gone, file replaced
    expect(ids(await r.from('f', 2, 3))).toEqual([3])
  })
})
