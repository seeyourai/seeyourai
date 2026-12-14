// SYA-455 slice 7: the history index (<home>/index/history.db). It is a rebuildable copy of where
// messages lie in the thread files; the files stay the truth. Temp homes and invented data only.

import { afterAll, describe, expect, test } from 'bun:test'
import { appendFileSync, chmodSync, existsSync, mkdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Database } from 'bun:sqlite'
import { appendReaction, listThreads, readThread, readThreadPage, threadHasMessage, threadPath } from '../src/commands/chat.ts'
import { describeSource, HistoryIndex, indexPathOf } from '../src/lib/channels/history-index.ts'
import { ThreadReader } from '../src/lib/channels/thread-read.ts'
import { MAX_LINE_BYTES, nodeTranscriptFs, type TranscriptFs } from '../src/lib/claude/transcript-cache.ts'
import { createBackup } from '../src/lib/system/backup.ts'
import { threadSources } from '../src/cli/index-cli.ts'
import { mkdtempSync } from './tmp.ts'

const BOT = 'helperbot'
const homes: string[] = []
afterAll(() => { for (const h of homes) rmSync(h, { recursive: true, force: true }) })

function newHome(): string {
  const home = mkdtempSync(join(tmpdir(), 'history-index-'))
  homes.push(home)
  mkdirSync(join(home, 'channels', BOT, 'web', 'threads'), { recursive: true })
  return home
}
const mid = (i: number) => `m${String(i).padStart(5, '0')}`
const line = (i: number, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ direction: i % 2 ? 'out' : 'in', text: `hello ${i} from demo-host ${'x'.repeat(200)}`, ts: new Date(1_700_000_000_000 + i * 1000).toISOString(), id: mid(i), ...extra })
const react = (target: string) => JSON.stringify({ kind: 'reaction', target, emoji: '👍', by: 'human', ts: '2026-01-01T00:00:00.000Z', on: true })
const del = (target: string) => JSON.stringify({ kind: 'delete', target, ts: '2026-01-01T00:00:00.000Z' })

function fixture(home: string, id: string, n: number): string {
  const file = threadPath(home, BOT, id)
  const lines: string[] = []
  for (let i = 0; i < n; i++) lines.push(line(i))
  lines.push(react(mid(3)), del(mid(2)))
  writeFileSync(file, `${lines.join('\n')}\n`)
  return file
}

function counting(): { fs: TranscriptFs; counter: { bytes: number } } {
  const counter = { bytes: 0 }
  const fs: TranscriptFs = {
    stat: p => nodeTranscriptFs.stat(p),
    list: nodeTranscriptFs.list,
    open: async p => {
      const h = await nodeTranscriptFs.open(p)
      return { read: async (b, at) => { const n = await h.read(b, at); counter.bytes += n; return n }, close: () => h.close() }
    },
  }
  return { fs, counter }
}

/** What the readers answer for a thread: the same calls whatever the index is doing. */
async function answers(home: string, id: string, reader: ThreadReader) {
  return JSON.stringify([
    await readThread(home, BOT, id, 0, reader),
    await readThreadPage(home, BOT, id, { limit: 5, reader }),
    await listThreads(home, BOT, reader),
    await threadHasMessage(home, BOT, id, mid(1), reader),
    await threadHasMessage(home, BOT, id, mid(2), reader), // deleted by the person
    await threadHasMessage(home, BOT, id, 'nope', reader),
  ])
}

const withIndex = (home: string, fs?: TranscriptFs) => {
  const index = new HistoryIndex(home, { throttleMs: 0, ...(fs ? { fs } : {}) })
  const reader = new ThreadReader({ ...(fs ? { fs } : {}) })
  reader.useIndex(index)
  return { index, reader }
}

describe('the index seeds a cold reader', () => {
  test('after a restart the thread is not read again, and the answers are the same', async () => {
    const home = newHome()
    const file = fixture(home, 't1', 400)
    const baseline = await answers(home, 't1', new ThreadReader())

    const first = withIndex(home)
    expect(await answers(home, 't1', first.reader)).toBe(baseline)
    await first.index.idle()
    expect(existsSync(indexPathOf(home))).toBe(true)
    first.index.close()

    // A new process: new reader, new index object, same database.
    const c = counting()
    const second = withIndex(home, c.fs)
    await second.reader.overlay(file)
    expect(c.counter.bytes).toBeLessThan(statSync(file).size / 4)
    expect(await answers(home, 't1', second.reader)).toBe(baseline)
    second.index.close()
  })

  test('the thread row and the messages are in the database', async () => {
    const home = newHome()
    fixture(home, 't1', 10)
    const { index, reader } = withIndex(home)
    await reader.overlay(threadPath(home, BOT, 't1'))
    await index.idle()
    index.close()
    const db = new Database(indexPathOf(home), { readonly: true })
    expect((db.query('SELECT count(*) n FROM messages').get() as { n: number }).n).toBe(10)
    expect(db.query('SELECT agent, channel, conv, count FROM threads').get()).toEqual({ agent: BOT, channel: 'web', conv: 't1', count: 9 }) // m00002 is deleted
    expect((db.query('SELECT value FROM meta WHERE key = ?').get('schema_version') as { value: string }).value).toBe('2')
    db.close()
  })
})

describe('the database can go away', () => {
  test('deleted in the middle of use: every answer stays the same', async () => {
    const home = newHome()
    fixture(home, 't1', 300)
    const baseline = await answers(home, 't1', new ThreadReader())
    const a = withIndex(home)
    expect(await answers(home, 't1', a.reader)).toBe(baseline)
    await a.index.idle()
    for (const s of ['', '-wal', '-shm']) rmSync(indexPathOf(home) + s, { force: true })
    expect(await answers(home, 't1', a.reader)).toBe(baseline) // same reader, database gone
    const b = withIndex(home) // a new reader and index with no database
    expect(await answers(home, 't1', b.reader)).toBe(baseline)
    await b.index.idle()
    expect(existsSync(indexPathOf(home))).toBe(true) // made again
    a.index.close(); b.index.close()
  })

  test('a database that cannot be opened (garbage) is no reason to fail', async () => {
    const home = newHome()
    fixture(home, 't1', 50)
    const baseline = await answers(home, 't1', new ThreadReader())
    mkdirSync(join(home, 'index'), { recursive: true })
    writeFileSync(indexPathOf(home), 'this is not a database'.repeat(200))
    const { index, reader } = withIndex(home)
    expect(await answers(home, 't1', reader)).toBe(baseline)
    await index.idle()
    index.close()
  })

  test('with no index at all the reader is as it was', async () => {
    const home = newHome()
    fixture(home, 't1', 50)
    const reader = new ThreadReader()
    const out = await answers(home, 't1', reader)
    expect(JSON.parse(out)[0]).toHaveLength(49) // 50 messages, one deleted by the person
    expect(existsSync(join(home, 'index'))).toBe(false)
  })
})

describe('a file that is not the one that was indexed', () => {
  test('replaced by another with the same size (new inode) is indexed again', async () => {
    const home = newHome()
    const file = fixture(home, 't1', 100)
    const a = withIndex(home)
    await a.reader.overlay(file)
    await a.index.idle()
    a.index.close()

    // Same size, different ids, a different file.
    const body = Array.from({ length: 100 }, (_, i) => line(i, { id: `r${String(i).padStart(5, '0')}` })).join('\n') + '\n' + react('r00003') + '\n' + del('r00002') + '\n'
    const size = statSync(file).size
    expect(Buffer.byteLength(body)).toBe(size)
    writeFileSync(`${file}.new`, body)
    renameSync(`${file}.new`, file)

    const baseline = JSON.stringify(await readThread(home, BOT, 't1', 0, new ThreadReader()))
    const b = withIndex(home)
    expect(JSON.stringify(await readThread(home, BOT, 't1', 0, b.reader))).toBe(baseline)
    expect(await threadHasMessage(home, BOT, 't1', 'r00001', b.reader)).toBe(true)
    expect(await threadHasMessage(home, BOT, 't1', mid(1), b.reader)).toBe(false)
    await b.index.idle()
    b.index.close()
    const db = new Database(indexPathOf(home), { readonly: true })
    const ids = (db.query('SELECT id FROM messages WHERE path = ?').all(file) as { id: string }[]).map(r => r.id)
    expect(ids).toHaveLength(100)
    expect(ids.every(i => i.startsWith('r'))).toBe(true)
    expect((db.query('SELECT ino FROM sources WHERE path = ?').get(file) as { ino: number }).ino).toBe(statSync(file).ino)
    db.close()
  })

  test('rewritten in place (same inode, same size, other bytes) is not trusted', async () => {
    const home = newHome()
    const file = fixture(home, 't1', 60)
    const a = withIndex(home)
    await a.reader.overlay(file)
    await a.index.idle()
    a.index.close()
    const text = (await Bun.file(file).text()).replaceAll('m000', 'q000')
    writeFileSync(file, text) // truncates and writes the same inode
    const baseline = JSON.stringify(await readThread(home, BOT, 't1', 0, new ThreadReader()))
    const b = withIndex(home)
    expect(JSON.stringify(await readThread(home, BOT, 't1', 0, b.reader))).toBe(baseline)
    expect(await threadHasMessage(home, BOT, 't1', 'q00005', b.reader)).toBe(true)
    b.index.close()
  })
})

describe('the write rule: an index that is behind never says "not found"', () => {
  test('a message and a reaction target added after the index stopped are found', async () => {
    const home = newHome()
    const file = fixture(home, 't1', 40)
    const a = withIndex(home)
    await a.reader.overlay(file)
    await a.index.idle()
    a.index.close()
    appendFileSync(file, `${line(500)}\n${line(501)}\n`) // the index has not seen these
    const b = withIndex(home)
    expect(await threadHasMessage(home, BOT, 't1', mid(500), b.reader)).toBe(true)
    const r = await appendReaction(home, BOT, 't1', { target: mid(501), emoji: '👍', by: 'human' }, b.reader)
    expect(r.on).toBe(true)
    expect(r.reactions.length).toBe(1)
    await expect(appendReaction(home, BOT, 't1', { target: 'nope', emoji: '👍', by: 'human' }, b.reader)).rejects.toThrow(/no message/)
    b.index.close()
  })

  test('an index that lies about a message it holds (a damaged row) cannot hide one the file has', async () => {
    const home = newHome()
    const file = fixture(home, 't1', 40)
    const a = withIndex(home)
    await a.reader.overlay(file)
    await a.index.idle()
    a.index.close()
    appendFileSync(file, `${line(700)}\n`)
    const b = withIndex(home)
    expect(await b.reader.lookup(file, mid(700))).not.toBeNull()
    expect(await b.reader.has(file, mid(700))).toBe(true)
    b.index.close()
  })
})

describe('rebuild and check', () => {
  test('rebuild reads every thread, archives first; check finds no difference; a damaged row is a difference', async () => {
    const home = newHome()
    const live = fixture(home, 't1', 30)
    fixture(home, 't2', 12)
    const archive = join(home, 'channels', BOT, 'web', 'threads', 't1.archive')
    mkdirSync(archive)
    writeFileSync(join(archive, '2026-10.jsonl'), Array.from({ length: 5 }, (_, i) => line(i, { id: `old${i}` })).join('\n') + '\n')
    const files = threadSources(home)
    expect(files).toHaveLength(3)
    expect(files[0]).toBe(join(archive, '2026-10.jsonl')) // the archive of t1 comes before its live file

    const index = new HistoryIndex(home, { throttleMs: 0 })
    const seen: string[] = []
    const r = await index.rebuild(files, f => seen.push(f))
    expect(seen[0]).toBe(join(archive, '2026-10.jsonl'))
    expect(r).toEqual({ sources: 3, indexed: 3, failed: [], messages: 30 + 12 + 5 })

    const ok = await index.check(files)
    expect(ok.problems).toEqual([])
    expect(ok.stale).toEqual([])
    expect(ok.sources).toBe(3)

    // Grown since: not an error.
    appendFileSync(live, `${line(900)}\n`)
    const grown = await index.check(files)
    expect(grown.problems).toEqual([])
    expect(grown.behind).toEqual([live])

    // Damaged: an offset that points at another line, and a missing row.
    const db = new Database(indexPathOf(home))
    db.query('UPDATE messages SET off = off + 1 WHERE id = ? AND path = ?').run(mid(0), live)
    db.query('DELETE FROM messages WHERE id = ?').run(mid(7))
    db.close()
    const bad = await index.check(files)
    expect(bad.problems.length).toBeGreaterThan(0)
    expect(bad.problems.join('\n')).toContain(live)

    // A rebuild makes it right again.
    await index.rebuild(files)
    expect((await index.check(files)).problems).toEqual([])
    index.close()
  })
})

describe('backups leave the index out', () => {
  test('index/history.db is skipped with its reason', async () => {
    const home = newHome()
    fixture(home, 't1', 5)
    const { index, reader } = withIndex(home)
    await reader.overlay(threadPath(home, BOT, 't1'))
    await index.idle()
    index.close()
    const out = mkdtempSync(join(tmpdir(), 'history-index-out-'))
    homes.push(out)
    const { manifest } = await createBackup({ home, outDir: out, version: '2026.1.1' })
    expect(manifest.files.some(f => f.path.includes('history.db'))).toBe(false)
    expect(manifest.files.some(f => f.path.includes('index/'))).toBe(false)
    expect(manifest.skipped.some(s => s.path === 'index' && /rebuild/.test(s.reason))).toBe(true)
    expect(manifest.files.some(f => f.path.endsWith('t1.jsonl'))).toBe(true) // the thread itself is kept
  })
})

describe('a locked database never stalls the caller', () => {
  /** A second connection that holds the write lock of the index database. */
  function lockWriter(home: string): Database {
    mkdirSync(join(home, 'index'), { recursive: true })
    const other = new Database(indexPathOf(home), { create: true })
    other.exec('PRAGMA journal_mode = WAL')
    other.exec('BEGIN IMMEDIATE')
    return other
  }

  test('seed on a database being created by another process is "no seed", quickly', async () => {
    const home = newHome()
    const file = fixture(home, 't1', 20)
    const other = lockWriter(home)
    const index = new HistoryIndex(home, { throttleMs: 0 })
    const t0 = performance.now()
    expect(await index.seed(file)).toBeNull()
    expect(performance.now() - t0).toBeLessThan(200)
    other.exec('ROLLBACK')
    other.close()
    index.close()
  })

  test('catchUp skips when the write lock is held, does not throw, and indexes on a later try', async () => {
    const home = newHome()
    const file = fixture(home, 't1', 20)
    const index = new HistoryIndex(home, { throttleMs: 0 })
    await index.catchUp(file)
    appendFileSync(file, `${line(500)}\n`)
    const other = lockWriter(home)
    const t0 = performance.now()
    await index.catchUp(file)
    expect(performance.now() - t0).toBeLessThan(200)
    other.exec('ROLLBACK')
    other.close()
    await index.catchUp(file)
    const seed = await index.seed(file)
    expect(seed?.overlay.offs.has(mid(500))).toBe(true)
    index.close()
  })
})

describe('a rebuild leaves the database file in place', () => {
  test('a reader open across a rebuild sees the rebuilt data or no seed, never stale rows', async () => {
    const home = newHome()
    const t1 = fixture(home, 't1', 20)
    const t2 = fixture(home, 't2', 10)
    const reader = new HistoryIndex(home, { throttleMs: 0 })
    await reader.catchUp(t1)
    await reader.catchUp(t2)
    expect(await reader.seed(t1)).not.toBeNull()
    const inode = statSync(indexPathOf(home)).ino

    // The rebuild (another process in real life) knows only t2: t1 must not be answered from old rows.
    const rebuilder = new HistoryIndex(home, { throttleMs: 0, busyMs: 3000 })
    await rebuilder.rebuild([t2])
    rebuilder.close()

    expect(statSync(indexPathOf(home)).ino).toBe(inode)
    expect(await reader.seed(t1)).toBeNull()
    const s2 = await reader.seed(t2)
    expect(s2?.overlay.offs.size).toBe(10)
    reader.close()
  })
})

describe('a broken database file', () => {
  test('garbage becomes a working empty index on the next open, not a 30 second wait', async () => {
    const home = newHome()
    const file = fixture(home, 't1', 20)
    mkdirSync(join(home, 'index'), { recursive: true })
    writeFileSync(indexPathOf(home), 'this is not a database'.repeat(200))
    const index = new HistoryIndex(home, { throttleMs: 0 })
    expect(await index.seed(file)).toBeNull()
    await index.catchUp(file)
    const seed = await index.seed(file)
    expect(seed?.overlay.offs.size).toBe(20)
    index.close()
    const db = new Database(indexPathOf(home), { readonly: true })
    expect((db.query('SELECT count(*) AS n FROM messages').get() as { n: number }).n).toBe(20)
    db.close()
  })
})

describe('who a thread file belongs to', () => {
  test('both layouts: channels/<agent>/<channel>/threads and <bot folder>/history/web', () => {
    expect(describeSource('/h/channels/helperbot/web/threads/t1.jsonl')).toEqual({ agent: 'helperbot', channel: 'web', conv: 't1', immutable: false })
    expect(describeSource('/h/channels/helperbot/web/threads/t1.archive/2026-10.jsonl')).toEqual({ agent: 'helperbot', channel: 'web', conv: 't1', immutable: true })
    expect(describeSource('/repos/helperbot/history/web/t1.jsonl')).toEqual({ agent: 'helperbot', channel: 'web', conv: 't1', immutable: false })
    expect(describeSource('/repos/helperbot/history/web/t1.archive/2026-10.jsonl')).toEqual({ agent: 'helperbot', channel: 'web', conv: 't1', immutable: true })
  })

  test('threads of two bots in the repo layout stay apart, and a delete in one does not hide a message in the other', async () => {
    const home = newHome()
    const root = mkdtempSync(join(tmpdir(), 'history-repos-'))
    homes.push(root)
    const a = join(root, 'helperbot', 'history', 'web')
    const b = join(root, 'otherbot', 'history', 'web')
    mkdirSync(a, { recursive: true })
    mkdirSync(b, { recursive: true })
    writeFileSync(join(a, 't1.jsonl'), `${line(0)}\n${line(1)}\n`)
    writeFileSync(join(b, 't1.jsonl'), `${line(0)}\n${line(1)}\n${del(mid(0))}\n`)
    const index = new HistoryIndex(home, { throttleMs: 0 })
    await index.rebuild([join(a, 't1.jsonl'), join(b, 't1.jsonl')])
    index.close()
    const db = new Database(indexPathOf(home), { readonly: true })
    const rows = db.query('SELECT agent, channel, conv, count FROM threads ORDER BY agent').all()
    db.close()
    expect(rows).toEqual([
      { agent: 'helperbot', channel: 'web', conv: 't1', count: 2 },
      { agent: 'otherbot', channel: 'web', conv: 't1', count: 1 },
    ])
  })
})

describe('a line over the limit', () => {
  test('is skipped like the transcript cache skips it, across chunk sizes; the lines around it are indexed', async () => {
    expect(MAX_LINE_BYTES).toBe(32 * 1024 * 1024)
    for (const chunkBytes of [64, 1000, 1 << 20]) {
      const home = newHome()
      const file = threadPath(home, BOT, 'big')
      const huge = line(5, { id: 'huge', text: 'y'.repeat(5000) })
      writeFileSync(file, `${line(0)}\n${line(1)}\n${huge}\n${line(2)}\n${line(3)}\n`)
      const index = new HistoryIndex(home, { throttleMs: 0, chunkBytes, maxLineBytes: 2000 })
      await index.rebuild([file])
      index.close()
      const db = new Database(indexPathOf(home), { readonly: true })
      const ids = (db.query('SELECT id FROM messages ORDER BY off').all() as { id: string }[]).map(r => r.id)
      const done = (db.query('SELECT indexed_to FROM sources').get() as { indexed_to: number }).indexed_to
      db.close()
      expect(ids).toEqual([mid(0), mid(1), mid(2), mid(3)])
      expect(done).toBe(statSync(file).size)
    }
  })
})

describe('a rebuild that fails in part says so', () => {
  test('a file that cannot be read is counted as failed, the others as indexed', async () => {
    const home = newHome()
    const ok = fixture(home, 't1', 5)
    const gone = join(home, 'channels', BOT, 'web', 'threads', 'gone.jsonl')
    const index = new HistoryIndex(home, { throttleMs: 0 })
    const r = await index.rebuild([ok, gone])
    index.close()
    expect(r.sources).toBe(2)
    expect(r.indexed).toBe(1)
    expect(r.failed).toEqual([gone])
    expect(r.messages).toBe(5)
  })
})

describe('one unreadable file does not stop the others', () => {
  const asRoot = typeof process.getuid === 'function' && process.getuid() === 0
  const unreadable = (home: string): string => {
    const bad = fixture(home, 'bad', 3)
    chmodSync(bad, 0o000)
    return bad
  }

  test.skipIf(asRoot)('rebuild with an unreadable file finishes: failed=1, indexed=1, no throw', async () => {
    const home = newHome()
    const bad = unreadable(home)
    const ok = fixture(home, 't1', 5)
    const index = new HistoryIndex(home, { throttleMs: 0 })
    try {
      const r = await index.rebuild([bad, ok])
      expect(r.failed).toEqual([bad])
      expect(r.indexed).toBe(1)
      expect(r.messages).toBe(5)
    } finally { index.close(); chmodSync(bad, 0o600) }
  })

  test.skipIf(asRoot)('a bad file does not close the database: another file is indexed in the same pass', async () => {
    const home = newHome()
    const bad = unreadable(home)
    const ok = fixture(home, 't1', 5)
    const index = new HistoryIndex(home, { throttleMs: 0 })
    try {
      await Promise.allSettled([index.catchUp(bad), index.catchUp(ok)])
      await index.idle()
      const db = new Database(index.path, { readonly: true })
      const n = (db.query('SELECT count(*) AS n FROM messages WHERE path = ?').get(ok) as { n: number }).n
      db.close()
      expect(n).toBe(5)
    } finally { index.close(); chmodSync(bad, 0o600) }
  })
})
