// An open page heals itself: gap fill after a reconnect, no duplicates, the safety poll, the update
// banner and the rule for reloading without losing a draft.

import { test, expect, describe } from 'bun:test'
import {
  BACKSTOP_MS, DOWN_POLL_MS, IDLE_RELOAD_MS, canAutoReload, freshLines, gapAction, mergeFresh, healthVersion, noVersionYet, pollDue, readGate, seeVersion, socketWanted, updatedLine,
} from '../src/ui/page-heal.ts'
import { createDraftStore } from '../src/ui/chat-drafts.ts'

const line = (id: string) => ({ id, text: id })

describe('gap fill after a reconnect', () => {
  test('a read after the gap yields exactly the lines missed, in order', () => {
    const seen = new Set(['m1', 'm2', 'm3'])
    const read = ['m1', 'm2', 'm3', 'm4', 'm5', 'm6'].map(line)
    expect(freshLines(read, seen).map(m => m.id)).toEqual(['m4', 'm5', 'm6'])
  })
  test('a read that meets what is held merges', () => {
    const seen = new Set(['m1', 'm2'])
    expect(gapAction({ heldCount: 2, readIds: ['m2', 'm3'], seen, readSize: 100 })).toBe('merge')
  })
  test('a full read that meets nothing held means the gap is bigger than a read: start again', () => {
    const seen = new Set(['old1', 'old2'])
    const ids = Array.from({ length: 100 }, (_, i) => `new${i}`)
    expect(gapAction({ heldCount: 2, readIds: ids, seen, readSize: 100 })).toBe('restart')
  })
  test('a short read that meets nothing is just new lines, not a gap; nothing held is never a gap', () => {
    expect(gapAction({ heldCount: 2, readIds: ['x'], seen: new Set(['a']), readSize: 100 })).toBe('merge')
    expect(gapAction({ heldCount: 0, readIds: Array.from({ length: 100 }, (_, i) => `n${i}`), seen: new Set(), readSize: 100 })).toBe('merge')
  })
})

describe('no duplicates', () => {
  test('lines already held are not added again', () => {
    expect(freshLines([line('a'), line('b')], new Set(['a', 'b']))).toEqual([])
  })
  test('an id repeated inside one read is added once', () => {
    expect(freshLines([line('a'), line('a'), line('b')], new Set()).map(m => m.id)).toEqual(['a', 'b'])
  })
  test('reading twice in a row (socket replay plus the read) adds nothing the second time', () => {
    const seen = new Set<string>()
    const first = freshLines([line('a'), line('b')], seen)
    for (const m of first) seen.add(m.id)
    expect(freshLines([line('a'), line('b')], seen)).toEqual([])
  })
})

describe('the safety poll', () => {
  test('down: due after the short interval', () => {
    expect(pollDue({ open: false, lastReadAt: 0, now: DOWN_POLL_MS - 1 })).toBe(false)
    expect(pollDue({ open: false, lastReadAt: 0, now: DOWN_POLL_MS })).toBe(true)
  })
  test('open: only as a slow backstop, so a socket that is open and dead is still caught', () => {
    expect(pollDue({ open: true, lastReadAt: 0, now: DOWN_POLL_MS * 2 })).toBe(false)
    expect(pollDue({ open: true, lastReadAt: 0, now: BACKSTOP_MS })).toBe(true)
  })
})

describe('the update banner', () => {
  test('reads the version from /healthz and ignores junk', () => {
    expect(healthVersion({ ok: true, version: '2026.12.22' })).toBe('2026.12.22')
    expect(healthVersion({ ok: true })).toBeNull()
    expect(healthVersion({ version: '<b>x</b>' })).toBeNull()
    expect(healthVersion(null)).toBeNull()
  })
  test('the first version seen is the baseline: no banner', () => {
    expect(seeVersion(noVersionYet, '2026.12.22')).toEqual({ baseline: '2026.12.22', updatedTo: null })
  })
  test('the same version again: no banner; a failed read changes nothing', () => {
    const s = seeVersion(noVersionYet, '2026.12.22')
    expect(seeVersion(s, '2026.12.22').updatedTo).toBeNull()
    expect(seeVersion(s, null)).toBe(s)
  })
  test('a new version shows the banner, and keeps showing until the page reloads', () => {
    const s = seeVersion(seeVersion(noVersionYet, '2026.12.22'), '2026.12.23')
    expect(s.updatedTo).toBe('2026.12.23')
    expect(updatedLine(s.updatedTo!)).toBe('Updated to v2026.12.23')
    expect(seeVersion(s, '2026.12.23').updatedTo).toBe('2026.12.23')
  })
  test('a version already starting with v is not doubled', () => {
    expect(updatedLine('v2026.12.23')).toBe('Updated to v2026.12.23')
  })
})

describe('reloading without losing a draft', () => {
  const quiet = { idleMs: IDLE_RELOAD_MS, draft: false, typing: false }
  test('idle with nothing typed: reload', () => expect(canAutoReload(quiet)).toBe(true))
  test('in use: no', () => expect(canAutoReload({ ...quiet, idleMs: IDLE_RELOAD_MS - 1 })).toBe(false))
  test('an unsent draft: never', () => expect(canAutoReload({ ...quiet, idleMs: 3_600_000, draft: true })).toBe(false))
  test('text in the focused box: never', () => expect(canAutoReload({ ...quiet, idleMs: 3_600_000, typing: true })).toBe(false))
  test('a call on: never', () => expect(canAutoReload({ ...quiet, busy: true })).toBe(false))
  test('the draft store says whether any box holds text', () => {
    const d = createDraftStore()
    expect(d.any()).toBe(false)
    d.set('helperbot', 'main', 'half a thought')
    expect(d.any()).toBe(true)
    d.set('helperbot', 'main', '  ')
    expect(d.any()).toBe(false)
  })
})

describe('socketWanted', () => {
  test('a shown page keeps its live socket', () => {
    expect(socketWanted({ hidden: false, inCall: false })).toBe(true)
  })
  test('a hidden page (app in the background, screen off) closes it, so nothing is pushed to a sleeping phone', () => {
    expect(socketWanted({ hidden: true, inCall: false })).toBe(false)
  })
  test('a call keeps it, screen off or not', () => {
    expect(socketWanted({ hidden: true, inCall: true })).toBe(true)
  })
})

describe('readGate', () => {
  test('a read is not started while the last one waits, and may be once it is done', () => {
    const g = readGate()
    expect(g.begin(0)).toBe(true)
    expect(g.begin(4_000)).toBe(false)
    expect(g.begin(8_000)).toBe(false)
    g.end()
    expect(g.begin(8_001)).toBe(true)
  })
  test('a read lost for too long no longer blocks', () => {
    const g = readGate(20_000)
    expect(g.begin(0)).toBe(true)
    expect(g.begin(19_999)).toBe(false)
    expect(g.begin(20_000)).toBe(true)
  })
})

describe('mergeFresh', () => {
  const l = (id: string, n: number) => ({ id, ts: new Date(Date.UTC(2026, 0, 1, 0, n)).toISOString() })
  test('newer lines go at the end', () => {
    expect(mergeFresh([l('a', 1)], [l('b', 2), l('c', 3)]).map(m => m.id)).toEqual(['a', 'b', 'c'])
  })
  test('old lines replayed after a newer read take their place, not the end', () => {
    const held = [l('m3', 3), l('m4', 4)]
    expect(mergeFresh(held, [l('m1', 1), l('m2', 2)]).map(m => m.id)).toEqual(['m1', 'm2', 'm3', 'm4'])
  })
})
