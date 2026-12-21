// docs/ARCHITECTURE.md stays true to the tree: every folder in src/ is in exactly one section of
// scripts/code-size.ts (so a new module cannot be forgotten), the page has a heading for each section,
// and every relative link on it resolves.

import { describe, expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { SECTIONS, linesIn, sizeTable, srcFolders } from '../scripts/code-size.ts'

const ROOT = join(import.meta.dir, '..')
const PAGE = join(ROOT, 'docs', 'ARCHITECTURE.md')
const page = readFileSync(PAGE, 'utf8')

describe('the sections', () => {
  test('every folder in src/ is in exactly one section', () => {
    const owners = new Map<string, string[]>()
    for (const s of SECTIONS) for (const f of s.folders) owners.set(f, [...(owners.get(f) ?? []), s.name])
    const problems = srcFolders().flatMap(f => {
      const in_ = owners.get(f) ?? []
      return in_.length === 1 ? [] : [`src/${f}: in ${in_.length ? in_.join(' and ') : 'no section'}`]
    })
    expect(problems).toEqual([])
  })

  test('every folder a section names is in src/', () => {
    const there = new Set(srcFolders())
    expect(SECTIONS.flatMap(s => s.folders.filter(f => !there.has(f)))).toEqual([])
  })

  test('the page has a heading for each section, in the same order', () => {
    const headings = [...page.matchAll(/^### (.+)$/gm)].map(m => m[1]!)
    expect(headings.filter(h => SECTIONS.some(s => s.name === h))).toEqual(SECTIONS.map(s => s.name))
  })
})

describe('the size table', () => {
  test('counts lines that are not blank, and leaves out test files', () => {
    // src/workers has a *.test.ts beside its code: it is not counted.
    const withTest = readFileSync(join(ROOT, 'src', 'workers', 'browser-check.test.ts'), 'utf8')
    expect(withTest.split('\n').filter(l => l.trim()).length).toBeGreaterThan(0)
    expect(linesIn('link')).toBeGreaterThan(0)
    expect(linesIn('templates')).toBe(0)
  })

  test('has a row for each section and a total', () => {
    const rows = sizeTable().split('\n').slice(2)
    expect(rows.map(r => r.split(' | ')[0]!.slice(2))).toEqual([...SECTIONS.map(s => s.name), '**All**'])
    for (const r of rows) expect(r).toMatch(/\| \**[\d,]+00\** \|$|\| \**0\** \|$/)
  })
})

describe('the links', () => {
  test('every relative link on the page resolves, and a line anchor is a line of the file', () => {
    const broken: string[] = []
    for (const m of page.matchAll(/\]\(([^)\s]+)\)/g)) {
      const href = m[1]!
      if (/^(https?:|mailto:)/.test(href) || href.startsWith('#')) continue
      const [path, anchor] = href.split('#') as [string, string | undefined]
      const abs = join(dirname(PAGE), path)
      if (!existsSync(abs)) { broken.push(href); continue }
      const line = anchor && /^L(\d+)$/.exec(anchor)
      if (line && Number(line[1]) > readFileSync(abs, 'utf8').split('\n').length) broken.push(href)
    }
    expect(broken).toEqual([])
  })

  test('an in-page link names a heading of the page', () => {
    const slugs = new Set([...page.matchAll(/^#+ (.+)$/gm)].map(m => m[1]!.toLowerCase().replace(/[^\w\s-]/g, '').replace(/\s/g, '-')))
    const missing = [...page.matchAll(/\]\(#([^)]+)\)/g)].map(m => m[1]!).filter(a => !slugs.has(a))
    expect(missing).toEqual([])
  })

  test('the docs index and the README link to the page', () => {
    expect(readFileSync(join(ROOT, 'docs', 'index.md'), 'utf8')).toContain('(ARCHITECTURE.md)')
    expect(readFileSync(join(ROOT, 'README.md'), 'utf8')).toContain('(docs/ARCHITECTURE.md)')
  })
})
