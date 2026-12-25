// A job's events file only grows (until the primary prunes its front), and the primary polls it with
// "events after N". Reading the whole file for each poll made a long job cost more with every poll, so
// this remembers, per file, where event N begins in bytes and reads from there.
//
// Event numbers count the lines that parse (a torn line is skipped); line n of the file is event
// `base + n`, where `base` is the job's `eventBase` (events pruned off the front). A pruned or
// replaced file changes `base` or shrinks, and the remembered spot is dropped.

import { nodeTranscriptFs, type TranscriptFs } from '../lib/claude/transcript-cache.ts'
import type { JobEvent } from './job-store.ts'

interface Spot { base: number; n: number; off: number; ino: number }

const CHUNK = 256 * 1024

export class JobEventReader {
  private readonly spots = new Map<string, Spot>()
  /** `remember`: what the next read begins at. `end` for a poll that asks for what came after its last answer; `from` for a caller that may ask for the same events again. */
  constructor(private readonly fs: TranscriptFs = nodeTranscriptFs, private readonly remember: 'end' | 'from' = 'end') {}

  /** Events numbered `from` and after (`base` = the job's eventBase), oldest first. */
  async from(path: string, base: number, from: number): Promise<JobEvent[]> {
    let id
    try { id = await this.fs.stat(path) } catch { this.spots.delete(path); return [] }
    let spot = this.spots.get(path)
    if (spot && (spot.base !== base || spot.ino !== id.ino || spot.off > id.size || spot.n > from)) spot = undefined
    let n = spot?.n ?? base
    let off = spot?.off ?? 0
    const out: JobEvent[] = []
    const fh = await this.fs.open(path)
    try {
      const buf = Buffer.allocUnsafe(Math.min(CHUNK, Math.max(1, id.size - off)))
      let carry: Buffer = Buffer.alloc(0)
      let carryAt = off
      let committed: { n: number; off: number } = { n, off }
      const take = (line: Buffer, complete: boolean, end: number) => {
        if (line.length) {
          let ev: JobEvent | null = null
          try { ev = JSON.parse(line.toString('utf8')) as JobEvent } catch { /* a torn line */ }
          if (ev) {
            if (n >= from) out.push(ev)
            n++
          }
        }
        if (complete && (this.remember === 'end' || n <= from)) committed = { n, off: end }
      }
      for (let pos = off; pos < id.size; ) {
        const got = await fh.read(buf.subarray(0, Math.min(buf.length, id.size - pos)), pos)
        if (got <= 0) break
        let chunk: Buffer = carry.length ? Buffer.concat([carry, buf.subarray(0, got)]) : Buffer.from(buf.subarray(0, got))
        let start = 0
        for (let nl = chunk.indexOf(10, start); nl !== -1; nl = chunk.indexOf(10, start)) {
          take(chunk.subarray(start, nl), true, carryAt + nl + 1)
          start = nl + 1
        }
        carryAt += start
        carry = chunk.subarray(start)
        pos += got
      }
      // An unterminated last line: shown if it parses, but not remembered past (its newline may still land).
      if (carry.length) take(carry, false, carryAt + carry.length)
      this.spots.set(path, { base, n: committed.n, off: committed.off, ino: id.ino })
    } finally {
      await fh.close()
    }
    return out
  }

  /** Forget a file (it was rewritten). */
  forget(path: string): void { this.spots.delete(path) }
}
