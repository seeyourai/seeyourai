// The web channel's inbound watcher reads a thread by byte offset: only new bytes, whole lines only.
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { appendFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cursorFor, emptyState, itemKey, newInbound, realIo, remember, threadHasMessage, type Io } from '../channels/web/inbound.ts'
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
  expect(state.processed.demo).toBeUndefined()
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
