// Where the web channel's inbound watcher picks up again in a thread that has monthly archives, when
// its saved place cannot be found by bytes alone. Never skip a message the agent has not had; never
// hand it again a request it already had (it may act on it twice).
//
//   R1  the saved place is in no segment any more (the bytes were rewritten: new inode, other bytes):
//       the cursor's last message id finds it, else its last time does.
//   R2  no saved place at all (the state file was lost): after the newest message with a receipt,
//       else after the agent's own last message, else the oldest archive; the log says what was passed over.
//   R3  an archive with the cursor's inode is not trusted unless its last line read is there too;
//       the live file (a copy with a new inode) is looked at before the archives.

import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { commitCursor, cursorFor, emptyState, newInbound, parseState, realIo, remember, type InboundState, type Io, type PlaceOpts } from '../channels/web/inbound.ts'
import { mkdtempSync } from './tmp'

let dir: string
const F = 'demo.jsonl'
const ARCH = 'demo.archive'
const io: Io = { stat: p => realIo.stat(p), read: (p, s, e) => realIo.read(p, s, e), list: d => realIo.list!(d) }

beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'web-inbound-place-')) })
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const rec = (id: string, ts: string, direction: 'in' | 'out' = 'in') => ({ direction, id, text: `message ${id}`, ts })
const jl = (...rs: object[]) => rs.map(r => JSON.stringify(r) + '\n').join('')
const live = () => join(dir, F)
const arch = (month: string) => join(dir, ARCH, `${month}.jsonl`)
function writeArchive(month: string, text: string) {
  mkdirSync(join(dir, ARCH), { recursive: true })
  writeFileSync(arch(month), text)
}
/** The same lines with other bytes (a field added), written as a new file: what a rewrite of a thread's history does. */
function rewrite(path: string, drop: (r: Record<string, unknown>) => boolean = () => false) {
  const lines = readFileSync(path, 'utf8').split('\n').filter(l => l.trim()).map(l => JSON.parse(l) as Record<string, unknown>)
  writeFileSync(`${path}.tmp`, jl(...lines.filter(r => !drop(r)).map(r => ({ ...r, repo: 'kept' }))))
  renameSync(`${path}.tmp`, path)
}

/** The server's loop over one thread (notifyAll): read, deliver, commit, again while `more`. */
function drain(state: InboundState, o: PlaceOpts & { io?: Io } = {}): string[] {
  const use = o.io ?? io
  const out: string[] = []
  for (let again = true, n = 0; again && n < 16; n++) {
    again = false
    const c = cursorFor(use, dir, F, state, o)
    if (!c.cursor) break
    const got = newInbound(use, dir, F, c.cursor, state.recent.demo ?? [], o.log ?? (() => {}), state.processed.demo, o)
    if (!got) break
    for (const it of got.items) { out.push(it.meta.id!); remember(state, 'demo', it.key) }
    commitCursor(use, dir, F, state, c.cursor, got, got.end)
    again = got.more === true
  }
  return out
}

// ---- R1 -----------------------------------------------------------------------------------------

test('R1: the archive the cursor is in was rewritten (new inode, other bytes): its last message id finds the place, nothing is skipped', () => {
  writeFileSync(live(), jl(rec('n1', '2031-11-10T10:00:00.000Z')))
  const state = emptyState()
  expect(drain(state)).toEqual(['n1'])
  // n2 lands, the month rolls, December starts; then the archive's bytes are rewritten.
  writeFileSync(live(), jl(rec('n1', '2031-11-10T10:00:00.000Z'), rec('n2', '2031-11-20T10:00:00.000Z')))
  mkdirSync(join(dir, ARCH), { recursive: true })
  renameSync(live(), arch('2031-11'))
  writeFileSync(live(), jl(rec('d1', '2031-12-01T10:00:00.000Z')))
  rewrite(arch('2031-11'))
  const logs: string[] = []
  expect(drain(state, { log: s => logs.push(s) })).toEqual(['n2', 'd1'])
  expect(logs.join('\n')).toContain('n1')
})

test('R1: a rewritten live file of a thread with archives is not read again from its start (800 lines: none of them again)', () => {
  writeArchive('2031-10', jl(rec('o1', '2031-10-01T10:00:00.000Z')))
  const many = Array.from({ length: 800 }, (_, i) => rec(`m${i}`, `2031-11-01T10:${String(Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}.000Z`))
  writeFileSync(live(), jl(...many))
  const state = emptyState()
  expect(drain(state)).toHaveLength(801)
  rewrite(live())
  expect(drain(state)).toEqual([])
  writeFileSync(live(), readFileSync(live(), 'utf8') + jl(rec('m800', '2031-11-02T00:00:00.000Z')))
  expect(drain(state)).toEqual(['m800'])
})

test('R1: the last message read is gone from the rewritten archive: the first line at or after its time', () => {
  writeFileSync(live(), jl(rec('n1', '2031-11-10T10:00:00.000Z')))
  const state = emptyState()
  expect(drain(state)).toEqual(['n1'])
  writeFileSync(live(), jl(rec('n1', '2031-11-10T10:00:00.000Z'), rec('n2', '2031-11-20T10:00:00.000Z')))
  mkdirSync(join(dir, ARCH), { recursive: true })
  renameSync(live(), arch('2031-11'))
  writeFileSync(live(), jl(rec('d1', '2031-12-01T10:00:00.000Z')))
  rewrite(arch('2031-11'), r => r.id === 'n1')
  expect(drain(state)).toEqual(['n2', 'd1'])
})

test('R1: the cursor keeps the last message id and time; a state with them loads, and the fields are plain strings an older parser drops', () => {
  writeFileSync(live(), jl(rec('n1', '2031-11-10T10:00:00.000Z'), { kind: 'reaction', target: 'n1', emoji: '👍', by: 'human', ts: '2031-11-10T10:05:00.000Z' }))
  const state = emptyState()
  drain(state)
  const c = state.cursors.demo!
  expect(c.lastId).toBe('n1') // the newest message: a reaction line has no id of its own
  expect(c.lastTs).toBe('2031-11-10T10:05:00.000Z')
  const again = parseState(JSON.parse(JSON.stringify(state)))
  expect(again.cursors.demo).toEqual(c)
  expect(again.processed.demo).toBe(2)
  // Junk in the new fields is dropped, the cursor kept.
  expect(parseState({ cursors: { demo: { ino: 1, off: 2, lastId: 5, lastTs: {} } } }).cursors.demo).toEqual({ ino: 1, off: 2 })
})

// ---- R2 -----------------------------------------------------------------------------------------

function archivedThread() {
  writeArchive('2031-10', jl(rec('a1', '2031-10-01T10:00:00.000Z'), rec('a2', '2031-10-02T10:00:00.000Z', 'out'), rec('a3', '2031-10-03T10:00:00.000Z')))
  writeArchive('2031-11', jl(rec('b1', '2031-11-01T10:00:00.000Z'), rec('b2', '2031-11-02T10:00:00.000Z', 'out'), rec('b3', '2031-11-03T10:00:00.000Z')))
  writeFileSync(live(), jl(rec('c1', '2031-12-01T10:00:00.000Z'), rec('c2', '2031-12-02T10:00:00.000Z')))
}

test('R2: no saved place (state file lost), thread with archives: resume after the newest message with a receipt, and say what was passed over', () => {
  archivedThread()
  const logs: string[] = []
  const got = drain(emptyState(), { receipts: t => new Set(t === 'demo' ? ['a1', 'b3', 'c1'] : []), log: s => logs.push(s) })
  expect(got).toEqual(['c2'])
  expect(logs.join('\n')).toMatch(/receipt.*c1/)
  expect(logs.join('\n')).toMatch(/passed over/)
})

test('R2: no saved place and no receipts: resume after the agent\'s own last message (its stuck notices do not count)', () => {
  archivedThread()
  writeFileSync(live(), readFileSync(live(), 'utf8') + jl({ ...rec('x9', '2031-12-03T10:00:00.000Z', 'out'), undelivered: 'c2' }))
  expect(drain(emptyState(), { receipts: () => new Set() })).toEqual(['b3', 'c1', 'c2'])
  expect(drain(emptyState())).toEqual(['b3', 'c1', 'c2'])
})

test('R2: no saved place, no receipt and no message of the agent\'s: the whole thread from its oldest archive, as before', () => {
  writeArchive('2031-11', jl(rec('b1', '2031-11-01T10:00:00.000Z')))
  writeFileSync(live(), jl(rec('c1', '2031-12-01T10:00:00.000Z')))
  expect(drain(emptyState())).toEqual(['b1', 'c1'])
})

test('R2: a receipt for a message of another thread does not count', () => {
  archivedThread()
  expect(drain(emptyState(), { receipts: t => new Set(t === 'other' ? ['c1'] : []) })).toEqual(['b3', 'c1', 'c2'])
})

// ---- R3 -----------------------------------------------------------------------------------------

test('R3: an archive that has the cursor\'s inode (reused) but not its last line is not trusted; the live file, copied, is found first', () => {
  const old = Array.from({ length: 200 }, (_, i) => rec(`o${i}`, `2031-10-01T10:${String(Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}.000Z`))
  writeArchive('2031-10', jl(...old))
  writeFileSync(live(), jl(rec('d1', '2031-12-01T10:00:00.000Z'), rec('d2', '2031-12-02T10:00:00.000Z')))
  const state = emptyState()
  state.processed.demo = 202 // every line read
  drain(state)
  state.recent.demo = [] // a long-lived thread: what was delivered long ago is out of the recent set
  const cur = state.cursors.demo!
  // The live file is replaced by a copy plus one line (a new inode), and the freed inode turns up on the archive.
  writeFileSync(`${live()}.tmp`, readFileSync(live(), 'utf8') + jl(rec('d3', '2031-12-03T10:00:00.000Z')))
  renameSync(`${live()}.tmp`, live())
  const reused: Io = { ...io, stat: p => { const s = realIo.stat(p); return s && p === arch('2031-10') ? { ...s, ino: cur.ino } : s } }
  expect(drain(state, { io: reused })).toEqual(['d3'])
})

test('R3: the archive with the cursor\'s inode and its last line is still the place (a plain roll)', () => {
  writeFileSync(live(), jl(rec('n1', '2031-11-10T10:00:00.000Z')))
  const state = emptyState()
  expect(drain(state)).toEqual(['n1'])
  writeFileSync(live(), readFileSync(live(), 'utf8') + jl(rec('n2', '2031-11-20T10:00:00.000Z')))
  mkdirSync(join(dir, ARCH), { recursive: true })
  renameSync(live(), arch('2031-11'))
  writeFileSync(live(), jl(rec('d1', '2031-12-01T10:00:00.000Z')))
  expect(drain(state)).toEqual(['n2', 'd1'])
  expect(drain(state)).toEqual([])
})
