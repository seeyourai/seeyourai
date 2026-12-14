// SYA-455 slice 1: a chat thread is read from its end, a page at a time, through an overlay. The
// file here is synthetic (50 MB, in memory) and the fs counts the bytes it hands out, so the test
// says what a page costs as well as what it answers.

import { describe, expect, test } from 'bun:test'
import { foldThread } from '../src/lib/channels/chat-reactions.ts'
import { decodeCursor, encodeCursor, ThreadReader } from '../src/lib/channels/thread-read.ts'
import { readThread, readThreadPage, readThreadSince, threadHasMessage, threadPath, waitForReply, type ChatMessage } from '../src/commands/chat.ts'
import type { TranscriptFs } from '../src/lib/claude/transcript-cache.ts'

const CHUNK = 256 * 1024

/** An in-memory fs that counts every byte it hands out. */
function memFs() {
  const files = new Map<string, Buffer>()
  const ino = new Map<string, number>()
  const stats = { bytes: 0 }
  let version = 0
  const fs: TranscriptFs = {
    stat: async p => {
      const b = files.get(p)
      if (!b) throw new Error('ENOENT')
      return { size: b.length, mtimeMs: version, ino: ino.get(p) ?? 1 }
    },
    open: async p => {
      const b = files.get(p)
      if (!b) throw new Error('ENOENT')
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
  }
  return {
    fs, stats, files,
    set: (p: string, text: string, newInode = false) => { files.set(p, Buffer.from(text)); version++; if (newInode) ino.set(p, (ino.get(p) ?? 1) + 1) },
    append: (p: string, text: string) => { files.set(p, Buffer.concat([files.get(p) ?? Buffer.alloc(0), Buffer.from(text)])); version++ },
  }
}

const mid = (i: number) => `m${String(i).padStart(6, '0')}`
const msg = (i: number, pad = 900) => JSON.stringify({ direction: i % 2 ? 'out' : 'in', text: `message ${i} ${'x'.repeat(pad)}`, ts: new Date(1_700_000_000_000 + i * 1000).toISOString(), id: mid(i) })
const react = (i: number, emoji = '👍') => JSON.stringify({ kind: 'reaction', target: mid(i), emoji, by: 'human', ts: '2026-01-01T00:00:00.000Z', text: '' })
const edit = (i: number, text: string) => JSON.stringify({ kind: 'edit', target: mid(i), text, previousText: 'old', ts: '2026-01-02T00:00:00.000Z' })
const del = (i: number) => JSON.stringify({ kind: 'delete', target: mid(i), ts: '2026-01-03T00:00:00.000Z', text: '' })

const FILE = '/synthetic/threads/main.jsonl'
const N = 50_000 // about 50 MB

/** The big thread: reactions, an edit and deletes that lie far after their messages. */
function bigThread(): string {
  const lines: string[] = []
  for (let i = 0; i < N; i++) lines.push(msg(i))
  // Late changes, 50 MB after their targets. Even ids are the person's ("in"), odd are the agent's.
  lines.push(react(0), react(0, '❤️'), react(1), react(25_000), edit(2, 'edited text'), del(4), del(100), react(N - 1))
  return `${lines.join('\n')}\n`
}

const oracle = (text: string) => foldThread<ChatMessage>(text.split('\n').filter(Boolean).map(l => JSON.parse(l)))

describe('readThreadPage through the overlay', () => {
  const text = bigThread()
  const expected = oracle(text)

  test('pages a 50 MB thread end to start: every message once, in order, with changes from far later in the file', async () => {
    const m = memFs()
    m.set(FILE, text)
    const r = new ThreadReader({ fs: m.fs, chunkBytes: CHUNK })
    await r.overlay(FILE) // the one streamed read that builds the overlay
    m.stats.bytes = 0
    const got: ChatMessage[][] = []
    let cursor: string | undefined
    let pages = 0
    let worst = 0
    for (;;) {
      const before = m.stats.bytes
      const page = await r.page<ChatMessage>(FILE, { cursor, limit: 200 })
      worst = Math.max(worst, m.stats.bytes - before)
      pages++
      got.unshift(page.messages)
      if (!page.hasMore) break
      expect(page.cursor).toBeDefined()
      cursor = page.cursor
    }
    const flat = got.flat()
    expect(flat.map(x => x.id)).toEqual(expected.map(x => x.id))
    expect(new Set(flat.map(x => x.id)).size).toBe(flat.length)
    expect(flat).toEqual(expected) // reactions, the edit and the deletes included
    const byId = new Map(flat.map(x => [x.id, x]))
    expect(byId.get(mid(0))!.reactions).toEqual([{ emoji: '👍', by: ['human'] }, { emoji: '❤️', by: ['human'] }])
    expect(byId.get(mid(2))!.text).toBe('edited text')
    expect(byId.has(mid(4))).toBe(false)
    expect(byId.get(mid(25_000))!.reactions).toBeDefined()
    // One chunk, plus the small reads that check a cursor and fetch an edit line, per page.
    expect(worst).toBeLessThanOrEqual(CHUNK + 16 * 1024)
    expect(pages).toBeGreaterThan(200)
    // Whole walk: about the file once (each page reads its own chunk), not pages x file.
    expect(m.stats.bytes).toBeLessThan(pages * (CHUNK + 16 * 1024))
  }, 60_000)

  test('an old before=<id> request gives the same page as the cursor for it', async () => {
    const m = memFs()
    m.set(FILE, text)
    const r = new ThreadReader({ fs: m.fs, chunkBytes: CHUNK })
    const newest = await r.page<ChatMessage>(FILE, { limit: 50 })
    expect(newest.messages.map(x => x.id)).toEqual(expected.slice(-50).map(x => x.id))
    expect(newest.hasMore).toBe(true)
    const viaCursor = await r.page<ChatMessage>(FILE, { cursor: newest.cursor, limit: 50 })
    const viaBefore = await r.page<ChatMessage>(FILE, { before: newest.messages[0]!.id, limit: 50 })
    expect(viaBefore.messages).toEqual(viaCursor.messages)
    expect(viaBefore.hasMore).toBe(viaCursor.hasMore)
    expect(viaBefore.messages.map(x => x.id)).toEqual(expected.slice(-100, -50).map(x => x.id))
    // A message that is not there: an empty page, as always.
    expect(await r.page(FILE, { before: 'nope', limit: 50 })).toEqual({ messages: [], hasMore: false })
  }, 60_000)

  test('a page near the start has hasMore false, and skips deleted messages at the front', async () => {
    const m = memFs()
    const lines = [msg(0), msg(1), msg(2), msg(3), msg(4), del(0), del(2)]
    m.set(FILE, `${lines.join('\n')}\n`)
    const r = new ThreadReader({ fs: m.fs, chunkBytes: 4096 })
    const page = await r.page<ChatMessage>(FILE, { limit: 2 })
    expect(page.messages.map(x => x.id)).toEqual([mid(3), mid(4)])
    expect(page.hasMore).toBe(true)
    const older = await r.page<ChatMessage>(FILE, { cursor: page.cursor, limit: 2 })
    expect(older.messages.map(x => x.id)).toEqual([mid(1)])
    expect(older.hasMore).toBe(false)
  })

  test('a stale cursor falls back to the id, and a file that was replaced is found again', async () => {
    const m = memFs()
    const first = Array.from({ length: 400 }, (_, i) => msg(i, 100))
    m.set(FILE, `${first.join('\n')}\n`)
    const r = new ThreadReader({ fs: m.fs, chunkBytes: 8192 })
    const p1 = await r.page<ChatMessage>(FILE, { limit: 50 })
    const wrongOffset = encodeCursor({ ...decodeCursor(p1.cursor)!, off: 3 }) // not the start of any line holding that id
    const viaId = await r.page<ChatMessage>(FILE, { cursor: wrongOffset, limit: 50 })
    expect(viaId.messages.map(x => x.id)).toEqual(first.slice(300, 350).map(l => JSON.parse(l).id))
    // The thread is rewritten: a short message first, so every offset moves. The old cursor's offset is stale.
    const rewritten = [msg(9999, 10), ...first]
    m.set(FILE, `${rewritten.join('\n')}\n`, true)
    const again = await r.page<ChatMessage>(FILE, { cursor: p1.cursor, limit: 50 })
    expect(again.messages.map(x => x.id)).toEqual(first.slice(300, 350).map(l => JSON.parse(l).id))
    // A cursor for a message that is gone: empty, not an error. Garbage is not a cursor at all.
    expect(await r.page(FILE, { cursor: encodeCursor({ seg: 0, off: 10, id: 'gone' }), limit: 5 })).toEqual({ messages: [], hasMore: false })
    expect(decodeCursor('not a cursor')).toBeNull()
    // With no offset to trust at all, the page is found from the end of the file, by id.
    const priv = r as unknown as { view(f: string): Promise<{ close(): Promise<void> }>; searchPage(v: unknown, anchor: string, limit: number): Promise<{ messages: ChatMessage[]; hasMore: boolean }> }
    const v = await priv.view(FILE)
    const bySearch = await priv.searchPage(v, mid(350), 50)
    await v.close()
    expect(bySearch.messages.map(x => x.id)).toEqual(first.slice(300, 350).map(l => JSON.parse(l).id))
    expect(bySearch.hasMore).toBe(true)
  })

  test('lines appended after the overlay was built are seen, and cost about their own bytes', async () => {
    const m = memFs()
    m.set(FILE, text)
    const r = new ThreadReader({ fs: m.fs, chunkBytes: CHUNK })
    await r.overlay(FILE)
    const add = [msg(N), react(N - 1, '🙏'), react(10)].join('\n') + '\n'
    m.append(FILE, add)
    m.stats.bytes = 0
    const page = await r.page<ChatMessage>(FILE, { limit: 50 })
    expect(page.messages.at(-1)!.id).toBe(mid(N))
    expect(page.messages.find(x => x.id === mid(N - 1))!.reactions).toEqual([{ emoji: '👍', by: ['human'] }, { emoji: '🙏', by: ['human'] }])
    expect(m.stats.bytes).toBeLessThanOrEqual(CHUNK + 16 * 1024 + Buffer.byteLength(add))
    // The reaction to a message far back shows when its page is read.
    const old = await r.page<ChatMessage>(FILE, { before: mid(11), limit: 5 })
    expect(old.messages.find(x => x.id === mid(10))!.reactions).toEqual([{ emoji: '👍', by: ['human'] }])
  }, 60_000)

  test('a write in progress (no newline yet) is not read as a message', async () => {
    const m = memFs()
    m.set(FILE, `${msg(0)}\n${msg(1)}\n${msg(2).slice(0, 40)}`)
    const r = new ThreadReader({ fs: m.fs, chunkBytes: 64 })
    const page = await r.page<ChatMessage>(FILE, { limit: 10 })
    expect(page.messages.map(x => x.id)).toEqual([mid(0), mid(1)])
  })
})

describe('callers', () => {
  const HOME = '/synthetic-home'
  const BOT = 'helperbot'
  const path = threadPath(HOME, BOT, 'main')

  test('readThread (newest N), the page route reader, has-id and since answer from the overlay', async () => {
    const m = memFs()
    m.set(path, bigThread())
    const r = new ThreadReader({ fs: m.fs, chunkBytes: CHUNK })
    await r.overlay(path)
    m.stats.bytes = 0
    const newest = await readThread(HOME, BOT, 'main', 500, r)
    expect(newest.map(x => x.id)).toEqual(oracle(bigThread()).slice(-500).map(x => x.id))
    expect(await threadHasMessage(HOME, BOT, 'main', mid(30_000), r)).toBe(true)
    expect(await threadHasMessage(HOME, BOT, 'main', mid(4), r)).toBe(false) // deleted
    expect(await threadHasMessage(HOME, BOT, 'main', 'nope', r)).toBe(false)
    const since = await readThreadSince(HOME, BOT, 'main', mid(N - 3), 2, r)
    expect(since!.map(x => x.id)).toEqual([mid(N - 5), mid(N - 4), mid(N - 3), mid(N - 2), mid(N - 1)])
    expect(await readThreadSince(HOME, BOT, 'main', 'nope', 0, r)).toBeNull()
    const page = await readThreadPage(HOME, BOT, 'main', { limit: 20, reader: r })
    expect(page.messages).toHaveLength(20)
    expect(page.cursor).toBeDefined()
    // Newest 500 + a page + a few lookups: a few chunks, never the 50 MB.
    expect(m.stats.bytes).toBeLessThan(8 * CHUNK)
  }, 60_000)

  test('waitForReply reads only the bytes appended since its last look', async () => {
    const m = memFs()
    m.set(path, bigThread())
    const r = new ThreadReader({ fs: m.fs, chunkBytes: CHUNK })
    await r.overlay(path)
    const anchor = mid(N - 1)
    const asked = msg(N + 1, 200).replace(/"direction":"out"/, '"direction":"in"').replace(mid(N + 1), 'ask1')
    m.append(path, `${asked}\n`)
    const marks: number[] = []
    let polls = 0
    const reply = JSON.stringify({ direction: 'out', text: 'here you go', ts: '2026-01-05T00:00:00.000Z', id: 'ans1' })
    const filler = JSON.stringify({ kind: 'reaction', target: 'ask1', emoji: '👍', by: 'bot', ts: 'x', text: '' })
    m.stats.bytes = 0
    const out = await waitForReply(HOME, BOT, 'main', {
      after: 'ask1', waitMs: 10_000, pollMs: 50, reader: r,
      now: () => polls * 400,
      sleep: async () => {
        marks.push(m.stats.bytes)
        polls++
        if (polls === 2) m.append(path, `${filler}\n`)
        if (polls === 4) m.append(path, `${reply}\n`)
      },
    })
    expect(anchor).toBeDefined()
    expect(out.at(-1)!.id).toBe('ans1')
    // Between one look and the next, only what was appended was read (and nothing when nothing was).
    expect(marks[1]! - marks[0]!).toBe(0)
    expect(marks[2]! - marks[1]!).toBeLessThanOrEqual(Buffer.byteLength(filler) + 1 + 4096)
    expect(marks[3]! - marks[2]!).toBe(0)
  }, 60_000)
})

describe('review findings (SYA-455 slice 1)', () => {
  const HOME = '/synthetic-home'
  const BOT = 'helperbot'
  const path = threadPath(HOME, BOT, 'main')
  const line = (id: string, direction: 'in' | 'out', n: number, extra: Record<string, unknown> = {}) =>
    JSON.stringify({ direction, text: `t ${id}`, ts: new Date(1_700_000_000_000 + n * 1000).toISOString(), id, ...extra })
  const lines = (...l: string[]) => `${l.join('\n')}\n`

  test('an older page keeps the reply receipt of its last message, though the reply is past the page edge', async () => {
    const m = memFs()
    m.set(path, lines(line('m0', 'in', 0), line('m1', 'out', 1), line('m2', 'in', 2), line('m3', 'out', 3)))
    const r = new ThreadReader({ fs: m.fs, chunkBytes: 64 })
    const page = await readThreadPage(HOME, BOT, 'main', { before: 'm3', limit: 1, reader: r })
    expect(page.messages.map(x => x.id)).toEqual(['m2'])
    expect(page.messages[0]!.receipt).toEqual({ started: new Date(1_700_000_000_000 + 3000).toISOString(), via: 'reply' })
  })

  test('a repeated message id keeps its first place: paging reaches the older messages, before= anchors on the first copy', async () => {
    const m = memFs()
    m.set(FILE, lines(line('dup', 'in', 0), line('m1', 'out', 1), line('m2', 'in', 2), line('m3', 'out', 3), line('m4', 'in', 4), line('m5', 'out', 5), line('dup', 'in', 6)))
    const r = new ThreadReader({ fs: m.fs, chunkBytes: 64 })
    const seen: string[] = []
    let cursor: string | undefined
    for (let i = 0; i < 10; i++) {
      const p = await r.page<ChatMessage>(FILE, { limit: 2, cursor })
      seen.unshift(...p.messages.map(x => x.id))
      if (!p.hasMore) break
      cursor = p.cursor
    }
    expect(seen).toEqual(oracle(lines(line('dup', 'in', 0), line('m1', 'out', 1), line('m2', 'in', 2), line('m3', 'out', 3), line('m4', 'in', 4), line('m5', 'out', 5), line('dup', 'in', 6))).map(x => x.id))
    expect(seen).toContain('m1')
    expect((await r.page<ChatMessage>(FILE, { limit: 5, before: 'dup' })).messages).toEqual([])
  })

  test('waitForReply starts again when the file is replaced by a larger rewrite whose reply lies before the old end', async () => {
    const m = memFs()
    m.set(path, lines(line('a0', 'out', 0), line('ask', 'in', 1), line('pad0', 'in', 2, { text: 'y'.repeat(300) })))
    const r = new ThreadReader({ fs: m.fs, chunkBytes: 64 })
    let polls = 0
    const out = await waitForReply(HOME, BOT, 'main', {
      after: 'ask', waitMs: 10_000, pollMs: 50, reader: r,
      now: () => polls * 400,
      sleep: async () => {
        polls++
        if (polls === 1) m.set(path, lines(line('a0', 'out', 0), line('ask', 'in', 1), line('ans', 'out', 2), line('pad', 'out', 3, { text: 'x'.repeat(900) })), true)
      },
    })
    expect(out.map(x => x.id)).toContain('ans')
    expect(polls).toBeLessThan(5)
  })

  test('a final complete line without a newline is shown and found; a half-written one stays hidden', async () => {
    const m = memFs()
    const full = lines(line('m0', 'in', 0), line('m1', 'out', 1)) + line('m2', 'in', 2)
    m.set(path, full)
    const r = new ThreadReader({ fs: m.fs, chunkBytes: 64 })
    expect((await readThread(HOME, BOT, 'main', 500, r)).map(x => x.id)).toEqual(['m0', 'm1', 'm2'])
    expect(await threadHasMessage(HOME, BOT, 'main', 'm2', r)).toBe(true)
    expect((await readThreadSince(HOME, BOT, 'main', 'm2', 0, r))!.map(x => x.id)).toEqual(['m2'])
    expect((await r.page<ChatMessage>(path, { before: 'm2', limit: 5 })).messages.map(x => x.id)).toEqual(['m0', 'm1'])
    m.set(path, `${lines(line('m0', 'in', 0), line('m1', 'out', 1))}{"direction":"in","text":"half`)
    expect((await readThread(HOME, BOT, 'main', 500, new ThreadReader({ fs: m.fs, chunkBytes: 64 }))).map(x => x.id)).toEqual(['m0', 'm1'])
  })

  test('a delete line that comes before its message still hides it', async () => {
    const m = memFs()
    m.set(path, lines(JSON.stringify({ kind: 'delete', target: 'm1', ts: '2026-01-03T00:00:00.000Z', text: '' }), line('m0', 'out', 0), line('m1', 'in', 1), line('m2', 'out', 2)))
    const r = new ThreadReader({ fs: m.fs, chunkBytes: 64 })
    expect(await threadHasMessage(HOME, BOT, 'main', 'm1', r)).toBe(false)
    expect((await readThread(HOME, BOT, 'main', 500, r)).map(x => x.id)).toEqual(['m0', 'm2'])
  })
})
