// The web channel's inbound watcher reads a thread by byte offset: only new bytes, whole lines only.
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { appendFileSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { commitCursor, cursorFor, emptyState, itemKey, newInbound, realIo, remember, resetCursor, threadHasMessage, threadHasText, type Io } from '../channels/web/inbound.ts'
import { mkdtempSync } from './tmp'

let dir: string
let bytes = 0
const io: Io = {
  stat: p => realIo.stat(p),
  read: (p, s, e) => {
    const b = realIo.read(p, s, e)
    bytes += b.length
    return b
  },
}
const F = 'demo.jsonl'
const line = (id: string, text = 'hi', extra: object = {}) => JSON.stringify({ direction: 'in', id, text, ts: `2026-01-01T00:00:${id.slice(-2)}Z`, ...extra }) + '\n'
const ids = (r: { items: { meta: Record<string, string> }[] } | null) => r!.items.map(i => i.meta.id)

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'web-inbound-'))
  bytes = 0
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

test('a state with a line count migrates to the byte offset of that line: nothing redelivered or skipped', () => {
  // A blank line in the middle: the old count was of non-blank lines.
  writeFileSync(join(dir, F), line('a01') + '\n' + line('a02') + line('a03') + line('a04'))
  const state = emptyState()
  state.processed.demo = 2
  const c = cursorFor(io, dir, F, state)
  expect(c.changed).toBe(true)
  expect(state.processed.demo).toBe(2) // kept: an older binary still reads the line count
  const got = newInbound(io, dir, F, c.cursor!, [])
  expect(ids(got)).toEqual(['a03', 'a04'])
  // A count past the end (the file shrank): nothing delivered.
  const s2 = emptyState()
  s2.processed.demo = 99
  expect(ids(newInbound(io, dir, F, cursorFor(io, dir, F, s2).cursor!, []))).toEqual([])
  // No saved state at all: a new thread is read from the start.
  const s3 = emptyState()
  expect(ids(newInbound(io, dir, F, cursorFor(io, dir, F, s3).cursor!, []))).toEqual(['a01', 'a02', 'a03', 'a04'])
})

test('each new message costs only its own bytes', () => {
  const big = line('b01', 'x'.repeat(200_000))
  writeFileSync(join(dir, F), big)
  const state = emptyState()
  let cur = cursorFor(io, dir, F, state).cursor!
  let got = newInbound(io, dir, F, cur, [])!
  cur = { ino: got.ino, off: got.end }
  bytes = 0
  const next = line('b02', 'second')
  appendFileSync(join(dir, F), next)
  got = newInbound(io, dir, F, cur, [])!
  expect(ids(got)).toEqual(['b02'])
  expect(bytes).toBe(Buffer.byteLength(next))
  cur = { ino: got.ino, off: got.end }
  bytes = 0
  expect(ids(newInbound(io, dir, F, cur, []))).toEqual([])
  expect(bytes).toBe(0)
})

test('a half-written last line is delivered once, when completed', () => {
  const full = line('c02', 'whole message')
  writeFileSync(join(dir, F), line('c01'))
  let cur = cursorFor(io, dir, F, emptyState()).cursor!
  let got = newInbound(io, dir, F, cur, [])!
  expect(ids(got)).toEqual(['c01'])
  cur = { ino: got.ino, off: got.end }
  appendFileSync(join(dir, F), full.slice(0, 20))
  got = newInbound(io, dir, F, cur, [])!
  expect(got.items).toEqual([])
  expect(got.end).toBe(cur.off) // not consumed
  appendFileSync(join(dir, F), full.slice(20))
  got = newInbound(io, dir, F, cur, [])!
  expect(ids(got)).toEqual(['c02'])
  cur = { ino: got.ino, off: got.end }
  expect(ids(newInbound(io, dir, F, cur, []))).toEqual([])
})

test('a replaced file is read again from the start, without redelivering a delivered id', () => {
  writeFileSync(join(dir, F), line('d01') + line('d02'))
  const state = emptyState()
  let cur = cursorFor(io, dir, F, state).cursor!
  let got = newInbound(io, dir, F, cur, [])!
  for (const i of got.items) remember(state, 'demo', itemKey(i.meta))
  cur = { ino: got.ino, off: got.end }
  // Rewritten into a new file (new inode), the old lines kept and one added.
  writeFileSync(join(dir, 'tmp.jsonl'), line('d01') + line('d02') + line('d03'))
  renameSync(join(dir, 'tmp.jsonl'), join(dir, F))
  got = newInbound(io, dir, F, cur, state.recent.demo!)!
  expect(got.rescanned).toBe(true)
  expect(ids(got)).toEqual(['d03'])
  // A shrink on the same inode counts as a replacement too.
  cur = { ino: got.ino, off: got.end }
  writeFileSync(join(dir, F), line('d03'))
  const again = newInbound(io, dir, F, cur, [...state.recent.demo!, 'd03'])!
  expect(again.rescanned).toBe(true)
  expect(ids(again)).toEqual([])
})

test('a reaction and a reply find their target above the new bytes, reading backwards', () => {
  const filler = Array.from({ length: 40 }, (_, i) => line(`f${String(i).padStart(2, '0')}`, 'y'.repeat(5000))).join('')
  writeFileSync(join(dir, F), line('e01', 'the original words') + filler)
  const state = emptyState()
  let cur = cursorFor(io, dir, F, state).cursor!
  let got = newInbound(io, dir, F, cur, [])!
  cur = { ino: got.ino, off: got.end }
  const react = JSON.stringify({ kind: 'reaction', target: 'e01', emoji: '👍', by: 'human', ts: '2026-01-02T00:00:00Z', text: '' }) + '\n'
  appendFileSync(join(dir, F), react + line('e99', 'answer', { replyTo: 'e01' }))
  bytes = 0
  got = newInbound(io, dir, F, cur, [])!
  expect(got.items.length).toBe(2)
  expect(got.items[0]!.meta.kind).toBe('reaction')
  expect(got.items[0]!.content).toContain('the original words')
  expect(got.items[1]!.content).toContain('the original words')
  expect(got.items[1]!.content).toContain('answer')
})

test('react / reply_to checks find an id near the start of a large thread and reject a missing one', () => {
  const filler = Array.from({ length: 60 }, (_, i) => line(`g${String(i).padStart(2, '0')}`, 'z'.repeat(5000))).join('')
  writeFileSync(join(dir, F), line('h01') + filler)
  expect(threadHasMessage(io, join(dir, F), 'h01')).toBe(true)
  expect(threadHasMessage(io, join(dir, F), 'nope0000')).toBe(false)
  expect(threadHasMessage(io, join(dir, 'missing.jsonl'), 'h01')).toBeNull()
  // A reaction line is not a message.
  appendFileSync(join(dir, F), JSON.stringify({ kind: 'reaction', target: 'h01', emoji: '👍', by: 'bot', ts: 't', text: '', id: 'r1' }) + '\n')
  expect(threadHasMessage(io, join(dir, F), 'r1')).toBe(false)
})

// B1: a replaced file (new inode) must not be delivered again from byte 0.
test('a replaced file with the same lines plus one new delivers only the new one, with nothing in the recent set', () => {
  const lines = Array.from({ length: 20 }, (_, i) => line(`k${String(i).padStart(2, '0')}`)).join('')
  writeFileSync(join(dir, F), lines)
  const state = emptyState()
  const cur = cursorFor(io, dir, F, state).cursor!
  const got = newInbound(io, dir, F, cur, [])!
  expect(got.items.length).toBe(20)
  commitCursor(io, dir, F, state, cur, got, got.end)
  // No recent keys at all (as right after a migration): the file is copied to a new inode and one line added.
  writeFileSync(join(dir, 'tmp.jsonl'), lines + line('k20'))
  renameSync(join(dir, 'tmp.jsonl'), join(dir, F))
  const after = newInbound(io, dir, F, state.cursors.demo!, [])!
  expect(ids(after)).toEqual(['k20'])
  expect(after.resumed).toBe(true)
})

// Linux can give a replacement file the freed inode back: simulate it through the Io (same ino, new content).
const sameInoIo = (ino: number): Io => ({ stat: p => { const st = realIo.stat(p); return st && { ...st, ino } }, read: (p, s, e) => realIo.read(p, s, e) })

test('a replaced file whose lines moved is searched for the last line read; an unrelated file is read from the start', () => {
  const rio = sameInoIo(42)
  writeFileSync(join(dir, F), line('m01') + line('m02'))
  const state = emptyState()
  const cur = cursorFor(rio, dir, F, state).cursor!
  const got = newInbound(rio, dir, F, cur, [])!
  commitCursor(rio, dir, F, state, cur, got, got.end)
  // A line added in front: the old offset no longer ends the line, but the line is still found (same inode reused).
  writeFileSync(join(dir, 'tmp.jsonl'), line('m00') + line('m01') + line('m02') + line('m03'))
  renameSync(join(dir, 'tmp.jsonl'), join(dir, F))
  expect(ids(newInbound(rio, dir, F, state.cursors.demo!, [])!)).toEqual(['m03'])
  // Nothing of it is there: read all again.
  writeFileSync(join(dir, 'tmp.jsonl'), line('z01') + line('z02'))
  renameSync(join(dir, 'tmp.jsonl'), join(dir, F))
  const again = newInbound(rio, dir, F, state.cursors.demo!, [])!
  expect(again.resumed).toBe(false)
  expect(ids(again)).toEqual(['z01', 'z02'])
})

test('a replaced file with a new inode is searched the same way', () => {
  writeFileSync(join(dir, F), line('q01') + line('q02'))
  const state = emptyState()
  const cur = cursorFor(io, dir, F, state).cursor!
  const got = newInbound(io, dir, F, cur, [])!
  commitCursor(io, dir, F, state, cur, got, got.end)
  writeFileSync(join(dir, 'tmp.jsonl'), line('q00') + line('q01') + line('q02') + line('q03'))
  renameSync(join(dir, 'tmp.jsonl'), join(dir, F))
  expect(ids(newInbound(io, dir, F, state.cursors.demo!, [])!)).toEqual(['q03'])
})

test('same inode, same size, different content: treated as replaced', () => {
  const rio = sameInoIo(7)
  writeFileSync(join(dir, F), line('s01') + line('s02'))
  const state = emptyState()
  const cur = cursorFor(rio, dir, F, state).cursor!
  const got = newInbound(rio, dir, F, cur, [])!
  commitCursor(rio, dir, F, state, cur, got, got.end)
  writeFileSync(join(dir, 'tmp.jsonl'), line('t01') + line('t02'))
  renameSync(join(dir, 'tmp.jsonl'), join(dir, F))
  const r = newInbound(rio, dir, F, state.cursors.demo!, [])!
  expect(r.rescanned).toBe(true)
  expect(ids(r)).toEqual(['t01', 't02'])
})

test('the line-count migration fills the recent keys, so a replaced file does not redeliver them', () => {
  writeFileSync(join(dir, F), line('n01') + line('n02') + line('n03'))
  const state = emptyState()
  state.processed.demo = 2
  const cur = cursorFor(io, dir, F, state).cursor!
  expect(state.recent.demo).toEqual(['n01', 'n02'])
  expect(cur.last).toBeTruthy()
  // Replaced by a file where the fingerprint line is gone: read from 0, the recent keys stop the repeats.
  writeFileSync(join(dir, 'tmp.jsonl'), line('n01') + line('n02') + line('n03') + line('n04'))
  renameSync(join(dir, 'tmp.jsonl'), join(dir, F))
  expect(ids(newInbound(io, dir, F, { ino: -1, off: 9999 }, state.recent.demo!)!)).toEqual(['n03', 'n04'])
})

// B2: the old per-thread line count stays accurate, so an older binary does not replay everything.
test('processed[thread] is kept as the non-blank line count alongside the cursor', () => {
  writeFileSync(join(dir, F), line('p01') + '\n' + line('p02'))
  const state = emptyState()
  let cur = cursorFor(io, dir, F, state).cursor!
  let got = newInbound(io, dir, F, cur, [])!
  commitCursor(io, dir, F, state, cur, got, got.end)
  expect(state.processed.demo).toBe(2)
  cur = state.cursors.demo!
  appendFileSync(join(dir, F), line('p03') + line('p04'))
  got = newInbound(io, dir, F, cur, [])!
  commitCursor(io, dir, F, state, cur, got, got.items[0]!.end) // only the first delivered
  expect(state.processed.demo).toBe(3)
  resetCursor(io, dir, F, state)
  expect(state.processed.demo).toBe(4)
})

// S2
test('a reply to a message in the same new batch reads nothing above the batch', () => {
  writeFileSync(join(dir, F), line('q00', 'x'.repeat(100_000)))
  const state = emptyState()
  const cur = cursorFor(io, dir, F, state).cursor!
  const first = newInbound(io, dir, F, cur, [])!
  commitCursor(io, dir, F, state, cur, first, first.end)
  const batch = line('q01', 'the first') + line('q02', 'answer', { replyTo: 'q01' })
  appendFileSync(join(dir, F), batch)
  bytes = 0
  const got = newInbound(io, dir, F, state.cursors.demo!, [])!
  expect(got.items[1]!.content).toContain('the first')
  // The saved last line (the 100 kB one) is read once to confirm it is the same file, then only the batch.
  expect(bytes).toBe(Buffer.byteLength(batch) + Buffer.byteLength(line('q00', 'x'.repeat(100_000))))
})

// N1
test('keys: a reaction key has its emoji; a message with no id gets a key from its place and text', () => {
  writeFileSync(join(dir, F), line('r01') + JSON.stringify({ kind: 'reaction', target: 'r01', emoji: '👍', by: 'human', ts: 't1', text: '' }) + '\n' + JSON.stringify({ kind: 'reaction', target: 'r01', emoji: '❤️', by: 'human', ts: 't1', text: '' }) + '\n' + JSON.stringify({ direction: 'in', text: 'no id', ts: 't2' }) + '\n')
  const got = newInbound(io, dir, F, cursorFor(io, dir, F, emptyState()).cursor!, [])!
  const keys = got.items.map(i => i.key)
  expect(keys[1]).not.toBe(keys[2])
  expect(keys[1]).toContain('👍')
  expect(keys[3]).toMatch(/^line:\d+:[0-9a-f]+$/)
  // Read again with those keys remembered: nothing twice.
  const again = newInbound(io, dir, F, { ino: -1, off: 0 }, keys)!
  expect(again.items).toEqual([])
})

// SYA-455 round 2
test('F1: a replaced file whose last line changed resumes after the lines already read, not from byte 0', () => {
  let body = ''
  for (let i = 1; i <= 600; i++) body += line(`r${String(i).padStart(3, '0')}`)
  writeFileSync(join(dir, F), body)
  const state = emptyState()
  state.processed.demo = 600
  let cur = cursorFor(io, dir, F, state).cursor!
  for (let i = 1; i <= 600; i++) remember(state, 'demo', `r${String(i).padStart(3, '0')}`)
  // A copy where the last line gained a field (so its fingerprint is gone), plus one new line.
  const lines = body.split('\n').filter(Boolean)
  lines[599] = lines[599]!.replace('}', ',"extra":1}')
  writeFileSync(join(dir, 'tmp.jsonl'), lines.join('\n') + '\n' + line('r601'))
  renameSync(join(dir, 'tmp.jsonl'), join(dir, F))
  const got = newInbound(io, dir, F, cur, state.recent.demo!, () => {}, state.processed.demo!)!
  expect(ids(got)).toEqual(['r601'])
  expect(got.baseLines).toBe(600)
  // With no count at all, it still reads from the start.
  expect(newInbound(io, dir, F, cur, [])!.items.length).toBe(601)
})

test('F2: the migration saves the number of whole lines found when the old count was higher', () => {
  writeFileSync(join(dir, F), line('h01') + line('h02') + '{"direction":"in","id":"h03"')
  const state = emptyState()
  state.processed.demo = 3 // the old binary counted the half-written line
  cursorFor(io, dir, F, state)
  expect(state.processed.demo).toBe(2)
})

test('F3: a fingerprinted line that appears twice resumes after the first one past the old offset', () => {
  const x = line('f01', 'x'.repeat(50))
  writeFileSync(join(dir, F), x)
  const state = emptyState()
  const cur = cursorFor(io, dir, F, state).cursor!
  const got0 = newInbound(io, dir, F, cur, [])!
  commitCursor(io, dir, F, state, cur, got0, got0.end)
  writeFileSync(join(dir, 'tmp.jsonl'), line('p01', 'p'.repeat(300)) + x + line('c01') + x + line('d01'))
  renameSync(join(dir, 'tmp.jsonl'), join(dir, F))
  expect(ids(newInbound(io, dir, F, state.cursors.demo!, [])!)).toEqual(['c01', 'f01', 'd01'])
})

test('F4: commitCursor reports a state that gained a count once, then nothing on an idle pass', () => {
  writeFileSync(join(dir, F), line('g01') + line('g02'))
  const state = emptyState()
  const cur = cursorFor(io, dir, F, state).cursor!
  const got = newInbound(io, dir, F, cur, [])!
  expect(commitCursor(io, dir, F, state, cur, got, got.end)).toBe(true)
  const c2 = state.cursors.demo!
  delete state.processed.demo // a state saved by a build without the count
  const idle = newInbound(io, dir, F, c2, [])!
  expect(commitCursor(io, dir, F, state, c2, idle, idle.end)).toBe(true)
  expect(state.processed['demo'] as number | undefined).toBe(2)
  const idle2 = newInbound(io, dir, F, state.cursors.demo!, [])!
  expect(commitCursor(io, dir, F, state, state.cursors.demo!, idle2, idle2.end)).toBe(false)
})

// -- archives (SYA-455 slice 5): <id>.archive/*.jsonl in name order, then the live file ----------

const ioWithList: Io = { ...io, list: d => realIo.list!(d) }
const ARCH = join('demo.archive')
function archive(name: string, text: string) {
  mkdirSync(join(dir, ARCH), { recursive: true })
  writeFileSync(join(dir, ARCH, `${name}.jsonl`), text)
}

test('archives: react / reply_to / stuck checks find ids and text in an archived month, and a missing one is still false', () => {
  archive('2026-10', line('o01') + line('o02', 'the needle'))
  archive('2026-11', line('n01'))
  writeFileSync(join(dir, F), line('l01'))
  expect(threadHasMessage(ioWithList, join(dir, F), 'o02')).toBe(true)
  expect(threadHasMessage(ioWithList, join(dir, F), 'n01')).toBe(true)
  expect(threadHasMessage(ioWithList, join(dir, F), 'l01')).toBe(true)
  expect(threadHasMessage(ioWithList, join(dir, F), 'nope0000')).toBe(false)
  expect(threadHasText(ioWithList, join(dir, F), 'the needle')).toBe(true)
  expect(threadHasText(ioWithList, join(dir, F), 'not there')).toBe(false)
  // No archive listing (or no archive folder): as before.
  expect(threadHasMessage(io, join(dir, F), 'o02')).toBe(false)
  // The live file is gone (just rolled): the thread still exists.
  rmSync(join(dir, F))
  expect(threadHasMessage(ioWithList, join(dir, F), 'o01')).toBe(true)
  expect(threadHasMessage(ioWithList, join(dir, 'other.jsonl'), 'o01')).toBeNull()
})

test('archives: a reaction in the live file finds its target message in an archive', () => {
  archive('2026-11', line('t01', 'what the reaction is about'))
  writeFileSync(join(dir, F), JSON.stringify({ kind: 'reaction', target: 't01', emoji: '👍', by: 'human', ts: '2026-12-01T00:00:00.000Z' }) + '\n')
  const got = newInbound(ioWithList, dir, F, { ino: realIo.stat(join(dir, F))!.ino, off: 0 }, [])!
  expect(got.items).toHaveLength(1)
  expect(got.items[0]!.content).toContain('what the reaction is about')
})

test('archives: a roll loses nothing and repeats nothing: the rest of the archive, then the new live file from 0', () => {
  const live = join(dir, F)
  writeFileSync(live, line('r01') + line('r02'))
  const state = emptyState()
  let cur = cursorFor(ioWithList, dir, F, state).cursor!
  let got = newInbound(ioWithList, dir, F, cur, [])!
  expect(ids(got)).toEqual(['r01', 'r02'])
  commitCursor(ioWithList, dir, F, state, cur, got, got.end)
  // r03 lands in the old file, which then rolls (renamed: same inode); the first line of the new month follows.
  appendFileSync(live, line('r03'))
  mkdirSync(join(dir, ARCH), { recursive: true })
  renameSync(live, join(dir, ARCH, '2026-12.jsonl'))
  writeFileSync(live, line('r04'))
  const seen: string[] = []
  for (let n = 0; n < 5; n++) {
    cur = state.cursors.demo!
    got = newInbound(ioWithList, dir, F, cur, [], undefined, state.processed.demo!)!
    seen.push(...ids(got).map(String))
    commitCursor(ioWithList, dir, F, state, cur, got, got.end)
    if (!got.more) break
  }
  expect(seen).toEqual(['r03', 'r04'])
  expect(ids(newInbound(ioWithList, dir, F, state.cursors.demo!, []))).toEqual([])
  appendFileSync(live, line('r05'))
  expect(ids(newInbound(ioWithList, dir, F, state.cursors.demo!, []))).toEqual(['r05'])
})

test('archives: a roll with the live file not yet created reads the archive and then waits', () => {
  const live = join(dir, F)
  writeFileSync(live, line('s01'))
  const state = emptyState()
  const cur = cursorFor(ioWithList, dir, F, state).cursor!
  appendFileSync(live, line('s02'))
  mkdirSync(join(dir, ARCH), { recursive: true })
  renameSync(live, join(dir, ARCH, '2026-12.jsonl'))
  const part = newInbound(ioWithList, dir, F, cur, [])!
  expect(ids(part)).toEqual(['s01', 's02'])
  commitCursor(ioWithList, dir, F, state, cur, part, part.end)
  expect(newInbound(ioWithList, dir, F, state.cursors.demo!, [])).toBeNull()
})

test('archives: an archive whose last line has no newline does not stall the roll: complete lines once, then the new live file', () => {
  const live = join(dir, F)
  writeFileSync(live, line('u01'))
  const state = emptyState()
  const cur0 = cursorFor(ioWithList, dir, F, state).cursor!
  appendFileSync(live, line('u02') + line('u03').trimEnd())
  mkdirSync(join(dir, ARCH), { recursive: true })
  renameSync(live, join(dir, ARCH, '2026-12.jsonl'))
  writeFileSync(live, line('u04'))
  const seen: string[] = []
  let more = true
  for (let n = 0; n < 6 && more; n++) {
    const cur = n === 0 ? cur0 : state.cursors.demo!
    const got = newInbound(ioWithList, dir, F, cur, [], undefined, state.processed.demo)!
    seen.push(...ids(got).map(String))
    commitCursor(ioWithList, dir, F, state, cur, got, got.end)
    more = got.more === true
  }
  expect(more).toBe(false)
  expect(seen).toEqual(['u01', 'u02', 'u04'])
  expect(state.processed.demo).toBe(1)
  appendFileSync(live, line('u05'))
  expect(ids(newInbound(ioWithList, dir, F, state.cursors.demo!, []))).toEqual(['u05'])
})
