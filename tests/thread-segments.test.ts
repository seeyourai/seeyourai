// a thread that already has archives (<id>.archive/*.jsonl, in name order, then the
// live file) reads exactly like the same lines in one file. Nothing writes archives yet; the
// fixtures here are made by hand.

import { describe, expect, test } from 'bun:test'
import { foldThread } from '../src/chat/reactions.ts'
import { decodeCursor, encodeCursor, ThreadReader } from '../src/chat/thread-read.ts'
import { listThreads, readThread, readThreadPage, readThreadSince, threadHasMessage, threadPath, type ChatMessage } from '../src/chat/store.ts'
import { searchThread } from '../src/chat/search-threads.ts'
import { archiveDirOf, archiveFiles, listSegments } from '../src/lib/core/segments.ts'
import type { TranscriptFs } from '../src/lib/claude/transcript-cache.ts'

/** An in-memory fs with a folder listing, counting the bytes it hands out. */
function memFs() {
  const files = new Map<string, Buffer>()
  const stats = { bytes: 0 }
  const opened = new Set<string>()
  const fs: TranscriptFs = {
    stat: async p => {
      const b = files.get(p)
      if (!b) throw new Error('ENOENT')
      return { size: b.length, mtimeMs: 1, ino: 1 }
    },
    open: async p => {
      const b = files.get(p)
      if (!b) throw new Error('ENOENT')
      opened.add(p)
      return {
        read: async (buf, at) => {
          const n = Math.max(0, Math.min(buf.length, b.length - at))
          buf.set(b.subarray(at, at + n))
          stats.bytes += n
          return n
        },
        close: async () => {},
      }
    },
    list: async dir => {
      const names = [...files.keys()].filter(f => f.startsWith(`${dir}/`) && !f.slice(dir.length + 1).includes('/')).map(f => f.slice(dir.length + 1))
      if (!names.length) throw new Error('ENOENT')
      return names
    },
  }
  return { fs, files, stats, opened, set: (p: string, text: string) => { files.set(p, Buffer.from(text)) } }
}

const HOME = '/synthetic-home'
const BOT = 'helperbot'
const LIVE = threadPath(HOME, BOT, 'main')
const ARCH = archiveDirOf(LIVE)
const mid = (i: number) => `m${String(i).padStart(4, '0')}`
const msg = (i: number) => JSON.stringify({ direction: i % 2 ? 'out' : 'in', text: `message ${i} ${'x'.repeat(120)}`, ts: new Date(1_700_000_000_000 + i * 1000).toISOString(), id: mid(i) })
const react = (i: number) => JSON.stringify({ kind: 'reaction', target: mid(i), emoji: '👍', by: 'human', ts: '2026-01-01T00:00:00.000Z', text: '' })
const edit = (i: number, text: string) => JSON.stringify({ kind: 'edit', target: mid(i), text, previousText: 'old', ts: '2026-01-02T00:00:00.000Z' })
const del = (i: number) => JSON.stringify({ kind: 'delete', target: mid(i), ts: '2026-01-03T00:00:00.000Z', text: '' })

/** Lines 0..59 in two archives and the live file; the live file also changes archived messages. */
const A1 = Array.from({ length: 20 }, (_, i) => msg(i))
const A2 = [...Array.from({ length: 20 }, (_, i) => msg(20 + i)), react(3)]
const LIVE_LINES = [...Array.from({ length: 20 }, (_, i) => msg(40 + i)), react(1), edit(0, 'edited in the live file'), del(22), react(45)]
const ALL = [...A1, ...A2, ...LIVE_LINES]
const text = (lines: string[]) => `${lines.join('\n')}\n`
const oracle = () => foldThread<ChatMessage>(ALL.map(l => JSON.parse(l)))

function segmented() {
  const m = memFs()
  m.set(`${ARCH}/2026-10.jsonl`, text(A1))
  m.set(`${ARCH}/2026-11.jsonl`, text(A2))
  m.set(LIVE, text(LIVE_LINES))
  return m
}
function single() {
  const m = memFs()
  m.set(LIVE, text(ALL))
  return m
}

const ids = (ms: { id?: string }[]) => ms.map(x => x.id!)

describe('segment listing', () => {
  test('archives in name order, then the live file; meta files and strangers are not segments', async () => {
    const m = segmented()
    m.set(`${ARCH}/2026-11.meta.json`, '{}')
    m.set(`${ARCH}/2026-09.jsonl`, '')
    expect(await archiveFiles(LIVE, m.fs.list)).toEqual([`${ARCH}/2026-09.jsonl`, `${ARCH}/2026-10.jsonl`, `${ARCH}/2026-11.jsonl`])
    expect(await listSegments(LIVE, m.fs.list)).toEqual([`${ARCH}/2026-09.jsonl`, `${ARCH}/2026-10.jsonl`, `${ARCH}/2026-11.jsonl`, LIVE])
    expect(await listSegments('/synthetic-home/none/x.jsonl', m.fs.list)).toEqual(['/synthetic-home/none/x.jsonl'])
  })
})

describe('thread reads with archives give the answers of one file', () => {
  test('newest N, a whole-thread read, has and since', async () => {
    const r = new ThreadReader({ fs: segmented().fs, chunkBytes: 512 })
    const one = new ThreadReader({ fs: single().fs, chunkBytes: 512 })
    for (const limit of [5, 25, 59, 500]) {
      expect(await readThread(HOME, BOT, 'main', limit, r)).toEqual(await readThread(HOME, BOT, 'main', limit, one))
    }
    expect(ids(await readThread(HOME, BOT, 'main', 500, r))).toEqual(ids(oracle()))
    expect((await readThread(HOME, BOT, 'main', 500, r)).find(x => x.id === mid(0))!.text).toBe('edited in the live file')
    expect(await threadHasMessage(HOME, BOT, 'main', mid(5), r)).toBe(true)
    expect(await threadHasMessage(HOME, BOT, 'main', mid(22), r)).toBe(false) // deleted by a line in the live file
    expect(await threadHasMessage(HOME, BOT, 'main', 'nope', r)).toBe(false)
    expect(await readThreadSince(HOME, BOT, 'main', mid(18), 3, r)).toEqual(await readThreadSince(HOME, BOT, 'main', mid(18), 3, one))
    expect(await readThreadSince(HOME, BOT, 'main', 'nope', 0, r)).toBeNull()
  })

  test('a backward page crosses segment boundaries: every message once, in order, with changes from later segments', async () => {
    const r = new ThreadReader({ fs: segmented().fs, chunkBytes: 512 })
    const got: string[] = []
    let cursor: string | undefined
    let pages = 0
    for (;;) {
      const p = await readThreadPage(HOME, BOT, 'main', { limit: 7, cursor, reader: r })
      got.unshift(...ids(p.messages))
      pages++
      if (!p.hasMore) { expect(pages).toBeGreaterThan(5); break }
      cursor = p.cursor
    }
    expect(got).toEqual(ids(oracle()))
    expect(new Set(got).size).toBe(got.length)
    const whole = await readThread(HOME, BOT, 'main', 500, r)
    const page = await readThreadPage(HOME, BOT, 'main', { limit: 60, reader: r })
    expect(page.messages).toEqual(whole)
    // The cursor names the segment by distance from the live file: 2 is the oldest of two archives.
    const old = await readThreadPage(HOME, BOT, 'main', { limit: 5, before: mid(10), reader: r })
    expect(decodeCursor(old.cursor)!.seg).toBe(2)
    expect(old.messages[0]!.id).toBe(mid(5))
    expect(old.messages.find(x => x.id === mid(1))).toBeUndefined()
  })

  test('before=<id> matches the one-file page, across a boundary', async () => {
    const r = new ThreadReader({ fs: segmented().fs, chunkBytes: 512 })
    const one = new ThreadReader({ fs: single().fs, chunkBytes: 512 })
    for (const before of [mid(41), mid(40), mid(20), mid(21), mid(3)]) {
      const a = await readThreadPage(HOME, BOT, 'main', { limit: 8, before, reader: r })
      const b = await readThreadPage(HOME, BOT, 'main', { limit: 8, before, reader: one })
      expect(a.messages).toEqual(b.messages)
      expect(a.hasMore).toBe(b.hasMore)
    }
    const first = await readThreadPage(HOME, BOT, 'main', { limit: 8, before: mid(1), reader: r })
    expect(ids(first.messages)).toEqual([mid(0)])
    expect(first.hasMore).toBe(false)
  })

  test('a stale cursor falls back to its id; a cursor for another segment or a gone message does not break', async () => {
    const r = new ThreadReader({ fs: segmented().fs, chunkBytes: 512 })
    const p = await readThreadPage(HOME, BOT, 'main', { limit: 30, reader: r }) // oldest on it: m0030, in archive 2
    const c = decodeCursor(p.cursor)!
    expect(c.id).toBe(mid(30))
    const want = ids((await readThreadPage(HOME, BOT, 'main', { limit: 10, cursor: p.cursor, reader: r })).messages)
    expect(want).toEqual(ids(oracle().filter(x => x.id! < mid(30)).slice(-10)))
    for (const bad of [{ ...c, off: 3 }, { ...c, seg: 0 }, { ...c, seg: 1 }, { ...c, seg: 9 }]) {
      const again = await readThreadPage(HOME, BOT, 'main', { limit: 10, cursor: encodeCursor(bad), reader: r })
      expect(ids(again.messages)).toEqual(want)
    }
    expect(await readThreadPage(HOME, BOT, 'main', { limit: 5, cursor: encodeCursor({ seg: 1, off: 0, id: 'gone' }), reader: r })).toEqual({ messages: [], hasMore: false })
  })

  test('with no way to trust an offset, the page is found by reading from the end across segments', async () => {
    const r = new ThreadReader({ fs: segmented().fs, chunkBytes: 512 })
    const priv = r as unknown as { view(f: string): Promise<{ close(): Promise<void> }>; searchPage(v: unknown, anchor: string, limit: number): Promise<{ messages: ChatMessage[]; hasMore: boolean }> }
    const v = await priv.view(LIVE)
    const a = await priv.searchPage(v, mid(25), 6)
    const b = await priv.searchPage(v, mid(2), 6)
    await v.close()
    expect(ids(a.messages)).toEqual(ids(oracle().filter(x => x.id! < mid(25)).slice(-6)))
    expect(a.hasMore).toBe(true)
    expect(ids(b.messages)).toEqual([mid(0), mid(1)])
    expect(b.hasMore).toBe(false)
  })

  test('the live file may be missing (just rolled): the archives still read', async () => {
    const m = segmented()
    m.files.delete(LIVE)
    const r = new ThreadReader({ fs: m.fs, chunkBytes: 512 })
    expect(ids(await readThread(HOME, BOT, 'main', 500, r))).toEqual(ids(foldThread<ChatMessage>([...A1, ...A2].map(l => JSON.parse(l)))))
  })

  test('with no archive folder everything is as before', async () => {
    const r = new ThreadReader({ fs: single().fs, chunkBytes: 512 })
    expect(ids(await readThread(HOME, BOT, 'main', 500, r))).toEqual(ids(oracle()))
    const p = await readThreadPage(HOME, BOT, 'main', { limit: 10, reader: r })
    expect(decodeCursor(p.cursor)!.seg).toBe(0)
  })
})

describe('summary (thread list) with archives', () => {
  const titleOf = (m: ChatMessage) => (m.text.trim() ? m.text.trim().slice(0, 20) : null)
  test('count, title and newest time equal the one-file answer', async () => {
    const a = await new ThreadReader({ fs: segmented().fs }).summary<ChatMessage>(LIVE, titleOf)
    const b = await new ThreadReader({ fs: single().fs }).summary<ChatMessage>(LIVE, titleOf)
    expect(a).toEqual(b)
    expect(a!.count).toBe(59)
    expect(a!.title).toBe('edited in the live f')
  })

  test('a valid meta file spares the oldest archive: its count and title come from the meta', async () => {
    const m = segmented()
    const bytes = m.files.get(`${ARCH}/2026-10.jsonl`)!.length
    m.set(`${ARCH}/2026-10.meta.json`, JSON.stringify({ messages: 20, firstTs: 'a', lastTs: 'b', title: 'message 0 xxxxxxxxxx', bytes }))
    // No later line changes anything in the oldest archive here.
    m.set(`${ARCH}/2026-11.jsonl`, text(A2.filter(l => !l.includes('"kind"'))))
    m.set(LIVE, text(LIVE_LINES.filter(l => !l.includes(`"target":"${mid(0)}"`) && !l.includes(`"target":"${mid(1)}"`))))
    const r = new ThreadReader({ fs: m.fs })
    const sum = await r.summary<ChatMessage>(LIVE, titleOf)
    expect(sum).toEqual({ title: 'message 0 xxxxxxxxxx', lastTs: new Date(1_700_000_000_000 + 59 * 1000).toISOString(), count: 59 })
    expect(m.opened.has(`${ARCH}/2026-10.jsonl`)).toBe(false) // the oldest archive was not read
    // A meta that does not fit the file (wrong size) is ignored.
    m.set(`${ARCH}/2026-10.meta.json`, JSON.stringify({ messages: 3, firstTs: null, lastTs: null, title: 'wrong', bytes: bytes + 1 }))
    m.opened.clear()
    const fresh = await new ThreadReader({ fs: m.fs }).summary<ChatMessage>(LIVE, titleOf)
    expect(fresh!.count).toBe(59)
    expect(fresh!.title).toBe('message 0 xxxxxxxxxx')
    expect(m.opened.has(`${ARCH}/2026-10.jsonl`)).toBe(true)
  })
})

describe('on the real file system', () => {
  test('listThreads counts a threaded archive, and search and lastChat cross segments', async () => {
    const { mkdtempSync } = await import('./tmp.ts')
    const { mkdirSync, writeFileSync, rmSync } = await import('node:fs')
    const { tmpdir } = await import('node:os')
    const { join } = await import('node:path')
    const { lastChat } = await import('../src/chat/last-chat.ts')
    const home = mkdtempSync(join(tmpdir(), 'sya-seg-'))
    try {
      const live = threadPath(home, BOT, 'main')
      mkdirSync(archiveDirOf(live), { recursive: true })
      writeFileSync(join(archiveDirOf(live), '2026-10.jsonl'), text(A1))
      writeFileSync(join(archiveDirOf(live), '2026-11.jsonl'), text(A2))
      writeFileSync(live, text(LIVE_LINES))
      const threads = await listThreads(home, BOT, new ThreadReader())
      const main = threads.find(t => t.id === 'main')!
      expect(main.count).toBe(59)
      const hits = await searchThread(home, BOT, 'main', { q: 'message 3', limit: 50 })
      // m0039..m0030 (the second archive), then m0003 (the first): every one once, newest first.
      expect(hits.hits.map(h => h.id)).toEqual([...Array.from({ length: 10 }, (_, i) => mid(39 - i)), mid(3)])
      expect((await searchThread(home, BOT, 'main', { q: 'message 3', limit: 4 })).more).toBe(true)
      const delHit = await searchThread(home, BOT, 'main', { q: 'message 22' })
      expect(delHit.hits).toEqual([]) // deleted by a live-file line
      const editHit = await searchThread(home, BOT, 'main', { q: 'edited in the live' })
      expect(editHit.hits.map(h => h.id)).toEqual([mid(0)])
      expect(lastChat(home, BOT, 'main')!.text).toContain('message 59')
      // The live file is empty: the newest message is in the archive.
      writeFileSync(live, '')
      expect(lastChat(home, BOT, 'main')!.text).toContain('message 39')
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  })
})
