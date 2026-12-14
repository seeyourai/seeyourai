// Files that arrive by paste or drag-and-drop, as the composer receives them.

import { describe, expect, test } from 'bun:test'
import { dragDepth, dragHasFiles, filesFromTransfer } from '../src/ui/chat-transfer.ts'
import { addTransferred } from '../src/ui/chat-staging.ts'

interface F { name: string; size: number; type: string }
const f = (name: string, type = 'image/png', size = 100): F => ({ name, size, type })
const item = (file: F | null, dir = false, entryName = file?.name ?? '') => ({
  kind: 'file', getAsFile: () => file, webkitGetAsEntry: () => ({ isDirectory: dir, name: entryName }),
})

describe('filesFromTransfer', () => {
  test('a clipboard screenshot is one image file', () => {
    expect(filesFromTransfer<F>({ files: [f('image.png')] }).files.map(x => x.name)).toEqual(['image.png'])
  })
  test('files and items are both read; items alone are used when files is empty (some browsers)', () => {
    expect(filesFromTransfer<F>({ files: [f('a.pdf', 'application/pdf')], items: [item(f('b.png'))] }).files.map(x => x.name)).toEqual(['a.pdf', 'b.png'])
    expect(filesFromTransfer<F>({ files: [], items: [item(f('b.png'))] }).files.map(x => x.name)).toEqual(['b.png'])
  })
  test('an image only in items (Chrome screenshot copy) with text/html beside it is attached', () => {
    const html = { kind: 'string', getAsFile: () => null }
    expect(filesFromTransfer<F>({ files: [], items: [html, item(f('image.png'))] }).files.map(x => x.name)).toEqual(['image.png'])
  })
  test('an item the files list lacks is added; one it has is not repeated', () => {
    const got = filesFromTransfer<F>({ files: [f('a.png')], items: [item(f('a.png')), item(f('b.png', 'image/png', 7))] })
    expect(got.files.map(x => x.name)).toEqual(['a.png', 'b.png'])
  })
  test('an item with no entry (no webkitGetAsEntry) still counts', () => {
    expect(filesFromTransfer<F>({ files: [], items: [{ kind: 'file', getAsFile: () => f('shot.png') }] }).files).toHaveLength(1)
  })
  test('a string item (pasted text) is not a file', () => {
    expect(filesFromTransfer<F>({ files: [], items: [{ kind: 'string', getAsFile: () => null }] })).toEqual({ files: [], folders: [] })
  })
  test('a dropped folder is reported, not sent', () => {
    const got = filesFromTransfer<F>({ files: [f('photos', ''), f('a.png')], items: [item(f('photos', ''), true), item(f('a.png'))] })
    expect(got.folders).toEqual(['photos'])
    expect(got.files.map(x => x.name)).toEqual(['a.png'])
  })
  test('nothing at all', () => {
    expect(filesFromTransfer<F>(null)).toEqual({ files: [], folders: [] })
    expect(filesFromTransfer<F>({})).toEqual({ files: [], folders: [] })
  })
})

describe('dragHasFiles', () => {
  test('only a drag that carries files', () => {
    expect(dragHasFiles({ types: ['text/plain'] })).toBe(false)
    expect(dragHasFiles({ types: ['text/uri-list', 'Files'] })).toBe(true)
    expect(dragHasFiles(null)).toBe(false)
    expect(dragHasFiles({ types: ['text/uri-list'], items: [{ kind: 'file', getAsFile: () => null }] })).toBe(true)
    expect(dragHasFiles({ types: ['text/plain'], items: [{ kind: 'string', getAsFile: () => null }] })).toBe(false)
  })
})

describe('dragDepth', () => {
  test('enter/leave pairs on children keep the highlight on until the drag really leaves', () => {
    let d = 0
    d = dragDepth(d, 'enter') // the chat
    d = dragDepth(d, 'enter') // a bubble inside it
    d = dragDepth(d, 'leave') // the chat's leave fires on moving into the bubble
    expect(d).toBe(1)
    d = dragDepth(d, 'leave')
    expect(d).toBe(0)
  })
  test('never below 0; a drop clears it', () => {
    expect(dragDepth(0, 'leave')).toBe(0)
    expect(dragDepth(3, 'drop')).toBe(0)
  })
})

describe('staging what was pasted or dropped', () => {
  const url = (x: F) => `blob:${x.name}`
  test('a paste of a picture and a drop of a PDF both stage, mixed in one message', () => {
    const a = addTransferred([], filesFromTransfer<F>({ files: [f('image.png')] }), url)
    const b = addTransferred(a.list, filesFromTransfer<F>({ files: [f('menu.pdf', 'application/pdf', 20_000)] }), url)
    expect(b.error).toBe('')
    expect(b.list.map(s => [s.file.name, s.kind, s.url])).toEqual([['image.png', 'image', 'blob:image.png'], ['menu.pdf', 'file', '']])
  })
  test('a folder in the drop is named in the error, the files still stage', () => {
    const r = addTransferred([], { files: [f('a.png')], folders: ['photos'] }, url)
    expect(r.list).toHaveLength(1)
    expect(r.error).toBe('Not added: photos (a folder)')
  })
  test('limits and folders are reported together', () => {
    const r = addTransferred([], { files: [f('a'), f('b')], folders: ['d'] }, url, { maxFiles: 1 })
    expect(r.error).toBe('Not added: b (max 1 per message), d (a folder)')
  })
})
