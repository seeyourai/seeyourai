// An outcome line sits in the thread in time order (ui/permission-outcomes.ts).
import { beforeEach, describe, expect, test } from 'bun:test'
import { isNote, outcomeStore, placeNotes } from '../src/ui/permission-outcomes.ts'

const row = (id: string, ts: string) => ({ id, ts })
const rows = [row('a', '2026-12-02T14:50:00Z'), row('b', '2026-12-02T14:55:00Z'), row('c', '2026-12-02T15:10:00Z')]
const tsOf = (r: { ts: string }) => r.ts
const shape = (xs: ReturnType<typeof placeNotes<{ id: string; ts: string }>>) => xs.map(x => (isNote(x) ? `note:${x.note.pid}` : x.id)).join(',')

describe('outcome lines among the messages', () => {
  beforeEach(() => outcomeStore.clear())
  test('each goes before the first message written after it, and at the end when none was', () => {
    outcomeStore.add('helperbot', { pid: 'p1', text: 'x', tool: 'Bash', ts: '2026-12-02T15:00:00Z' })
    outcomeStore.add('helperbot', { pid: 'p2', text: 'y', tool: 'Bash', ts: '2026-12-02T15:30:00Z' })
    expect(shape(placeNotes(rows, 'helperbot', tsOf))).toBe('a,b,note:p1,c,note:p2')
  })
  test('another agent\'s outcomes do not show, a pid is kept once, and with none the rows are untouched', () => {
    outcomeStore.add('helperbot', { pid: 'p1', text: 'x', tool: 'Bash', ts: '2026-12-02T15:00:00Z' })
    outcomeStore.add('helperbot', { pid: 'p1', text: 'again', tool: 'Bash', ts: '2026-12-02T15:00:00Z' })
    expect(outcomeStore.get('helperbot').length).toBe(1)
    expect(shape(placeNotes(rows, 'other', tsOf))).toBe('a,b,c')
  })
})
