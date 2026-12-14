// SYA-763 C2: the SDK transcript's last entries are read from the file's end, not the whole file.

import { describe, expect, test } from 'bun:test'
import { readTranscript, type TailFs, type TranscriptEntry } from '../src/lib/harness/sdk-transcript.ts'

function countingFs(text: string) {
  const b = Buffer.from(text)
  const stats = { bytes: 0 }
  const fs: TailFs = {
    size: () => b.length,
    read: (_f, at, length) => {
      const out = b.subarray(at, at + length)
      stats.bytes += out.length
      return out
    },
  }
  return { fs, stats, total: b.length }
}
const line = (i: number) => JSON.stringify({ at: i, kind: 'assistant', text: `entry ${i} ${'x'.repeat(200)}` } satisfies TranscriptEntry)

describe('readTranscript', () => {
  test('reads only the end of a big file', () => {
    const text = Array.from({ length: 20_000 }, (_, i) => line(i)).join('\n') + '\n'
    const { fs, stats, total } = countingFs(text)
    const got = readTranscript('f', 200, fs)
    expect(got.map(e => e.at)).toEqual(Array.from({ length: 200 }, (_, i) => 19_800 + i))
    expect(stats.bytes).toBeLessThan(total / 20)
  })
  test('grows the window when lines are long, and returns all when fewer than limit', () => {
    const big = JSON.stringify({ at: 1, kind: 'note', text: 'y'.repeat(300_000) })
    const { fs } = countingFs([big, line(2), line(3)].join('\n') + '\n')
    expect(readTranscript('f', 200, fs).map(e => e.at)).toEqual([1, 2, 3])
    expect(readTranscript('f', 2, fs).map(e => e.at)).toEqual([2, 3])
  })
  test('skips torn and bad lines; missing file is empty', () => {
    const { fs } = countingFs([line(1), 'not json', line(2), '{"at":3'].join('\n'))
    expect(readTranscript('f', 10, fs).map(e => e.at)).toEqual([1, 2])
    expect(readTranscript('/nonexistent/x.jsonl', 5)).toEqual([])
  })
})
