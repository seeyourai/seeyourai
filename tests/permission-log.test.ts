// The permission prompt file the web channel and the dashboard share (src/lib/channels/permission-log.ts):
// its lines, how they fold into each prompt's state, and what is cut, capped and skipped.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { appendFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  appendPermissionLine, askedLine, clipMiddle, foldPermissions, linesOf, MAX_LINE_BYTES, MAX_PREVIEW, OUR_CUT,
  parsePermissionLine, pendingAndRecent, readTail, type PermissionLine,
} from '../src/lib/channels/permission-log.ts'
import { mkdtempSync } from './tmp'

const AT = new Date('2026-12-02T14:53:00.000Z')
const P1 = 'a'.repeat(32)
const P2 = 'b'.repeat(32)
const asked = (pid: string, request_id = 'abcde'): PermissionLine => ({ t: 'asked', pid, request_id, session: 's1', tool: 'Bash', description: 'List files', input_preview: '{"command":"ls"}', elided: false, askedAt: AT.toISOString() })
const answer = (pid: string, behavior: 'allow' | 'deny' = 'allow'): PermissionLine => ({ t: 'answer', pid, behavior, by: { surface: 'chat', label: 'Phone', at: AT.toISOString() } })
const L = (...ls: PermissionLine[]) => ls.map(l => JSON.stringify(l))

describe('folding the lines', () => {
  test('pending, then answered, then sent', () => {
    expect(foldPermissions(L(asked(P1)))[0]!.state).toBe('pending')
    expect(foldPermissions(L(asked(P1), answer(P1)))[0]).toMatchObject({ state: 'answered', behavior: 'allow', answeredBy: { label: 'Phone' } })
    expect(foldPermissions(L(asked(P1), answer(P1), { t: 'sent', pid: P1, at: AT.toISOString() }))[0]).toMatchObject({ state: 'sent', behavior: 'allow' })
  })
  test('the first answer wins; a later one, a sent before an answer, and anything after closed are ignored', () => {
    expect(foldPermissions(L(asked(P1), answer(P1, 'deny'), answer(P1, 'allow')))[0]).toMatchObject({ state: 'answered', behavior: 'deny' })
    expect(foldPermissions(L(asked(P1), { t: 'sent', pid: P1, at: AT.toISOString() }))[0]!.state).toBe('pending')
    const closed = foldPermissions(L(asked(P1), { t: 'closed', pid: P1, reason: 'restarted', at: AT.toISOString() }, answer(P1)))[0]!
    expect(closed).toMatchObject({ state: 'closed', closed: { reason: 'restarted' } })
    expect(closed.behavior).toBeUndefined()
    // A sent prompt is not closed afterwards.
    expect(foldPermissions(L(asked(P1), answer(P1), { t: 'sent', pid: P1, at: AT.toISOString() }, { t: 'closed', pid: P1, reason: 'restarted', at: AT.toISOString() }))[0]!.state).toBe('sent')
  })
  test('a pid is asked once; lines for an unknown pid do nothing', () => {
    const r = foldPermissions(L(asked(P1), { ...asked(P1), tool: 'Write' } as PermissionLine, answer(P2)))
    expect(r.map(x => [x.pid, x.tool])).toEqual([[P1, 'Bash']])
  })
  test('garbage is skipped: not JSON, a cut line, wrong shapes, a bad pid or request id, an unknown kind', () => {
    const lines = [
      'not json', '{"t":"asked"', '[]', 'null', '42',
      JSON.stringify({ ...asked(P1), pid: 'short' }),
      JSON.stringify({ ...asked(P1), request_id: 'ablde' }), // `l` is not in the alphabet
      JSON.stringify({ ...asked(P1), request_id: 'ABCDE' }),
      JSON.stringify({ ...asked(P1), elided: 'no' }),
      JSON.stringify({ ...asked(P1), askedAt: 'yesterday' }),
      JSON.stringify({ t: 'other', pid: P1 }),
      ...L(asked(P2)),
      JSON.stringify({ t: 'answer', pid: P2, behavior: 'maybe', by: { surface: 'chat', at: AT.toISOString() } }),
      JSON.stringify({ t: 'answer', pid: P2, behavior: 'allow', by: { surface: 'telegram', at: AT.toISOString() } }),
      JSON.stringify({ t: 'closed', pid: P2, reason: 'whatever', at: AT.toISOString() }),
    ]
    expect(foldPermissions(lines).map(r => [r.pid, r.state])).toEqual([[P2, 'pending']])
  })
  test('a line over the cap is not read', () => {
    const big = JSON.stringify({ ...asked(P1), input_preview: 'x'.repeat(MAX_LINE_BYTES) })
    expect(parsePermissionLine(big)).toBeNull()
  })
  test('pending (oldest first) and the newest 20 of all, newest first', () => {
    const pids = Array.from({ length: 25 }, (_, i) => i.toString(16).padStart(32, '0'))
    const records = foldPermissions(L(...pids.map(p => asked(p)), answer(pids[0]!)))
    const { pending, recent } = pendingAndRecent(records)
    expect(pending.length).toBe(24)
    expect(pending[0]!.pid).toBe(pids[1]!)
    expect(recent.length).toBe(20)
    expect(recent[0]!.pid).toBe(pids[24]!)
  })
  test('linesOf writes back the same state', () => {
    const records = foldPermissions(L(asked(P1), answer(P1), asked(P2, 'fghij'), { t: 'closed', pid: P2, reason: 'repeated-id', at: AT.toISOString() }))
    expect(foldPermissions(linesOf(records).map(l => JSON.stringify(l)))).toEqual(records)
  })
})

describe('a request from Claude Code', () => {
  const at = AT
  test('becomes an asked line; the request id must be Claude Code\'s shape', () => {
    expect(askedLine({ request_id: 'abcde', tool_name: 'Bash', description: 'List', input_preview: '{"command":"ls"}' }, { pid: P1, session: 's', at })).toEqual(
      { t: 'asked', pid: P1, request_id: 'abcde', session: 's', tool: 'Bash', description: 'List', input_preview: '{"command":"ls"}', elided: false, askedAt: AT.toISOString() })
    expect(askedLine({ request_id: 'abcdl', tool_name: 'Bash' }, { pid: P1, session: 's', at })).toBeNull()
    expect(askedLine({ request_id: 'abcde' }, { pid: P1, session: 's', at })).toBeNull()
    expect(askedLine(null, { pid: P1, session: 's', at })).toBeNull()
  })
  test('Claude Code\'s cut marker marks it elided', () => {
    const l = askedLine({ request_id: 'abcde', tool_name: 'Bash', description: '', input_preview: '{"command":"echo start ⋯ 1200 code points elided ⋯ end"}' }, { pid: P1, session: 's', at })!
    expect(l.elided).toBe(true)
  })
  test('a preview past our cap is cut in the middle, and marked elided', () => {
    const l = askedLine({ request_id: 'abcde', tool_name: 'Write', description: 'd', input_preview: 'H' + 'x'.repeat(MAX_PREVIEW * 2) + 'T' }, { pid: P1, session: 's', at })!
    expect(l.input_preview.length).toBeLessThanOrEqual(MAX_PREVIEW)
    expect(l.input_preview.startsWith('H')).toBe(true)
    expect(l.input_preview.endsWith('T')).toBe(true)
    expect(l.input_preview).toContain(OUR_CUT)
    expect(l.elided).toBe(true)
    expect(JSON.stringify(l).length).toBeLessThan(MAX_LINE_BYTES)
  })
  test('clipMiddle leaves a short value alone', () => {
    expect(clipMiddle('short', 100)).toEqual({ text: 'short', cut: false })
  })
})

describe('the file', () => {
  let dir: string
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'syai-permlog-')) })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  test('append and read back; no file reads as nothing', () => {
    const f = join(dir, 'permissions.jsonl')
    expect(readTail(f)).toEqual([])
    appendPermissionLine(f, asked(P1))
    appendPermissionLine(f, answer(P1))
    expect(foldPermissions(readTail(f))[0]!.state).toBe('answered')
  })
  test('a garbage line in the file does not stop the rest', () => {
    const f = join(dir, 'permissions.jsonl')
    appendPermissionLine(f, asked(P1))
    appendFileSync(f, '\u0000\u0001 not a line\n{"t":\n')
    appendPermissionLine(f, answer(P1))
    expect(foldPermissions(readTail(f))[0]!.state).toBe('answered')
  })
  test('only the end is read, and a line cut by that start is dropped', () => {
    const f = join(dir, 'permissions.jsonl')
    writeFileSync(f, L(asked(P1), asked(P2, 'fghij')).join('\n') + '\n')
    const tail = readTail(f, L(asked(P2, 'fghij'))[0]!.length + 10)
    expect(foldPermissions(tail).map(r => r.pid)).toEqual([P2])
  })
  test('a line too big to write is refused', () => {
    expect(() => appendPermissionLine(join(dir, 'p.jsonl'), { ...asked(P1), input_preview: 'x'.repeat(MAX_LINE_BYTES) } as PermissionLine)).toThrow('too large')
  })
})

describe('closed by the dashboard: answered elsewhere', () => {
  const asked = JSON.stringify({ t: 'asked', pid: '0123456789abcdef0123456789abcdef', request_id: 'abcde', session: 's', tool: 'Bash', description: '', input_preview: '{}', elided: false, askedAt: '2026-12-02T14:53:00.000Z' })
  const answer = JSON.stringify({ t: 'answer', pid: '0123456789abcdef0123456789abcdef', behavior: 'allow', by: { surface: 'chat', at: '2026-12-02T14:53:05.000Z' } })
  const closed = (o: object) => JSON.stringify({ t: 'closed', pid: '0123456789abcdef0123456789abcdef', at: '2026-12-02T14:53:09.000Z', ...o })
  test('elsewhere keeps what the transcript showed and drops an answer that decided nothing', () => {
    const [r] = foldPermissions([asked, answer, closed({ reason: 'elsewhere', behavior: 'deny' })])
    expect(r).toMatchObject({ state: 'closed', closed: { reason: 'elsewhere', behavior: 'deny' } })
    expect(r!.behavior).toBeUndefined()
    expect(foldPermissions(linesOf([r!]).map(l => JSON.stringify(l)))[0]).toEqual(r)
  })
  test('gone is a reason; a made-up reason or behavior is ignored', () => {
    expect(foldPermissions([asked, closed({ reason: 'gone' })])[0]!.closed?.reason).toBe('gone')
    expect(foldPermissions([asked, closed({ reason: 'nonsense' })])[0]!.state).toBe('pending')
    expect(foldPermissions([asked, closed({ reason: 'elsewhere', behavior: 'maybe' })])[0]!.state).toBe('pending')
  })
})
