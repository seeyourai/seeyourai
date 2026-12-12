// How an opened package file is shown (src/ui/file-view-mode.ts): default by file type, the remembered choice, front matter. All invented.

import { describe, expect, test } from 'bun:test'
import { defaultMode, isMarkdownPath, modeFor, readMode, splitFrontMatter, writeMode, type ModeStore } from '../src/ui/file-view-mode.ts'

const memory = (): ModeStore & { data: Map<string, string> } => {
  const data = new Map<string, string>()
  return { data, getItem: k => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v) } }
}

describe('default mode by file type', () => {
  test('markdown is rendered, everything else raw', () => {
    expect(defaultMode('memory/bed-layout.md')).toBe('rendered')
    expect(defaultMode('skills/garden-log/SKILL.MD')).toBe('rendered')
    expect(defaultMode('notes.markdown')).toBe('rendered')
    expect(defaultMode('mcp.json')).toBe('raw')
    expect(defaultMode('manifest')).toBe('raw')
    expect(defaultMode('md')).toBe('raw')
  })
  test('isMarkdownPath', () => {
    expect(isMarkdownPath('a/b.md')).toBe(true)
    expect(isMarkdownPath('a/b.md.json')).toBe(false)
  })
})

describe('the remembered choice', () => {
  test('nothing is remembered at first, so a .md is rendered', () => {
    const s = memory()
    expect(readMode(s)).toBeUndefined()
    expect(modeFor('a.md', readMode(s))).toBe('rendered')
  })
  test('Raw chosen once applies to the next .md; Rendered chosen again undoes it', () => {
    const s = memory()
    writeMode(s, 'raw')
    expect(modeFor('b.md', readMode(s))).toBe('raw')
    writeMode(s, 'rendered')
    expect(modeFor('b.md', readMode(s))).toBe('rendered')
  })
  test('a non-markdown file stays raw whatever was chosen', () => {
    expect(modeFor('mcp.json', 'rendered')).toBe('raw')
  })
  test('junk in storage is ignored; missing or refusing storage is harmless', () => {
    const s = memory()
    s.setItem('sya:package-file-mode', 'wide')
    expect(readMode(s)).toBeUndefined()
    expect(readMode(null)).toBeUndefined()
    const bad: ModeStore = { getItem: () => { throw new Error('no') }, setItem: () => { throw new Error('full') } }
    expect(readMode(bad)).toBeUndefined()
    expect(() => writeMode(bad, 'raw')).not.toThrow()
    expect(() => writeMode(undefined, 'raw')).not.toThrow()
  })
})

describe('splitFrontMatter', () => {
  test('splits a leading block from the body', () => {
    expect(splitFrontMatter('---\nname: Bed layout\ndescription: beds\n---\nBed 1 tomatoes.\n')).toEqual({ front: 'name: Bed layout\ndescription: beds', body: 'Bed 1 tomatoes.\n' })
  })
  test('handles CRLF, a BOM and an empty block', () => {
    expect(splitFrontMatter('﻿---\r\nname: x\r\n---\r\nBody')).toEqual({ front: 'name: x', body: 'Body' })
    expect(splitFrontMatter('---\n---\nBody')).toEqual({ front: '', body: 'Body' })
  })
  test('text without front matter is all body; a divider later in the text is not front matter', () => {
    expect(splitFrontMatter('# Title\n\n---\nnot: front\n---\n')).toEqual({ front: null, body: '# Title\n\n---\nnot: front\n---\n' })
    expect(splitFrontMatter('---\nname: never closed\n')).toEqual({ front: null, body: '---\nname: never closed\n' })
    expect(splitFrontMatter('')).toEqual({ front: null, body: '' })
  })
})
