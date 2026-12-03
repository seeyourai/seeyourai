// The chat composer stages picked pictures (removable thumbnails) and sends
// them WITH the typed caption on Send, Telegram-style. Picking a
// picture must not upload it at once with the caption sent separately.

import { test, expect, describe } from 'bun:test'
import { addStaged, removeStaged, sendPlan, type StageFile } from '../src/ui/chat-staging.ts'

const img = (name: string, size = 1000): StageFile => ({ name, size, type: 'image/png' })
const url = (f: StageFile) => `blob:${f.name}`

describe('addStaged', () => {
  test('pictures are staged with a thumbnail url, in pick order', () => {
    const r = addStaged([], [img('a.png'), img('b.png')], url)
    expect(r.error).toBe('')
    expect(r.list.map(s => [s.file.name, s.url])).toEqual([['a.png', 'blob:a.png'], ['b.png', 'blob:b.png']])
    expect(new Set(r.list.map(s => s.key)).size).toBe(2)
  })
  test('adds to what is already staged', () => {
    const one = addStaged([], [img('a.png')], url).list
    expect(addStaged(one, [img('b.png')], url).list.map(s => s.file.name)).toEqual(['a.png', 'b.png'])
  })
  test('a non-picture is refused by name, the rest still staged', () => {
    const r = addStaged([], [{ name: 'x.pdf', size: 1, type: 'application/pdf' }, img('a.png')], url)
    expect(r.list.map(s => s.file.name)).toEqual(['a.png'])
    expect(r.error).toContain('x.pdf')
  })
  test('the count cap and the size cap are enforced, never silently', () => {
    const r = addStaged([], [img('a'), img('b'), img('c')], url, { maxFiles: 2 })
    expect(r.list).toHaveLength(2)
    expect(r.error).toContain('c')
    const s = addStaged([], [img('big', 900), img('more', 200)], url, { maxBytes: 1000 })
    expect(s.list.map(x => x.file.name)).toEqual(['big'])
    expect(s.error).toContain('more')
  })
  test('does not mutate the input list', () => {
    const base = addStaged([], [img('a')], url).list
    addStaged(base, [img('b')], url)
    expect(base).toHaveLength(1)
  })
})

describe('removeStaged', () => {
  test('removes by key and hands back the item (to revoke its url)', () => {
    const list = addStaged([], [img('a'), img('b')], url).list
    const r = removeStaged(list, list[0]!.key)
    expect(r.list.map(s => s.file.name)).toEqual(['b'])
    expect(r.removed?.url).toBe('blob:a')
  })
  test('an unknown key changes nothing', () => {
    const list = addStaged([], [img('a')], url).list
    expect(removeStaged(list, 'nope')).toEqual({ list, removed: null })
  })
})

describe('sendPlan', () => {
  const staged = addStaged([], [img('a')], url).list
  test('pictures + caption go together as ONE attach', () => {
    expect(sendPlan('  look at this ', staged)).toEqual({ kind: 'attach', caption: 'look at this' })
  })
  test('pictures alone', () => {
    expect(sendPlan('', staged)).toEqual({ kind: 'attach', caption: '' })
  })
  test('text alone is a plain send', () => {
    expect(sendPlan(' hi ', [])).toEqual({ kind: 'text', text: 'hi' })
  })
  test('nothing to send', () => {
    expect(sendPlan('   ', [])).toEqual({ kind: 'none' })
  })
})
