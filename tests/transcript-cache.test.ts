// Tests for TranscriptCache — the incremental, streaming JSONL reader behind /api/telemetry and
// /api/usage. Runs against an in-memory fs that counts what was opened and read, so "only the
// appended bytes are parsed" is asserted, not assumed.

import { describe, expect, test } from 'bun:test'
import { clipLongStrings, everyTimestampBefore, hasAny, TranscriptCache, type FileId, type TranscriptFold, type TranscriptFs } from '../src/lib/claude/transcript-cache.ts'

// A file system of byte arrays. `write` replaces, `append` appends, `swap` gives a new inode.
function memFs() {
  const files = new Map<string, { data: Uint8Array; ino: number; mtimeMs: number }>()
  let nextIno = 1
  let clock = 1_000
  const counts = { opens: 0, bytesRead: 0 }
  const enc = new TextEncoder()
  const fs: TranscriptFs = {
    stat: async (path): Promise<FileId> => {
      const f = files.get(path)
      if (!f) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
      return { size: f.data.length, mtimeMs: f.mtimeMs, ino: f.ino }
    },
    open: async path => {
      const f = files.get(path)
      if (!f) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
      counts.opens++
      return {
        read: async (buf, at) => {
          const cur = files.get(path)!.data
          const n = Math.max(0, Math.min(buf.length, cur.length - at))
          buf.set(cur.subarray(at, at + n))
          counts.bytesRead += n
          return n
        },
        close: async () => {},
      }
    },
  }
  return {
    fs,
    counts,
    write(path: string, text: string) {
      const f = files.get(path)
      files.set(path, { data: enc.encode(text), ino: f?.ino ?? nextIno++, mtimeMs: ++clock })
    },
    append(path: string, text: string) {
      const f = files.get(path)!
      const add = enc.encode(text)
      const data = new Uint8Array(f.data.length + add.length)
      data.set(f.data)
      data.set(add, f.data.length)
      files.set(path, { data, ino: f.ino, mtimeMs: ++clock })
    },
    swap(path: string, text: string) {
      files.set(path, { data: enc.encode(text), ino: nextIno++, mtimeMs: ++clock })
    },
    remove(path: string) {
      files.delete(path)
    },
  }
}

// The simplest fold: every line, in order.
const lines: TranscriptFold<string[]> = {
  init: () => [],
  line: (s, l) => { s.push(l) },
  weight: s => s.reduce((n, l) => n + l.length, 0),
}

describe('TranscriptCache', () => {
  test('reads every complete line, then serves an unchanged file without opening it', async () => {
    const m = memFs()
    m.write('/a', 'one\ntwo\nthree\n')
    const c = new TranscriptCache(lines, { fs: m.fs })
    expect(await c.read('/a')).toEqual(['one', 'two', 'three'])
    expect(m.counts.opens).toBe(1)
    expect(await c.read('/a')).toEqual(['one', 'two', 'three'])
    expect(m.counts.opens).toBe(1) // a stat, no read
  })

  test('an append parses only the new bytes', async () => {
    const m = memFs()
    m.write('/a', 'one\ntwo\n')
    const c = new TranscriptCache(lines, { fs: m.fs })
    await c.read('/a')
    const before = m.counts.bytesRead
    m.append('/a', 'three\n')
    expect(await c.read('/a')).toEqual(['one', 'two', 'three'])
    // 'three\n' plus the short signature re-check before the offset, never the whole file again.
    expect(m.counts.bytesRead - before).toBeLessThan('one\ntwo\n'.length + 'three\n'.length + 64 + 1)
    expect(m.counts.bytesRead - before).toBeGreaterThanOrEqual('three\n'.length)
  })

  test('an unterminated last line waits for its newline and is read whole', async () => {
    const m = memFs()
    m.write('/a', '{"n":1}\n{"n":')
    const c = new TranscriptCache(lines, { fs: m.fs })
    expect(await c.read('/a')).toEqual(['{"n":1}'])
    m.append('/a', '2}\n')
    expect(await c.read('/a')).toEqual(['{"n":1}', '{"n":2}'])
  })

  test('a line split across chunks, including inside a multi-byte character, decodes intact', async () => {
    const m = memFs()
    const long = 'héllo wörld — ✓ ' + 'x'.repeat(40) + ' 🧠 end'
    m.write('/a', `${long}\nshort\r\n${long}\n`)
    const c = new TranscriptCache(lines, { fs: m.fs, chunkBytes: 7 })
    expect(await c.read('/a')).toEqual([long, 'short', long])
  })

  test('keep() sees raw bytes and decides which lines are decoded, across chunk boundaries too', async () => {
    const m = memFs()
    m.write('/a', '{"type":"user"}\n{"type":"assistant","x":1}\nnoise\n{"tool_result":2}\n')
    const needles = [Buffer.from('"assistant"'), Buffer.from('"tool_result"')]
    const c = new TranscriptCache({ ...lines, keep: b => hasAny(b, needles) }, { fs: m.fs, chunkBytes: 5 })
    expect(await c.read('/a')).toEqual(['{"type":"assistant","x":1}', '{"tool_result":2}'])
  })

  test('a file that shrank is read again from the start', async () => {
    const m = memFs()
    m.write('/a', 'one\ntwo\nthree\n')
    const c = new TranscriptCache(lines, { fs: m.fs })
    await c.read('/a')
    m.write('/a', 'new\n') // same inode, smaller
    expect(await c.read('/a')).toEqual(['new'])
  })

  test('a file replaced by a new inode is read again from the start', async () => {
    const m = memFs()
    m.write('/a', 'one\n')
    const c = new TranscriptCache(lines, { fs: m.fs })
    const first = await c.read('/a')
    m.swap('/a', 'one\ntwo\n') // looks like an append by size and by its first bytes
    const second = await c.read('/a')
    expect(second).toEqual(['one', 'two'])
    expect(second).not.toBe(first) // a fresh state, not the old one appended to
    m.swap('/a', 'zzz\nyyy\nxxx\n')
    expect(await c.read('/a')).toEqual(['zzz', 'yyy', 'xxx'])
  })

  test('a rewrite that grew in place (same inode) is caught by the signature and re-read', async () => {
    const m = memFs()
    m.write('/a', 'aaaa\nbbbb\n')
    const c = new TranscriptCache(lines, { fs: m.fs })
    await c.read('/a')
    m.write('/a', 'cccc\ndddd\neeee\n') // same inode, bigger, but not an append
    expect(await c.read('/a')).toEqual(['cccc', 'dddd', 'eeee'])
  })

  test('a line over maxLineBytes is skipped, not buffered, and reading carries on', async () => {
    const m = memFs()
    m.write('/a', `ok1\n${'y'.repeat(100)}\nok2\n`)
    const c = new TranscriptCache(lines, { fs: m.fs, chunkBytes: 16, maxLineBytes: 32 })
    expect(await c.read('/a')).toEqual(['ok1', 'ok2'])
    expect(c.skippedLines).toBe(1)
  })

  test('the cache is bounded by file count, least recently read first', async () => {
    const m = memFs()
    for (const p of ['/a', '/b', '/c']) m.write(p, `${p}\n`)
    const c = new TranscriptCache(lines, { fs: m.fs, maxFiles: 2 })
    await c.read('/a')
    await c.read('/b')
    await c.read('/a') // /a is now the most recent
    await c.read('/c') // evicts /b
    expect(c.stats().files).toBe(2)
    const opens = m.counts.opens
    await c.read('/a')
    expect(m.counts.opens).toBe(opens) // still cached
    await c.read('/b')
    expect(m.counts.opens).toBe(opens + 1) // was evicted, read again
  })

  test('the cache is bounded by weight, but never evicts the file just read', async () => {
    const m = memFs()
    m.write('/small', 'x\n')
    m.write('/big', `${'z'.repeat(50)}\n`)
    const c = new TranscriptCache(lines, { fs: m.fs, maxWeight: 20 })
    await c.read('/small')
    expect(await c.read('/big')).toEqual(['z'.repeat(50)]) // over the bound on its own
    expect(c.stats()).toEqual({ files: 1, weight: 50 })
  })

  test('retain forgets files a walk no longer finds, only under the walked dir', async () => {
    const m = memFs()
    for (const p of ['/d/a', '/d/b', '/other/c']) m.write(p, 'l\n')
    const c = new TranscriptCache(lines, { fs: m.fs })
    for (const p of ['/d/a', '/d/b', '/other/c']) await c.read(p)
    c.retain(new Set(['/d/a']), '/d/')
    expect(c.stats().files).toBe(2) // /d/a and /other/c
  })

  test('a deleted file reads as null and leaves the cache', async () => {
    const m = memFs()
    m.write('/a', 'l\n')
    const c = new TranscriptCache(lines, { fs: m.fs })
    await c.read('/a')
    m.remove('/a')
    expect(await c.read('/a')).toBeNull()
    expect(c.stats().files).toBe(0)
  })

  test('concurrent reads of one file parse the appended bytes once', async () => {
    const m = memFs()
    m.write('/a', 'one\n')
    const c = new TranscriptCache(lines, { fs: m.fs })
    await c.read('/a')
    m.append('/a', 'two\n')
    const [x, y] = await Promise.all([c.read('/a'), c.read('/a')])
    expect(x).toEqual(['one', 'two'])
    expect(y).toBe(x!)
  })

  test('stale() forces a re-read; settle() trims on every read', async () => {
    // Keep lines >= ctx.min; a state built for a higher min cannot answer a lower one.
    const fold: TranscriptFold<{ min: number; got: number[] }, { min: number }> = {
      init: ctx => ({ min: ctx.min, got: [] }),
      line: (s, l, ctx) => { const n = Number(l); if (n >= ctx.min) s.got.push(n) },
      stale: (s, ctx) => ctx.min < s.min,
      settle: (s, ctx) => { if (ctx.min > s.min) { s.min = ctx.min; s.got = s.got.filter(n => n >= ctx.min) } },
    }
    const m = memFs()
    m.write('/a', '1\n2\n3\n4\n')
    const c = new TranscriptCache(fold, { fs: m.fs })
    expect((await c.read('/a', { min: 2 }))!.got).toEqual([2, 3, 4])
    expect((await c.read('/a', { min: 3 }))!.got).toEqual([3, 4]) // trimmed, no re-read
    expect(m.counts.opens).toBe(1)
    expect((await c.read('/a', { min: 1 }))!.got).toEqual([1, 2, 3, 4]) // wider: re-read
    expect(m.counts.opens).toBe(2)
  })
})

describe('everyTimestampBefore', () => {
  const since = Buffer.from('2026-01-22T12:00:00.000Z')
  const enc = (o: unknown) => Buffer.from(JSON.stringify(o))
  test('a line whose timestamp is older than since', () => {
    expect(everyTimestampBefore(enc({ type: 'user', timestamp: '2026-01-22T11:59:59.999Z' }), since)).toBe(true)
  })
  test('a line at or after since is kept', () => {
    expect(everyTimestampBefore(enc({ timestamp: '2026-01-22T12:00:00.000Z' }), since)).toBe(false)
    expect(everyTimestampBefore(enc({ timestamp: '2026-01-23T00:00:00.000Z' }), since)).toBe(false)
  })
  test('any newer timestamp in the line keeps it, wherever it sits', () => {
    expect(everyTimestampBefore(enc({ timestamp: '2026-01-01T00:00:00.000Z', toolUseResult: { timestamp: '2026-02-01T00:00:00.000Z' } }), since)).toBe(false)
  })
  test('a timestamp inside a string value is escaped, so it is not mistaken for the line\'s own', () => {
    const line = enc({ timestamp: '2026-01-23T00:00:00.000Z', content: '{"timestamp":"2020-01-01T00:00:00.000Z"}' })
    expect(everyTimestampBefore(line, since)).toBe(false)
  })
  test('no timestamp, or a shorter one, decided like a string compare', () => {
    expect(everyTimestampBefore(enc({ type: 'summary' }), since)).toBe(false)
    expect(everyTimestampBefore(enc({ timestamp: '2026-01-22T12:00:00Z' }), since)).toBe(false) // 'Z' > '.'
    expect(everyTimestampBefore(enc({ timestamp: '2026-01-22' }), since)).toBe(true) // a prefix sorts first
  })
})

describe('clipLongStrings', () => {
  const dec = new TextDecoder()
  const clip = (o: unknown, max: number) => JSON.parse(dec.decode(clipLongStrings(Buffer.from(JSON.stringify(o)), max)))

  test('cuts only long string values; keys, short strings and numbers survive', () => {
    const out = clip({ id: 'toolu_1', is_error: true, n: 42, content: 'x'.repeat(10_000), nested: [{ text: 'y'.repeat(500) }] }, 64)
    expect(out.id).toBe('toolu_1')
    expect(out.is_error).toBe(true)
    expect(out.n).toBe(42)
    expect(out.content).toBe('x'.repeat(64))
    expect(out.nested[0].text).toBe('y'.repeat(64))
  })

  test('returns the very same bytes when nothing is long', () => {
    const b = Buffer.from(JSON.stringify({ a: 'short', b: [1, 2] }))
    expect(clipLongStrings(b, 64)).toBe(b)
  })

  test('at every cut point, the output parses and the value is a prefix: escapes, \\u, UTF-8', () => {
    // Every awkward byte sequence a cut can land in: quotes and backslashes (escaped), control
    // characters (\uXXXX), lone surrogates (\udXXX), 2-, 3- and 4-byte UTF-8.
    const s = 'a"b\\c\\\\"d\n\t\u0001é—✓🧠\ud800z' + '"\\'.repeat(3) + 'end'
    for (let max = 1; max <= Buffer.byteLength(JSON.stringify(s)); max++) {
      const out = clip({ before: 'k', s, after: 9 }, max)
      expect(out.before).toBe('k')
      expect(out.after).toBe(9)
      expect(s.startsWith(out.s)).toBe(true)
    }
  })
})
