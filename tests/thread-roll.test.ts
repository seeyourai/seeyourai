// A web thread's live file rolls into a monthly archive on the first append of a
// new month (src/lib/channels/thread-roll.ts). No line may be lost, repeated or reordered, whoever
// writes and whenever a writer dies. Clocks are injected (months in 2031, so the real clock and the
// files' real mtimes are always in an earlier month); nothing here sleeps.

import { describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtempSync } from './tmp'
import {
  appendReaction, appendThreadLine, chatDir, deleteMessage, editMessage, findThreadMessage, listThreads, readThread,
  readThreadPage, readThreadSince, threadPath, ReactionError, type ChatMessage,
} from '../src/commands/chat.ts'
import { appendThreadChunk, computeSegmentMeta, rollIfDue, rollingEnabled, ROLL_THREADS, threadsLockPath } from '../src/lib/channels/thread-roll.ts'
import { archiveFilesSync, readSegmentMeta } from '../src/lib/core/segments.ts'
import { commitCursor, cursorFor, emptyState, newInbound, realIo, remember, type InboundState, type Io } from '../channels/web/inbound.ts'
import { HistoryIndex } from '../src/lib/channels/history-index.ts'
import { ThreadReader } from '../src/lib/channels/thread-read.ts'
import { nodeTranscriptFs } from '../src/lib/claude/transcript-cache.ts'
import { foldThread } from '../src/lib/channels/chat-reactions.ts'
import { writeWebStore } from '../src/lib/bot/history.ts'

const BOT = 'helperbot'
const OLD = '2031-01'
const LAST_OLD = '2031-01-31T23:59:59.000Z'
const FIRST_NEW = '2031-02-01T00:00:01.000Z'
const NEXT = '2031-03-01T00:00:01.000Z'
const at = (iso: string) => () => new Date(iso)
const quiet = () => {}
// No check for older thread writers (lib/channels/thread-writers.ts): its own tests are in thread-writers.test.ts.
const noGate = () => null

function newHome(): string {
  const home = mkdtempSync(join(tmpdir(), 'thread-roll-'))
  mkdirSync(join(home, 'channels', BOT, 'web', 'threads'), { recursive: true })
  return home
}

const oldId = (i: number) => `old${String(i).padStart(4, '0')}`
/** Message i of the old month: the person's on even i, the agent's on odd. */
const oldLine = (i: number) => JSON.stringify({ direction: i % 2 ? 'out' : 'in', text: `old message ${i}`, ts: `${OLD}-${String(1 + (i % 28)).padStart(2, '0')}T10:00:00.000Z`, id: oldId(i) })

/** A thread with `n` messages of January 2031; returns its live file and its bytes. */
function seed(home: string, thread: string, n: number): { live: string; text: string } {
  const live = threadPath(home, BOT, thread)
  const text = Array.from({ length: n }, (_, i) => oldLine(i)).join('\n') + '\n'
  writeFileSync(live, text)
  return { live, text }
}

const line = (id: string, ts: string, extra: object = {}) => ({ direction: 'in' as const, text: `message ${id}`, ts, id, ...extra })
const sha = (s: string | Buffer) => createHash('sha256').update(s).digest('hex')
const parsed = (file: string): Record<string, unknown>[] => (existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(l => l.trim()).map(l => JSON.parse(l)) : [])
/** Every line of the thread, archives (in name order) then the live file. */
const allLines = (live: string) => [...archiveFilesSync(live), live].flatMap(parsed)

describe('the roll', () => {
  test('the first append of a new month renames the live file (same inode, same bytes) into its archive; the line starts a new live file', async () => {
    const home = newHome()
    const { live, text } = seed(home, 'main', 40)
    const ino = statSync(live).ino
    const before = (await listThreads(home, BOT)).find(t => t.id === 'main')!

    // Still January: no roll.
    await appendThreadLine(home, BOT, 'main', line('jan-last', LAST_OLD), { enabled: true, gate: noGate, now: at(LAST_OLD), log: quiet })
    expect(existsSync(join(home, 'channels', BOT, 'web', 'threads', 'main.archive'))).toBe(false)
    const jan = readFileSync(live, 'utf8')
    expect(jan).toBe(text + JSON.stringify(line('jan-last', LAST_OLD)) + '\n')

    await appendThreadLine(home, BOT, 'main', line('feb-first', FIRST_NEW), { enabled: true, gate: noGate, now: at(FIRST_NEW), log: quiet })
    const archive = join(home, 'channels', BOT, 'web', 'threads', 'main.archive', `${OLD}.jsonl`)
    expect(archiveFilesSync(live)).toEqual([archive])
    expect(statSync(archive).ino).toBe(ino) // renamed, never copied
    expect(readFileSync(archive, 'utf8')).toBe(jan)
    expect(parsed(live).map(l => l.id)).toEqual(['feb-first'])

    // The meta file describes the archive exactly, and says what the thread list says of it.
    const meta = readSegmentMeta(archive)!
    expect(meta).not.toBeNull()
    expect(meta.bytes).toBe(Buffer.byteLength(jan))
    expect(meta.sha256).toBe(sha(jan))
    expect(meta.messages).toBe(before.count + 1)
    expect(meta.title).toBe(before.title)
    expect(meta.firstTs).toBe(`${OLD}-01T10:00:00.000Z`)
    expect(meta.lastTs).toBe(LAST_OLD)

    // One history: every message once, in order, and the thread list counts the same.
    expect((await readThread(home, BOT, 'main', 0)).map(m => m.id)).toEqual([...Array.from({ length: 40 }, (_, i) => oldId(i)), 'jan-last', 'feb-first'])
    const after = (await listThreads(home, BOT)).find(t => t.id === 'main')!
    expect(after).toEqual({ id: 'main', title: before.title, lastTs: FIRST_NEW, count: before.count + 2 })

    // Later appends of the same month do not roll again.
    await appendThreadLine(home, BOT, 'main', line('feb-second', FIRST_NEW), { enabled: true, gate: noGate, now: at(FIRST_NEW), log: quiet })
    expect(archiveFilesSync(live)).toHaveLength(1)
    expect(parsed(live).map(l => l.id)).toEqual(['feb-first', 'feb-second'])
  })

  test('a big old file of many months becomes ONE archive, named for the month of its last line', async () => {
    const home = newHome()
    const live = threadPath(home, BOT, 'legacy')
    const lines: string[] = []
    for (let m = 1; m <= 12; m++) for (let d = 1; d <= 20; d++) lines.push(JSON.stringify({ direction: 'in', text: `x${m}-${d}`, ts: `2030-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}T00:00:00.000Z`, id: `l${m}-${d}` }))
    const text = lines.join('\n') + '\n'
    writeFileSync(live, text)
    await appendThreadLine(home, BOT, 'legacy', line('now', FIRST_NEW), { enabled: true, gate: noGate, now: at(FIRST_NEW), log: quiet })
    const archives = archiveFilesSync(live)
    expect(archives.map(a => a.split('/').at(-1))).toEqual(['2030-12.jsonl'])
    expect(readFileSync(archives[0]!, 'utf8')).toBe(text)
    expect(readSegmentMeta(archives[0]!)!.messages).toBe(240)
  })

  test('switched off (the default for now), nothing ever rolls; the switch reads on and off', async () => {
    expect(ROLL_THREADS).toBe(false)
    expect(rollingEnabled({})).toBe(false)
    expect(rollingEnabled({ SEEYOURAI_ROLL_THREADS: 'on' })).toBe(true)
    expect(rollingEnabled({ SEEYOURAI_ROLL_THREADS: 'off' })).toBe(false)
    const home = newHome()
    const { live, text } = seed(home, 'main', 5)
    await appendThreadLine(home, BOT, 'main', line('feb', FIRST_NEW), { enabled: false, now: at(FIRST_NEW), log: quiet })
    expect(archiveFilesSync(live)).toEqual([])
    expect(readFileSync(live, 'utf8')).toBe(text + JSON.stringify(line('feb', FIRST_NEW)) + '\n')
  })

  test('without the threads lock (held elsewhere too long, or it cannot be opened) the line is appended and nothing rolls', async () => {
    const home = newHome()
    const { live, text } = seed(home, 'main', 5)
    const logs: string[] = []
    let t = 0
    const write = (id: string) => () => writeFileSync(live, JSON.stringify(line(id, FIRST_NEW)) + '\n', { flag: 'a' })
    const busy = await appendThreadChunk(live, write('a'), {
      lockPath: threadsLockPath(chatDir(home, BOT)), enabled: true, gate: noGate, now: at(FIRST_NEW), log: s => logs.push(s),
      tryLock: () => null, waitMs: 100, clock: () => (t += 60), sleep: async () => {},
    })
    expect(busy.archive).toBeUndefined()
    const broken = await appendThreadChunk(live, write('b'), {
      lockPath: threadsLockPath(chatDir(home, BOT)), enabled: true, gate: noGate, now: at(FIRST_NEW), log: s => logs.push(s),
      tryLock: () => { throw new Error('read-only') },
    })
    expect(broken.archive).toBeUndefined()
    expect(archiveFilesSync(live)).toEqual([])
    expect(parsed(live).map(l => l.id)).toEqual([...Array.from({ length: 5 }, (_, i) => oldId(i)), 'a', 'b'])
    expect(readFileSync(live, 'utf8').startsWith(text)).toBe(true)
    expect(logs.some(l => l.includes('still held'))).toBe(true)
    expect(logs.some(l => l.includes('could not be opened'))).toBe(true)
  })

  test('on any doubt it does not roll', () => {
    const cases: [string, (live: string, archDir: string) => void][] = [
      ['written this month', live => writeFileSync(live, `${JSON.stringify(line('a', LAST_OLD))}\n`)], // with the real clock: its mtime is this month
      ['the last line is unfinished', live => writeFileSync(live, `${JSON.stringify(line('a', LAST_OLD))}\n{"direction":"in","te`)],
      ['no time on the last lines', live => writeFileSync(live, `${JSON.stringify({ direction: 'in', text: 'x', id: 'a' })}\n`)],
      ['the last line is from the future', live => writeFileSync(live, `${JSON.stringify(line('a', '2031-05-01T00:00:00.000Z'))}\n`)],
      ['the last line is from this month', live => writeFileSync(live, `${JSON.stringify(line('a', FIRST_NEW))}\n`)],
      [`an archive at or after ${OLD} is there already`, (live, arch) => { writeFileSync(live, `${JSON.stringify(line('a', LAST_OLD))}\n`); mkdirSync(arch, { recursive: true }); writeFileSync(join(arch, `${OLD}.jsonl`), '') }],
    ]
    for (const [why, make] of cases) {
      const home = newHome()
      const live = threadPath(home, BOT, 'main')
      const arch = join(home, 'channels', BOT, 'web', 'threads', 'main.archive')
      make(live, arch)
      const before = readFileSync(live, 'utf8')
      // "Written this month": the injected month is the file's real mtime month.
      const now = why === 'written this month' ? () => new Date() : at(FIRST_NEW)
      expect(rollIfDue(live, { enabled: true, gate: noGate, now })).toEqual({ why })
      expect(readFileSync(live, 'utf8')).toBe(before)
    }
    expect(rollIfDue(join(newHome(), 'none.jsonl'), { enabled: true, gate: noGate, now: at(FIRST_NEW) })).toEqual({ why: 'no live file' })
  })
})

// --------------------------------------------------------------------------- two processes

/** The web channel's inbound watcher for one thread, as server.ts runs it (notifyAll). */
function watcher(dir: string, f: string) {
  const state: InboundState = emptyState()
  const delivered: string[] = []
  const tid = f.replace(/\.jsonl$/, '')
  const drain = (io: Io = realIo) => {
    for (let again = true, passes = 0; again && passes < 4; passes++) {
      again = false
      const c = cursorFor(io, dir, f, state)
      if (!c.cursor) break
      const got = newInbound(io, dir, f, c.cursor, state.recent[tid] ?? [], quiet, state.processed[tid])
      if (!got) break
      for (const it of got.items) { delivered.push(it.meta.id!); remember(state, tid, it.key) }
      commitCursor(io, dir, f, state, c.cursor, got, got.end)
      again = got.more === true
    }
  }
  return { drain, delivered, state }
}

const WRITER = join(import.meta.dir, 'fixtures', 'thread-roll-writer.ts')
/** Start writers, wait until each has loaded, then tell them all to go at once. */
async function writers(home: string, thread: string, list: { writer: string; count: number; switchAt: number; crashAt?: string }[]) {
  const ps = list.map(w => Bun.spawn(['bun', WRITER, home, BOT, thread, w.writer, String(w.count), String(w.switchAt), LAST_OLD, FIRST_NEW, ...(w.crashAt ? [w.crashAt] : [])], { stdin: 'pipe', stdout: 'pipe', stderr: 'pipe' }))
  for (const p of ps) {
    const rd = p.stdout.getReader()
    let got = ''
    while (!got.includes('ready')) { const c = await rd.read(); if (c.done) break; got += new TextDecoder().decode(c.value) }
    rd.releaseLock()
  }
  for (const p of ps) { p.stdin.write('go\n'); p.stdin.flush() }
  return ps
}
const yieldOnce = () => new Promise<void>(r => setImmediate(r))

describe('two processes appending while the month turns', () => {
  /** One run: two writers from the same start; every check of loss, repeats and order. Says whether the two really wrote on both sides of the roll. */
  async function run(): Promise<boolean> {
    const home = newHome()
    const { live } = seed(home, 'busy', 30)
    const dir = join(home, 'channels', BOT, 'web', 'threads')
    const w = watcher(dir, 'busy.jsonl')
    w.drain()
    const N = 300
    // Both start at once; each writes half its lines in January, then turns to February: the roll lands mid-stream.
    const [a, b] = await writers(home, 'busy', [{ writer: 'a', count: N, switchAt: N / 2 }, { writer: 'b', count: N, switchAt: N / 2 }])
    let done = false
    const both = Promise.all([a!.exited, b!.exited]).then(codes => { done = true; return codes })
    while (!done) { w.drain(); await yieldOnce() }
    expect(await both).toEqual([0, 0])
    w.drain()

    const archives = archiveFilesSync(live)
    expect(archives).toHaveLength(1)
    const arch = parsed(archives[0]!)
    // The archive is the old file as it was when the first February line came: the seed, then January
    // lines only. The live file starts with that February line (a writer whose clock had not turned
    // yet may still add a January line after it: lines are kept in the order they were written).
    expect(arch.slice(0, 30).map(l => l.id)).toEqual(Array.from({ length: 30 }, (_, i) => oldId(i)))
    expect(arch.every(l => String(l.ts).startsWith(OLD))).toBe(true)
    expect(parsed(live)[0]!.ts).toBe(FIRST_NEW)
    const all = allLines(live)
    const ids = all.map(l => String(l.id))
    expect(new Set(ids).size).toBe(ids.length) // nothing twice
    expect(ids.length).toBe(30 + 2 * N) // nothing lost
    expect(ids.slice(0, 30)).toEqual(Array.from({ length: 30 }, (_, i) => oldId(i)))
    for (const wr of ['a', 'b']) {
      const ns = all.filter(l => l.writer === wr).map(l => l.n as number)
      expect(ns).toEqual(Array.from({ length: N }, (_, i) => i)) // each writer's own order kept
    }
    // The watcher: every "in" line once, in file order, across the roll.
    expect(w.delivered).toEqual(all.filter(l => l.direction === 'in').map(l => String(l.id)))
    expect(readSegmentMeta(archives[0]!)?.bytes).toBe(statSync(archives[0]!).size)
    const writersIn = (lines: Record<string, unknown>[]) => [...new Set(lines.map(l => l.writer).filter(Boolean))].sort().join()
    return writersIn(arch) === 'a,b' && writersIn(parsed(live)) === 'a,b'
  }

  test('no line is lost, repeated or reordered; the inbound watcher delivers each once; one archive holds exactly the old file', async () => {
    // Every run is checked in full. The processes are scheduled by the OS, so a run where one writer got
    // through January before the other began is possible: run again until both wrote on both sides of the roll.
    let overlapped = false
    for (let i = 0; i < 6 && !overlapped; i++) overlapped = await run()
    expect(overlapped).toBe(true)
  }, 60_000)
})

// --------------------------------------------------------------------------- crashes

describe('a crash between each pair of steps', () => {
  const steps = ['mkdir', 'rename', 'fsync', 'append', 'meta', 'meta-rename'] as const
  for (const step of steps) {
    test(`killed before "${step}": nothing lost or repeated, the next append carries on, a later roll repairs the meta`, async () => {
      const home = newHome()
      const { live, text } = seed(home, 'main', 12)
      const dir = join(home, 'channels', BOT, 'web', 'threads')
      const w = watcher(dir, 'main.jsonl')
      w.drain()
      const [p] = await writers(home, 'main', [{ writer: 'c', count: 1, switchAt: 0, crashAt: step }])
      expect(await p!.exited).toBe(9)
      const written = step === 'meta' || step === 'meta-rename' // the line went in before the crash
      // What is on disk right after the crash: the old lines once each, in order, and the crashed line only if it was written.
      const now = allLines(live).map(l => String(l.id))
      expect(now).toEqual([...Array.from({ length: 12 }, (_, i) => oldId(i)), ...(written ? ['c-0'] : [])])
      w.drain()

      // The next append (another writer, same month): the kernel let go of the dead writer's lock.
      const logs: string[] = []
      await appendThreadLine(home, BOT, 'main', line('next', FIRST_NEW), { enabled: true, gate: noGate, now: at(FIRST_NEW), log: s => logs.push(s) })
      expect(logs.filter(l => l.includes('lock'))).toEqual([])
      w.drain()
      const archives = archiveFilesSync(live)
      expect(archives.map(a => a.split('/').at(-1))).toEqual([`${OLD}.jsonl`])
      expect(readFileSync(archives[0]!, 'utf8')).toBe(text) // exactly the old file
      const ids = (await readThread(home, BOT, 'main', 0)).map(m => m.id)
      expect(ids).toEqual([...Array.from({ length: 12 }, (_, i) => oldId(i)), ...(written ? ['c-0'] : []), 'next'])
      expect(w.delivered).toEqual(ids.filter((_, i) => i >= 12 || i % 2 === 0))
      // The meta: written by the roll that finished (mkdir, rename), or by the first append with no live file (fsync, append).
      const hasMeta = readSegmentMeta(archives[0]!) !== null
      expect(hasMeta).toBe(!written)
      // The thread list is right either way.
      expect((await listThreads(home, BOT)).find(t => t.id === 'main')!.count).toBe(ids.length)

      // The next month's roll writes any meta a crash left out, and clears a half-written one.
      await appendThreadLine(home, BOT, 'main', line('march', NEXT), { enabled: true, gate: noGate, now: at(NEXT), log: quiet })
      const arch = join(dir, 'main.archive')
      expect(readdirSync(arch).sort()).toEqual([`${OLD}.jsonl`, `${OLD}.meta.json`, '2031-02.jsonl', '2031-02.meta.json'])
      for (const a of archiveFilesSync(live)) expect(readSegmentMeta(a)).toEqual(computeSegmentMeta(a))
      expect((await readThread(home, BOT, 'main', 0)).map(m => m.id)).toEqual([...ids, 'march'])
    }, 30_000)
  }
})

// --------------------------------------------------------------------------- readers across a roll

/** A thread of 300 January messages, rolled by one February line. */
async function rolled(home: string, thread = 'main'): Promise<string> {
  const { live } = seed(home, thread, 300)
  await appendThreadLine(home, BOT, thread, line('feb-1', FIRST_NEW), { enabled: true, gate: noGate, now: at(FIRST_NEW), log: quiet })
  expect(archiveFilesSync(live)).toHaveLength(1)
  return live
}

describe('readers across a roll', () => {
  test('a page cursor (and before=<id>, and a since-read) taken before the roll gives the same page after it', async () => {
    const home = newHome()
    seed(home, 'main', 300)
    const reader = new ThreadReader()
    const p1 = await readThreadPage(home, BOT, 'main', { limit: 50, reader })
    const p2 = await readThreadPage(home, BOT, 'main', { cursor: p1.cursor, limit: 50, reader })
    const p3 = await readThreadPage(home, BOT, 'main', { cursor: p2.cursor, limit: 50, reader })
    const since = await readThreadSince(home, BOT, 'main', oldId(250), 2, reader)
    await appendThreadLine(home, BOT, 'main', line('feb-1', FIRST_NEW), { enabled: true, gate: noGate, now: at(FIRST_NEW), log: quiet })
    expect(archiveFilesSync(threadPath(home, BOT, 'main'))).toHaveLength(1)
    for (const r of [reader, new ThreadReader()]) { // one that had the old file's overlay cached, and a fresh one
      const again2 = await readThreadPage(home, BOT, 'main', { cursor: p1.cursor, limit: 50, reader: r })
      expect(again2.messages).toEqual(p2.messages)
      expect(again2.hasMore).toBe(true)
      const again3 = await readThreadPage(home, BOT, 'main', { cursor: again2.cursor, limit: 50, reader: r })
      expect(again3.messages).toEqual(p3.messages)
      const byId = await readThreadPage(home, BOT, 'main', { before: p2.messages[0]!.id, limit: 50, reader: r })
      expect(byId.messages).toEqual(p3.messages)
      expect(await readThreadSince(home, BOT, 'main', oldId(250), 2, r)).toEqual([...since!, expect.objectContaining({ id: 'feb-1' })])
      const newest = await readThreadPage(home, BOT, 'main', { limit: 50, reader: r })
      expect(newest.messages.map(m => m.id)).toEqual([...p1.messages.slice(1).map(m => m.id), 'feb-1'])
    }
  })

  test('reactions, edits and deletes of a message in the archive: appended to the live file, folded in, the archive never changes', async () => {
    const home = newHome()
    const live = await rolled(home)
    const archive = archiveFilesSync(live)[0]!
    const bytes = readFileSync(archive)
    const reader = new ThreadReader()
    const r = await appendReaction(home, BOT, 'main', { target: oldId(0), emoji: '👍', by: 'human' }, reader)
    expect(r.on).toBe(true)
    await editMessage(home, BOT, 'main', { id: oldId(2), text: 'edited in February' }, reader)
    await deleteMessage(home, BOT, 'main', { id: oldId(4) }, reader)
    // A message of the agent's cannot be edited, and an unknown one is not there, archive or not.
    await expect(editMessage(home, BOT, 'main', { id: oldId(1), text: 'no' }, reader)).rejects.toMatchObject({ status: 403 })
    await expect(deleteMessage(home, BOT, 'main', { id: 'nosuch', }, reader)).rejects.toBeInstanceOf(ReactionError)
    expect(readFileSync(archive).equals(bytes)).toBe(true)
    expect(readSegmentMeta(archive)!.sha256).toBe(sha(bytes))
    expect(parsed(live).map(l => l.kind ?? l.id)).toEqual(['feb-1', 'reaction', 'edit', 'delete'])
    for (const rd of [reader, new ThreadReader()]) {
      const m0 = await findThreadMessage(home, BOT, 'main', oldId(0), rd)
      expect(m0?.reactions).toEqual([expect.objectContaining({ emoji: '👍' })])
      expect((await findThreadMessage(home, BOT, 'main', oldId(2), rd))?.text).toBe('edited in February')
      expect(await findThreadMessage(home, BOT, 'main', oldId(4), rd)).toBeNull()
    }
    const all = await readThread(home, BOT, 'main', 0)
    expect(all.map(m => m.id)).not.toContain(oldId(4))
    expect(all.find(m => m.id === oldId(2))!.text).toBe('edited in February')
    expect((await listThreads(home, BOT)).find(t => t.id === 'main')!.count).toBe(300 + 1 - 1)
  })

  test('an older binary, reading only the live file, still has the whole current month and nothing broken', async () => {
    const home = newHome()
    const live = await rolled(home)
    await appendReaction(home, BOT, 'main', { target: oldId(0), emoji: '👍', by: 'human' })
    await appendThreadLine(home, BOT, 'main', line('feb-2', FIRST_NEW), { enabled: true, gate: noGate, now: at(FIRST_NEW), log: quiet })
    // What an older release does: fold the live file alone (a reaction to a message it cannot see is dropped).
    const records = readFileSync(live, 'utf8').split('\n').filter(l => l.trim()).map(l => JSON.parse(l))
    expect(foldThread<ChatMessage>(records).map(m => m.id)).toEqual(['feb-1', 'feb-2'])
    // And an older web channel (no archive listing), reading the live file from its start, gets February's messages.
    const oldIo: Io = { stat: realIo.stat, read: realIo.read }
    const got = newInbound(oldIo, join(home, 'channels', BOT, 'web', 'threads'), 'main.jsonl', { ino: statSync(live).ino, off: 0 }, [])
    expect(got!.items.map(i => i.meta.id)).toEqual(['feb-1', 'feb-2'])
  })

  test('the history index across a roll: the live file is indexed again, the archive once; every answer stays the same', async () => {
    const home = newHome()
    const { live } = seed(home, 'main', 300)
    const index = new HistoryIndex(home, { throttleMs: 0 })
    await index.catchUp(live)
    const reader = new ThreadReader()
    reader.useIndex(index)
    expect(await reader.has(live, oldId(7))).toBe(true)
    await appendThreadLine(home, BOT, 'main', line('feb-1', FIRST_NEW), { enabled: true, gate: noGate, now: at(FIRST_NEW), log: quiet })
    const archive = archiveFilesSync(live)[0]!
    // Before the index has caught up: the answers come from the files (no false "not there").
    const fresh = new ThreadReader()
    fresh.useIndex(index)
    expect(await fresh.has(live, oldId(7))).toBe(true)
    const r = await appendReaction(home, BOT, 'main', { target: oldId(7), emoji: '👍', by: 'human' }, fresh)
    expect(r.on).toBe(true)
    await index.catchUp(archive)
    await index.catchUp(live)
    await index.idle()
    const report = await index.check([archive, live])
    expect(report.problems).toEqual([])
    expect(report.sources).toBe(2)
    const seeded = new ThreadReader()
    seeded.useIndex(index)
    expect((await seeded.lookup<ChatMessage>(live, oldId(7)))?.msg.reactions).toEqual([expect.objectContaining({ emoji: '👍' })])
    expect(await seeded.has(live, 'feb-1')).toBe(true)
    const rebuilt = await index.rebuild([archive, live])
    expect(rebuilt).toEqual({ sources: 2, indexed: 2, failed: [], messages: 301 })
    index.close()
  })
})

// --------------------------------------------------------------------------- repo history

async function git(cwd: string, ...args: string[]): Promise<string> {
  const p = Bun.spawn(['git', ...args], { cwd, stdout: 'pipe', stderr: 'pipe', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' } })
  const out = await new Response(p.stdout).text()
  const code = await p.exited
  if (code !== 0) throw new Error(`git ${args.join(' ')}: ${await new Response(p.stderr).text()}`)
  return out.trim()
}

describe('history in the repo (HISTORY_TO_REPO=on)', () => {
  test('the roll happens under the repo lock; git sees the old file renamed (the same blob) plus a small live file', async () => {
    const home = newHome()
    const botDir = mkdtempSync(join(tmpdir(), 'thread-roll-repo-'))
    await git(botDir, 'init', '-q')
    await git(botDir, 'config', 'user.email', 'helperbot@example.com')
    await git(botDir, 'config', 'user.name', 'helperbot')
    writeWebStore(chatDir(home, BOT), botDir)
    const live = threadPath(home, BOT, 'main')
    expect(live).toBe(join(botDir, 'history', 'web', 'main.jsonl'))
    mkdirSync(join(botDir, 'history', 'web'), { recursive: true })
    writeFileSync(live, Array.from({ length: 200 }, (_, i) => oldLine(i)).join('\n') + '\n')
    await git(botDir, 'add', '-A')
    await git(botDir, 'commit', '-q', '-m', 'January')
    const oldBlob = await git(botDir, 'rev-parse', 'HEAD:history/web/main.jsonl')

    await appendThreadLine(home, BOT, 'main', line('feb-1', FIRST_NEW), { enabled: true, gate: noGate, now: at(FIRST_NEW), log: quiet })
    expect(existsSync(join(botDir, '.git', 'seeyourai-sync.lock'))).toBe(false) // let go
    await git(botDir, 'add', '-A')
    // The archive is the very blob git already has: the commit stores only the small live file and the meta.
    expect(await git(botDir, 'rev-parse', `:history/web/main.archive/${OLD}.jsonl`)).toBe(oldBlob)
    // Git calls it a 100% copy of the old live file (or a rename, with -B) and a rewrite of the live file.
    const status = (await git(botDir, 'diff', '--cached', '-B', '-M', '-C', '--name-status')).split('\n').sort()
    expect(status).toContain(`A\thistory/web/main.archive/${OLD}.meta.json`)
    expect(status.some(l => /^[CR]100\thistory\/web\/main\.jsonl\thistory\/web\/main\.archive\/2031-01\.jsonl$/.test(l))).toBe(true)
    expect(status).toHaveLength(3)
    expect(statSync(live).size).toBeLessThan(200)
    // Nothing of the roll's own (a temp file, the lock) is left in the repo.
    expect(readdirSync(join(botDir, 'history', 'web', 'main.archive')).sort()).toEqual([`${OLD}.jsonl`, `${OLD}.meta.json`])
    expect((await readThread(home, BOT, 'main', 0)).map(m => m.id)).toEqual([...Array.from({ length: 200 }, (_, i) => oldId(i)), 'feb-1'])
  })
})

describe('a reader that stats the live file just before it rolls', () => {
  test('the web channel watcher never takes the new file\'s bytes for the old one: nothing now, then the rest of the archive and the new file', async () => {
    const home = newHome()
    const { live } = seed(home, 'main', 10)
    const dir = join(home, 'channels', BOT, 'web', 'threads')
    const w = watcher(dir, 'main.jsonl')
    w.drain()
    await appendThreadLine(home, BOT, 'main', line('jan-x', LAST_OLD), { enabled: true, gate: noGate, now: at(LAST_OLD), log: quiet })
    const stale = realIo.stat(live)! // what a stat a moment before the roll saw
    await appendThreadLine(home, BOT, 'main', line('feb-1', FIRST_NEW, { text: 'a longer first line of the new month '.repeat(8) }), { enabled: true, gate: noGate, now: at(FIRST_NEW), log: quiet })
    await appendThreadLine(home, BOT, 'main', line('feb-2', FIRST_NEW), { enabled: true, gate: noGate, now: at(FIRST_NEW), log: quiet })
    expect(archiveFilesSync(live)).toHaveLength(1)
    // The stats of the live path up to the reads (the cursor's, and the read's own two) answer what it was
    // before the roll; every read is of the file on disk now; the stat after the reads is true again.
    let lies = 3
    const racing: Io = { list: realIo.list, read: realIo.read, stat: p => (p === live && lies-- > 0 ? stale : realIo.stat(p)) }
    const cursor = structuredClone(w.state.cursors.main)
    w.drain(racing)
    expect(w.state.cursors.main).toEqual(cursor) // nothing committed from a read of the wrong file
    expect(w.delivered).toEqual(Array.from({ length: 10 }, (_, i) => i).filter(i => i % 2 === 0).map(oldId)) // nothing new yet
    w.drain()
    expect(w.delivered.slice(5)).toEqual(['jan-x', 'feb-1', 'feb-2'])
  })
})

describe('a backup taken while a thread rolls', () => {
  const { createBackup } = require('../src/lib/system/backup.ts') as typeof import('../src/lib/system/backup.ts')
  const T0 = new Date('2031-02-01T00:00:02.000Z')
  const threadFiles = (m: { files: { path: string; sha256: string }[] }) => m.files.filter(f => f.path.startsWith(`channels/${BOT}/web/threads/`)).map(f => f.path.slice(`channels/${BOT}/web/threads/`.length)).sort()

  test('rolled just before the live file is copied: the backup holds the state after the roll (archive and new live file), the old file once', async () => {
    const home = newHome()
    const { text } = seed(home, 'main', 50)
    let rolledNow = false
    const r = await createBackup({
      home, outDir: mkdtempSync(join(tmpdir(), 'thread-roll-out-')), version: 'test', now: () => T0,
      beforeCopy: async rel => {
        if (rel.endsWith('threads/main.jsonl') && !rolledNow) {
          rolledNow = true
          await appendThreadLine(home, BOT, 'main', line('feb-1', FIRST_NEW), { enabled: true, gate: noGate, now: at(FIRST_NEW), log: quiet })
        }
      },
    })
    expect(rolledNow).toBe(true)
    expect(threadFiles(r.manifest)).toEqual([`main.archive/${OLD}.jsonl`, `main.archive/${OLD}.meta.json`, 'main.jsonl'])
    const byPath = new Map(r.manifest.files.map(f => [f.path.split('/threads/')[1], f.sha256]))
    expect(byPath.get(`main.archive/${OLD}.jsonl`)).toBe(sha(text))
    expect(byPath.get('main.jsonl')).toBe(sha(JSON.stringify(line('feb-1', FIRST_NEW)) + '\n'))
  })

  test('rolled after the live file was copied: the backup holds the state before the roll', async () => {
    const home = newHome()
    const { text } = seed(home, 'main', 50)
    seed(home, 'zeta', 3) // copied after main
    let rolledNow = false
    const r = await createBackup({
      home, outDir: mkdtempSync(join(tmpdir(), 'thread-roll-out-')), version: 'test', now: () => T0,
      beforeCopy: async rel => {
        if (rel.endsWith('threads/zeta.jsonl') && !rolledNow) {
          rolledNow = true
          await appendThreadLine(home, BOT, 'main', line('feb-1', FIRST_NEW), { enabled: true, gate: noGate, now: at(FIRST_NEW), log: quiet })
        }
      },
    })
    expect(rolledNow).toBe(true)
    expect(threadFiles(r.manifest)).toEqual(['main.jsonl', 'zeta.jsonl'])
    expect(r.manifest.files.find(f => f.path.endsWith('threads/main.jsonl'))!.sha256).toBe(sha(text))
  })
})

describe('the reply fallback across a roll', () => {
  test('a message of the person\'s that is now in the archive is still found: the thread is told once', async () => {
    const { postNotice } = await import('../src/commands/reply-fallback.ts')
    const home = newHome()
    const live = await rolled(home)
    const asked = oldId(298) // the person's last January message: the turn answering it ended in February
    const notice = () => postNotice({ home, bot: BOT, messages: [{ id: asked, thread: 'main' }], text: 'please send it again', since: '2031-01-31T00:00:00.000Z', mark: 'unsure' })
    expect(await notice()).toEqual([asked])
    expect(await notice()).toEqual([])
    expect(parsed(live).map(l => l.unsure ?? l.id)).toEqual(['feb-1', [asked]])
  })
})

// --------------------------------------------------------------------------- review fixes

describe('the threads lock: one deadline from when a writer queued', () => {
  const { withThreadsLock } = require('../src/lib/channels/thread-roll.ts') as typeof import('../src/lib/channels/thread-roll.ts')

  test('five writers queued behind a lock that is never free all go within one wait, not five', async () => {
    let t = 0
    const ran: number[] = []
    const o = { tryLock: () => null, clock: () => t, sleep: async (ms: number) => { t += ms }, waitMs: 1000, rolling: true, log: quiet }
    const held = await Promise.all(Array.from({ length: 5 }, () => withThreadsLock('/nowhere/.threads.lock', h => { ran.push(t); return h }, o)))
    expect(held).toEqual([false, false, false, false, false])
    expect(Math.max(...ran)).toBeLessThanOrEqual(1000 + 25)
  })

  test('with rolling off the lock protects nothing: a busy lock holds a write about 250 ms at most', async () => {
    let t = 0
    let at = -1
    const held = await withThreadsLock('/nowhere/.threads.lock', h => { at = t; return h }, { tryLock: () => null, clock: () => t, sleep: async (ms: number) => { t += ms }, rolling: false, log: quiet })
    expect(held).toBe(false)
    expect(at).toBeLessThanOrEqual(250 + 25)
  })
})

describe('a backup of a thread whose archive is too big to copy', () => {
  test('the skipped archive is listed once in the manifest', async () => {
    const { createBackup } = await import('../src/lib/system/backup.ts')
    const home = newHome()
    const live = await rolled(home)
    const archive = archiveFilesSync(live)[0]!
    const cap = statSync(archive).size - 1
    expect(statSync(live).size).toBeLessThan(cap)
    const r = await createBackup({ home, outDir: mkdtempSync(join(tmpdir(), 'thread-roll-out-')), version: 'test', now: () => new Date('2031-02-01T00:00:02.000Z'), maxFileBytes: cap })
    const rel = `channels/${BOT}/web/threads/main.archive/${OLD}.jsonl`
    expect(r.manifest.skipped.filter(s => s.path === rel)).toHaveLength(1)
    expect(r.manifest.files.filter(f => f.path === `channels/${BOT}/web/threads/main.jsonl`)).toHaveLength(1)
  })
})

describe('the inbound watcher finds its place in any archive', () => {
  const dirOf = (home: string) => join(home, 'channels', BOT, 'web', 'threads')
  const ins = (n: number, from = 0) => Array.from({ length: n }, (_, i) => i).filter(i => i >= from && i % 2 === 0).map(oldId)

  test('two rolls while the agent was down: the rest of the older archive, the newer one, then the live file', async () => {
    const home = newHome()
    seed(home, 'main', 10)
    const w = watcher(dirOf(home), 'main.jsonl')
    w.drain()
    await appendThreadLine(home, BOT, 'main', line('jan-x', LAST_OLD), { enabled: true, gate: noGate, now: at(LAST_OLD), log: quiet })
    await appendThreadLine(home, BOT, 'main', line('feb-1', FIRST_NEW), { enabled: true, gate: noGate, now: at(FIRST_NEW), log: quiet })
    await appendThreadLine(home, BOT, 'main', line('mar-1', NEXT), { enabled: true, gate: noGate, now: at(NEXT), log: quiet })
    expect(archiveFilesSync(threadPath(home, BOT, 'main'))).toHaveLength(2)
    w.drain()
    w.drain()
    expect(w.delivered).toEqual([...ins(10), 'jan-x', 'feb-1', 'mar-1'])
  })

  test('a thread the watcher has no cursor for (its state was lost), rolled once: after the agent\'s own last message, not from the oldest archive', async () => {
    const home = newHome()
    seed(home, 'main', 10) // the agent's last message is the last line of January
    await appendThreadLine(home, BOT, 'main', line('feb-1', FIRST_NEW), { enabled: true, gate: noGate, now: at(FIRST_NEW), log: quiet })
    const w = watcher(dirOf(home), 'main.jsonl')
    w.drain()
    expect(w.delivered).toEqual(['feb-1'])
  })

  test('a thread with no archive and no cursor starts at the start of its file, as before', () => {
    const home = newHome()
    const { live } = seed(home, 'main', 4)
    const state = emptyState()
    expect(cursorFor(realIo, dirOf(home), 'main.jsonl', state).cursor).toEqual({ ino: statSync(live).ino, off: 0 })
  })

  test('an old line-count state, then a roll: the count runs across the archive and the live file', async () => {
    const home = newHome()
    seed(home, 'main', 10)
    await appendThreadLine(home, BOT, 'main', line('feb-1', FIRST_NEW), { enabled: true, gate: noGate, now: at(FIRST_NEW), log: quiet })
    const w = watcher(dirOf(home), 'main.jsonl')
    w.state.processed.main = 6 // an older binary read six lines, before cursors
    w.drain()
    expect(w.delivered).toEqual([...ins(10, 6), 'feb-1'])
  })

  test('archives restored as copies (new inodes): the last line read is found in them, and nothing after it is skipped', async () => {
    const home = newHome()
    const { live } = seed(home, 'main', 10)
    const w = watcher(dirOf(home), 'main.jsonl')
    w.drain()
    await appendThreadLine(home, BOT, 'main', line('jan-x', LAST_OLD), { enabled: true, gate: noGate, now: at(LAST_OLD), log: quiet })
    await appendThreadLine(home, BOT, 'main', line('feb-1', FIRST_NEW), { enabled: true, gate: noGate, now: at(FIRST_NEW), log: quiet })
    const archive = archiveFilesSync(live)[0]!
    const bytes = readFileSync(archive)
    const ino = statSync(archive).ino
    writeFileSync(`${archive}.copy`, bytes) // a copy, made while the original still holds its inode
    renameSync(`${archive}.copy`, archive)
    expect(statSync(archive).ino).not.toBe(ino)
    w.drain()
    w.drain()
    expect(w.delivered).toEqual([...ins(10), 'jan-x', 'feb-1'])
  })

  test('a crash between the rename and the append (archive, no live file): the watcher lists the thread and reads the rest of the archive', async () => {
    const { watchedThreadFiles } = await import('../channels/web/threads.ts')
    const home = newHome()
    const { live } = seed(home, 'main', 10)
    seed(home, 'i-0123abcd', 2)
    const w = watcher(dirOf(home), 'main.jsonl')
    w.drain()
    await appendThreadLine(home, BOT, 'main', line('jan-x', LAST_OLD), { enabled: true, gate: noGate, now: at(LAST_OLD), log: quiet })
    mkdirSync(join(dirOf(home), 'main.archive'))
    renameSync(live, join(dirOf(home), 'main.archive', `${OLD}.jsonl`))
    expect(watchedThreadFiles(dirOf(home))).toEqual(['main.jsonl'])
    w.drain()
    expect(w.delivered).toEqual([...ins(10), 'jan-x'])
  })
})

describe('a reader that lists the archives just before the thread rolls', () => {
  /** A reader whose archive listing rolls the thread right after it has listed (once). */
  function racingReader(home: string) {
    let armed = false
    const fs = {
      ...nodeTranscriptFs,
      list: async (dir: string) => {
        try { return await nodeTranscriptFs.list!(dir) } finally {
          if (armed) {
            armed = false
            await appendThreadLine(home, BOT, 'main', line('feb-1', FIRST_NEW), { enabled: true, gate: noGate, now: at(FIRST_NEW), log: quiet })
          }
        }
      },
    }
    return { reader: new ThreadReader({ fs }), arm: () => { armed = true } }
  }

  test('a page, has() and the whole thread are what they were, with the new line or without it, never cut off', async () => {
    const home = newHome()
    const { live } = seed(home, 'main', 300)
    const r = racingReader(home)
    r.arm()
    const page = await r.reader.page<ChatMessage>(live, { limit: 50 })
    expect(archiveFilesSync(live)).toHaveLength(1)
    expect(page.hasMore).toBe(true)
    expect(page.messages.map(m => m.id)).toEqual([...Array.from({ length: 49 }, (_, i) => oldId(251 + i)), 'feb-1'])
  })

  test('has() is true for a message that is there', async () => {
    const home = newHome()
    const { live } = seed(home, 'main', 300)
    const r = racingReader(home)
    r.arm()
    expect(await r.reader.has(live, oldId(5))).toBe(true)
  })

  test('the whole thread (limit 0) is every line once', async () => {
    const home = newHome()
    seed(home, 'main', 300)
    const r = racingReader(home)
    r.arm()
    const all = await readThread(home, BOT, 'main', 0, r.reader)
    expect(all.map(m => m.id)).toEqual([...Array.from({ length: 300 }, (_, i) => oldId(i)), 'feb-1'])
  })
})

describe('a roll never replaces an archive', () => {
  test('an archive folder that cannot be listed: no roll, the archive there is kept', () => {
    const home = newHome()
    const live = threadPath(home, BOT, 'main')
    writeFileSync(live, `${JSON.stringify(line('a', LAST_OLD))}\n`)
    const arch = join(home, 'channels', BOT, 'web', 'threads', 'main.archive')
    mkdirSync(arch)
    writeFileSync(join(arch, `${OLD}.jsonl`), 'the month that must stay\n')
    chmodSync(arch, 0o300) // writable, not listable
    try {
      const r = rollIfDue(live, { enabled: true, gate: noGate, now: at(FIRST_NEW) })
      expect(r.archive).toBeUndefined()
      expect(r.why).toContain('could not be listed')
    } finally { chmodSync(arch, 0o700) }
    expect(readFileSync(join(arch, `${OLD}.jsonl`), 'utf8')).toBe('the month that must stay\n')
    expect(existsSync(live)).toBe(true)
  })

  test('an archive of that name that appears just before the rename: no roll, it is kept', () => {
    const home = newHome()
    const live = threadPath(home, BOT, 'main')
    writeFileSync(live, `${JSON.stringify(line('a', LAST_OLD))}\n`)
    const target = join(home, 'channels', BOT, 'web', 'threads', 'main.archive', `${OLD}.jsonl`)
    const r = rollIfDue(live, { enabled: true, gate: noGate, now: at(FIRST_NEW), step: s => { if (s === 'rename') writeFileSync(target, 'already here\n') } })
    expect(r.archive).toBeUndefined()
    expect(readFileSync(target, 'utf8')).toBe('already here\n')
    expect(parsed(live).map(l => l.id)).toEqual(['a'])
  })
})

describe('a month whose first append did not roll', () => {
  test('a later append of the same month rolls', async () => {
    const home = newHome()
    const { live, text } = seed(home, 'main', 10)
    const lockPath = threadsLockPath(chatDir(home, BOT))
    let t = 0
    // The month's first append: the lock was not to be had, so no roll.
    await appendThreadChunk(live, () => writeFileSync(live, `${JSON.stringify(line('feb-a', FIRST_NEW))}\n`, { flag: 'a' }), {
      lockPath, enabled: true, gate: noGate, now: at(FIRST_NEW), log: quiet, tryLock: () => null, waitMs: 100, clock: () => (t += 60), sleep: async () => {},
    })
    expect(archiveFilesSync(live)).toEqual([])
    await appendThreadLine(home, BOT, 'main', line('feb-b', FIRST_NEW), { enabled: true, gate: noGate, now: at(FIRST_NEW), log: quiet })
    const archives = archiveFilesSync(live)
    expect(archives.map(a => a.split('/').at(-1))).toEqual([`${OLD}.jsonl`])
    expect(readFileSync(archives[0]!, 'utf8')).toBe(text + JSON.stringify(line('feb-a', FIRST_NEW)) + '\n')
    expect(parsed(live).map(l => l.id)).toEqual(['feb-b'])
    // March rolls as usual, after it.
    await appendThreadLine(home, BOT, 'main', line('mar-1', NEXT), { enabled: true, gate: noGate, now: at(NEXT), log: quiet })
    expect(archiveFilesSync(live).map(a => a.split('/').at(-1))).toEqual([`${OLD}.jsonl`, '2031-02.jsonl'])
  })

  test('a file written this month that started this month is checked once, then costs one stat per append', () => {
    const home = newHome()
    const live = threadPath(home, BOT, 'main')
    writeFileSync(live, `${JSON.stringify(line('feb-a', FIRST_NEW))}\n`)
    const feb = new Date('2031-02-02T00:00:00.000Z')
    utimesSync(live, feb, feb)
    let reads = 0
    const o = { enabled: true, gate: noGate, now: at('2031-02-03T00:00:00.000Z'), read: (p: string, s: number, e: number) => { reads++; return readFileSync(p).subarray(s, e) } }
    expect(rollIfDue(live, o)).toEqual({ why: 'written this month' })
    const first = reads
    expect(rollIfDue(live, o)).toEqual({ why: 'written this month' })
    expect(reads).toBe(first)
  })
})
