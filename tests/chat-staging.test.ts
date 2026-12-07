// The chat composer stages picked files (a picture as a removable thumbnail, any other file as a
// chip) and sends them WITH the typed caption on Send, Telegram-style. Picking a file must not
// upload it at once with the caption sent separately.

import { test, expect, describe } from 'bun:test'
import { addStaged, removeStaged, sendPlan, stagedViewerItems, type StageFile } from '../src/ui/chat-staging.ts'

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
  test('any file type is staged: a picture gets a thumbnail, anything else a chip with no url', () => {
    const made: string[] = []
    const r = addStaged([], [{ name: 'x.pdf', size: 1, type: 'application/pdf' }, img('a.png'), { name: 'v.mp4', size: 5, type: 'video/mp4' }, { name: 'raw', size: 2, type: '' }], f => { made.push(f.name); return url(f) })
    expect(r.error).toBe('')
    expect(r.list.map(s => [s.file.name, s.kind, s.url])).toEqual([
      ['x.pdf', 'file', ''], ['a.png', 'image', 'blob:a.png'], ['v.mp4', 'video', 'blob:v.mp4'], ['raw', 'file', ''],
    ])
    // An object URL is made for a picture or video only, so a plain file leaves nothing to revoke.
    expect(made).toEqual(['a.png', 'v.mp4'])
  })
  test('the limits hold for any file: 10 files, 25 MB in total, each refusal named', () => {
    const files = Array.from({ length: 12 }, (_, i) => ({ name: `f${i}.zip`, size: 10, type: 'application/zip' }))
    const r = addStaged([], files, url)
    expect(r.list).toHaveLength(10)
    expect(r.error).toBe('Not added: f10.zip (max 10 per message), f11.zip (max 10 per message)')
    const big = addStaged([], [{ name: 'a.mov', size: 20 * 1024 * 1024, type: 'video/quicktime' }, { name: 'b.mov', size: 6 * 1024 * 1024, type: 'video/quicktime' }], url)
    expect(big.list.map(s => s.file.name)).toEqual(['a.mov'])
    expect(big.error).toBe('Not added: b.mov (over 26MB in total)')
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

describe('stagedViewerItems', () => {
  test('lists staged pictures and videos in order, skipping plain files', () => {
    const r = addStaged([], [img('a.png'), { name: 'x.pdf', size: 1, type: 'application/pdf' }, { name: 'v.mp4', size: 5, type: 'video/mp4' }], url)
    expect(stagedViewerItems(r.list).map(i => [i.name, i.kind, i.url])).toEqual([['a.png', 'image', 'blob:a.png'], ['v.mp4', 'video', 'blob:v.mp4']])
  })
  test('follows removal', () => {
    const r = addStaged([], [img('a.png'), img('b.png')], url)
    const left = removeStaged(r.list, r.list[0]!.key).list
    expect(stagedViewerItems(left).map(i => i.name)).toEqual(['b.png'])
  })
})
