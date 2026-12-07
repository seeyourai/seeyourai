// Taps on canvas Buttons waiting for the bot: each locks only its own group, several can wait at once,
// and a redraw clears just what it touched. Pure rules with the clock passed in; no sleeping.

import { describe, expect, test } from 'bun:test'

const P = (await import('../src/ui/canvas/pending.ts')) as typeof import('../src/ui/canvas/pending.ts')
const { startPending, addPending, viewOf, canTap, settle, nextExpiry, pendingLine, groupOf, PENDING_MS } = P

const T0 = Date.parse('2026-12-05T10:00:00.000Z')
const S = 's1'

/** Three questions, each a Row of two Buttons under a Text, all in one Column under the root. */
const comps = (over: Record<string, Record<string, unknown>> = {}) => {
  const base: Record<string, unknown>[] = [
    { id: 'root', component: 'Column', children: ['q1', 'r1', 'q2', 'r2', 'q3', 'r3'] },
    ...[1, 2, 3].flatMap(n => [
      { id: `q${n}`, component: 'Text', text: `Question ${n}` },
      { id: `r${n}`, component: 'Row', children: [`a${n}`, `b${n}`] },
      { id: `a${n}`, component: 'Button', child: `ta${n}`, action: { event: { name: 'pick', context: { q: n, v: 'yes' } } } },
      { id: `b${n}`, component: 'Button', child: `tb${n}`, action: { event: { name: 'pick', context: { q: n, v: 'no' } } } },
      { id: `ta${n}`, component: 'Text', text: 'Yes' },
      { id: `tb${n}`, component: 'Text', text: 'No' },
    ]),
  ]
  return [
    { version: '1.0', createSurface: { surfaceId: S } },
    { version: '1.0', updateComponents: { surfaceId: S, components: base.map(c => ({ ...c, ...(over[c.id as string] ?? {}) })) } },
  ]
}
const M = comps()
const tapOn = (id: string, at = T0, messages: readonly unknown[] = M, epoch = 1) => startPending(at, epoch, S, id, 'Yes', messages)

describe('a group is the Buttons one container holds', () => {
  test('a Row of two choices: each is the other\'s sibling', () => {
    expect(groupOf(M, S, 'a1')).toMatchObject({ parent: 'r1', siblings: ['b1'] })
    expect(groupOf(M, S, 'b2')).toMatchObject({ parent: 'r2', siblings: ['a2'] })
  })
  test('a Button directly under the root stands alone', () => {
    const flat = [{ version: '1.0', updateComponents: { surfaceId: S, components: [
      { id: 'root', component: 'Column', children: ['x', 'y'] },
      { id: 'x', component: 'Button', child: 't' }, { id: 'y', component: 'Button', child: 't' }, { id: 't', component: 'Text', text: 'hi' },
    ] } }]
    expect(groupOf(flat, S, 'x')).toMatchObject({ parent: null, siblings: [] })
  })
  test('text beside the Buttons is not a Button to turn off; an unknown Button stands alone', () => {
    const m = comps({ r1: { children: ['q1', 'a1', 'b1'] } })
    expect(groupOf(m, S, 'a1').siblings).toEqual(['b1'])
    expect(groupOf(M, S, 'nope')).toMatchObject({ parent: null, siblings: [] })
  })
})

describe('a tap locks only its own group', () => {
  const one = addPending([], tapOn('a1'))
  test('the tapped Button is sent, its sibling off, everything else free', () => {
    const v = viewOf(one, 1, T0 + 1_000)
    expect(v.sent).toEqual(['a1'])
    expect(v.locked).toEqual(['b1'])
    for (const id of ['a2', 'b2', 'a3', 'b3']) expect(canTap(one, 1, id, T0 + 1_000)).toBe(true)
    expect(canTap(one, 1, 'a1', T0 + 1_000)).toBe(false)
    expect(canTap(one, 1, 'b1', T0 + 1_000)).toBe(false)
  })
  test('several taps wait at once, each its own entry', () => {
    const two = addPending(one, tapOn('b2', T0 + 2_000))
    const v = viewOf(two, 1, T0 + 3_000)
    expect(v.sent).toEqual(['a1', 'b2'])
    expect(v.locked.sort()).toEqual(['a2', 'b1'])
    expect(v.waiting).toHaveLength(2)
    expect(canTap(two, 1, 'a3', T0 + 3_000)).toBe(true)
  })
  test('a Button under the root locks only itself', () => {
    const flat = [{ version: '1.0', updateComponents: { surfaceId: S, components: [
      { id: 'root', component: 'Column', children: ['x', 'y'] }, { id: 'x', component: 'Button' }, { id: 'y', component: 'Button' },
    ] } }]
    const l = addPending([], startPending(T0, 1, S, 'x', null, flat))
    expect(viewOf(l, 1, T0).locked).toEqual([])
    expect(canTap(l, 1, 'y', T0)).toBe(true)
  })
})

describe('a wait ends', () => {
  const two = addPending(addPending([], tapOn('a1')), tapOn('a2', T0 + 5_000))
  test('a new surface (a new epoch) clears every wait', () => {
    expect(settle(two, M, comps(), 2)).toEqual([])
    expect(viewOf(two, 2, T0 + 1_000).sent).toEqual([])
  })
  test('an update that touches one group clears that group only', () => {
    const after = [...M, { version: '1.0', updateComponents: { surfaceId: S, components: [{ id: 'ta1', component: 'Text', text: 'Yes, thanks' }] } }]
    expect(settle(two, M, after, 1).map(p => p.componentId)).toEqual(['a2'])
  })
  test('removing the container, or changing a sibling, clears the group', () => {
    const gone = [...M, { version: '1.0', updateComponents: { surfaceId: S, components: [{ id: 'r1', component: 'Row', children: ['a1'] }] } }]
    expect(settle(two, M, gone, 1).map(p => p.componentId)).toEqual(['a2'])
    const sib = [...M, { version: '1.0', updateComponents: { surfaceId: S, components: [{ id: 'b2', component: 'Button', child: 'tb2', action: { event: { name: 'other' } } }] } }]
    expect(settle(two, M, sib, 1).map(p => p.componentId)).toEqual(['a1'])
  })
  test('an update that touches neither keeps both; so does one that changes nothing', () => {
    const away = [...M, { version: '1.0', updateComponents: { surfaceId: S, components: [{ id: 'q3', component: 'Text', text: 'Question three?' }] } }]
    expect(settle(two, M, away, 1)).toHaveLength(2)
    expect(settle(two, M, [...M, M[1]], 1)).toHaveLength(2)
  })
  test('after a minute the group is free again, per tap', () => {
    const t = T0 + PENDING_MS
    const v = viewOf(two, 1, t)
    expect(v.sent).toEqual(['a2'])
    expect(v.timedOut).toBe(true)
    expect(canTap(two, 1, 'b1', t)).toBe(true)
    expect(canTap(two, 1, 'b2', t)).toBe(false)
    expect(nextExpiry(two, 1, t)).toBe(T0 + 5_000 + PENDING_MS)
    expect(nextExpiry(two, 1, T0 + 5_000 + PENDING_MS)).toBeNull()
  })
  test('tapping a timed-out Button again replaces its old entry', () => {
    const again = addPending(two, tapOn('a1', T0 + PENDING_MS))
    expect(again.filter(p => p.componentId === 'a1')).toHaveLength(1)
  })
})

describe('the words', () => {
  const one = addPending([], tapOn('a1'))
  test('one tap names the Button\'s text and the bot', () => {
    expect(pendingLine(viewOf(one, 1, T0), 'helperbot')).toBe('Sent: "Yes" · waiting for helperbot…')
  })
  test('several count the answers', () => {
    const two = addPending(one, tapOn('a2'))
    expect(pendingLine(viewOf(two, 1, T0), 'helperbot')).toBe('2 answers sent · waiting for helperbot…')
  })
  test('an unknown label is not named by its event; nothing waiting says nothing', () => {
    expect(pendingLine(viewOf([startPending(T0, 1, S, 'a1', null, M)], 1, T0), 'helperbot')).toBe('Sent your tap · waiting for helperbot…')
    expect(pendingLine(viewOf([], 1, T0), 'helperbot')).toBeNull()
  })
  test('timed out', () => {
    expect(pendingLine(viewOf(one, 1, T0 + PENDING_MS), 'helperbot')).toBe('No answer yet. You can tap again.')
  })
})
