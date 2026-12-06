// A card's description as Markdown: what is read (markdown.ts) and what is drawn
// (components/Markdown.tsx). Nothing is HTML, and a link is only ever http, https or mailto.

import { describe, expect, test } from 'bun:test'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { inlines, parseMarkdown, safeHref } from '../src/ui/markdown.ts'

const ui = (f: string) => import(`../src/ui/${f}`)
const { Markdown } = (await ui('components/Markdown.tsx')) as { Markdown: (p: { text: string }) => ReactElement | null }
const draw = (text: string) => renderToStaticMarkup(createElement(Markdown, { text }))

describe('the blocks', () => {
  test('headings, paragraphs, rules and quotes', () => {
    const b = parseMarkdown('# Title\n\nFirst line\nsecond line\n\n---\n\n> quoted\n> more')
    expect(b.map(x => x.t)).toEqual(['heading', 'p', 'hr', 'quote'])
    expect(b[1]).toEqual({ t: 'p', kids: [{ t: 'text', text: 'First line\nsecond line' }] })
  })
  test('bullet, numbered and checkbox lists', () => {
    const b = parseMarkdown('- one\n- two\n\n1. a\n2) b\n\n- [ ] todo\n- [x] done')
    expect(b.map(x => (x.t === 'list' ? (x.ordered ? 'ol' : 'ul') : x.t))).toEqual(['ul', 'ol', 'ul'])
    expect(b[2]).toMatchObject({ items: [{ checked: false }, { checked: true }] })
  })
  test('a fenced block is code, whatever is inside it; one never closed is not', () => {
    expect(parseMarkdown('```ts\nconst a = **1**\n```')).toEqual([{ t: 'code', text: 'const a = **1**', lang: 'ts' }])
    expect(parseMarkdown('```\nunclosed\nstill text').map(x => x.t)).toEqual(['p'])
  })
  test('HTML comments on a line of their own are dropped; empty text is nothing', () => {
    expect(parseMarkdown('<!-- SECTION -->\nHello')).toEqual([{ t: 'p', kids: [{ t: 'text', text: 'Hello' }] }])
    expect(parseMarkdown('')).toEqual([])
    expect(parseMarkdown('  \n\n')).toEqual([])
  })
})

describe('inline marks', () => {
  test('code, bold, italic, links and bare addresses', () => {
    expect(inlines('a `b` **c** *d* [e](https://x.test/p) f').map(x => x.t)).toEqual(['text', 'code', 'text', 'strong', 'text', 'em', 'text', 'link', 'text'])
    const bare = inlines('see https://x.test/a.')
    expect(bare[1]).toMatchObject({ t: 'link', href: 'https://x.test/a' })
    expect(bare[2]).toEqual({ t: 'text', text: '.' })
  })
  test('unfinished marks and snake_case stay text', () => {
    expect(inlines('2 * 3 and a_b_c and `open')).toEqual([{ t: 'text', text: '2 * 3 and a_b_c and `open' }])
  })
  test('only http, https and mailto are links', () => {
    expect(safeHref('https://a.test/x?y=1')).toBe('https://a.test/x?y=1')
    expect(safeHref('mailto:a@b.test')).toBe('mailto:a@b.test')
    for (const bad of ['javascript:alert(1)', 'data:text/html,hi', 'vbscript:x', '//evil.test', 'ftp://a.test', '  JaVaScRiPt:alert(1)']) expect(safeHref(bad)).toBeNull()
    expect(inlines('[x](javascript:alert(1))').some(p => p.t === 'link')).toBe(false)
  })
})

describe('what is drawn', () => {
  test('markup in the text is text, never markup', () => {
    const h = draw('<img src=x onerror=alert(1)> and <script>alert(1)</script>\n\n**<b>bold</b>**')
    expect(h).not.toContain('<img')
    expect(h).not.toContain('<script')
    expect(h).toContain('&lt;img src=x')
    expect(h).toContain('<strong>&lt;b&gt;bold&lt;/b&gt;</strong>')
  })
  test('a link opens in a new tab without leaking the page; a bad one is plain text', () => {
    const h = draw('[go](https://a.test/x) and [no](javascript:alert(1))')
    expect(h).toContain('<a class="chat-link" href="https://a.test/x" target="_blank" rel="noopener noreferrer">go</a>')
    expect(h).not.toContain('javascript:')
  })
  test('a quote in an address cannot break out of the attribute', () => {
    const h = draw('[x](https://a.test/"onmouseover="alert(1))')
    expect(h).not.toContain('"onmouseover')
    expect(h).toContain('%22onmouseover=%22')
  })
  test('lists, code and headings come out as their elements; empty is nothing', () => {
    const h = draw('## Why\n\n- one\n- [x] two\n\n```\ncode here\n```')
    expect(h).toContain('<h3 class="md-h">Why</h3>')
    expect(h).toContain('<ul class="md-list"><li>one</li>')
    expect(h).toContain('class="md-task"')
    expect(h).toContain('<pre class="md-pre"><code>code here</code></pre>')
    expect(draw('')).toBe('')
  })
})
