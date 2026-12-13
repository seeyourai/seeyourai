// Markdown (components/Markdown.tsx, react-markdown + GFM): a card's description, release notes and a
// bot's chat messages. Nothing is HTML, and a link is only ever http, https or mailto. A person's own
// chat messages stay plain text (MessageBody without `markdown`).

import { describe, expect, test } from 'bun:test'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const ui = (f: string) => import(`../src/ui/${f}`)
const { Markdown, safeHref, stableComponents } = (await ui('components/Markdown.tsx')) as {
  stableComponents: (bot: string | undefined, remote: 'load' | 'tap' | 'off') => Record<string, unknown>
  Markdown: (p: { text: string; bot?: string; compact?: boolean }) => ReactElement | null
  safeHref: (u: string) => string
}
const { MessageBody } = (await ui('components/ChatThread.tsx')) as { MessageBody: (p: { bot: string; text: string; links?: boolean; markdown?: boolean }) => unknown }
const draw = (text: string) => renderToStaticMarkup(createElement(Markdown, { text }))
const chat = (text: string, markdown?: boolean) => renderToStaticMarkup(createElement(MessageBody as never, { bot: 'helperbot', text, links: true, ...(markdown === undefined ? {} : { markdown }) }))

describe('the elements', () => {
  test('bold, italic, strikethrough and inline code', () => {
    const h = draw('a **b** *c* ~~d~~ `e`')
    expect(h).toContain('<strong>b</strong>')
    expect(h).toContain('<em>c</em>')
    expect(h).toContain('<del>d</del>')
    expect(h).toContain('<code class="chat-inline-code">e</code>')
  })
  test('headings and a rule', () => {
    const h = draw('# One\n\n## Two\n\n### Three\n\n---')
    expect(h).toContain('<h1>One</h1>')
    expect(h).toContain('<h2>Two</h2>')
    expect(h).toContain('<h3>Three</h3>')
    expect(h).toContain('<hr/>')
  })
  test('bullet, numbered, nested and task lists', () => {
    const h = draw('- one\n  - inner\n- two\n\n1. a\n2. b\n\n- [ ] todo\n- [x] done')
    expect(h).toContain('<ul>')
    expect(h).toContain('<ol>')
    expect(h).toContain('inner')
    expect(h).toContain('contains-task-list')
    expect(h).toContain('aria-label="not done"')
    expect(h).toContain('aria-label="done"')
  })
  test('a quote', () => {
    expect(draw('> quoted')).toContain('<blockquote>')
  })
  test('a fenced block is the chat code block with a Copy button, whatever is inside it', () => {
    const h = draw('```ts\nconst a = **1**\n```')
    expect(h).toContain('class="chat-code min-w-0 max-w-full"')
    expect(h).toContain('const a = **1**')
    expect(h).toContain('aria-label="Copy ts code"')
    expect(h).not.toContain('<strong>')
  })
  test('a table is wrapped so it scrolls inside its bubble', () => {
    const h = draw('| Name | Count |\n| --- | --- |\n| tea | 3 |')
    expect(h).toContain('<div class="md-table min-w-0 max-w-full overflow-x-auto"><table>')
    expect(h).toContain('<th>Name</th>')
    expect(h).toContain('<td>tea</td>')
  })
  test('empty is nothing', () => {
    expect(draw('')).toBe('')
    expect(draw('  \n\n')).toBe('')
  })
})

describe('what is never markup', () => {
  test('HTML in the text is text, never markup', () => {
    const h = draw('<img src=x onerror=alert(1)> and <script>alert(1)</script>\n\n**<b>bold</b>**')
    expect(h).not.toContain('<img')
    expect(h).not.toContain('<script')
    expect(h).not.toContain('<b>')
  })
  test('a link opens in a new tab without leaking the page; a bad one is not a link', () => {
    const h = draw('[go](https://a.test/x) and [no](javascript:alert(1)) and [mail](mailto:a@example.com)')
    expect(h).toContain('<a class="chat-link" href="https://a.test/x" target="_blank" rel="noopener noreferrer">go</a>')
    expect(h).toContain('href="mailto:a@example.com"')
    expect(h).not.toContain('javascript:')
    expect(h).toContain('no')
  })
  test('only http, https and mailto pass', () => {
    expect(safeHref('https://a.test/x?y=1')).toBe('https://a.test/x?y=1')
    for (const bad of ['javascript:alert(1)', 'data:text/html,hi', 'vbscript:x', '//evil.test', 'ftp://a.test', '  JaVaScRiPt:alert(1)', '/relative']) expect(safeHref(bad)).toBe('')
  })
  test('a quote in an address cannot break out of the attribute', () => {
    const h = draw('[x](https://a.test/"onmouseover="alert(1))')
    expect(h).not.toContain('"onmouseover')
  })
  test('a bare address is a link', () => {
    expect(draw('see https://x.test/a now')).toContain('href="https://x.test/a"')
  })
})

describe('in the chat', () => {
  test('a bot message is Markdown, with its attachment marker still an attachment', () => {
    const h = chat('Done: **three** files\n\n- a\n- b\n\n[attached image: /nowhere/pic.png]', true)
    expect(h).toContain('<strong>three</strong>')
    expect(h).toContain('<li>a</li>')
    expect(h).toContain(' md-chat"')
  })
  test('the person\'s own message stays plain text', () => {
    const h = chat('I **really** want `this`', false)
    expect(h).toContain('**really**')
    expect(h).not.toContain('<strong>')
    expect(chat('I **really** want this')).toContain('**really**')
  })
})

describe('a re-render keeps the DOM (a text selection in a bubble survives a poll)', () => {
  test('the same bot and mode give the very same component types, so React does not remount paragraphs', () => {
    const a = stableComponents('helperbot', 'load')
    expect(stableComponents('helperbot', 'load')).toBe(a)
    expect(a.p).toBe(stableComponents('helperbot', 'load').p)
    expect(stableComponents('otherbot', 'load')).not.toBe(a)
    expect(stableComponents('helperbot', 'tap')).not.toBe(a)
  })
})

describe('bare host names in a message', () => {
  test('link to https, opening a new tab safely; punctuation stays outside', () => {
    const h = chat('sign up at example-agent.com and open filings.example.gov.', true)
    expect(h).toContain('<a class="chat-link" href="https://example-agent.com/" target="_blank" rel="noopener noreferrer">example-agent.com</a>')
    expect(h).toContain('href="https://filings.example.gov/"')
    expect(h).toContain('filings.example.gov</a>.')
  })
  test('not file names, versions, emails, inline code, code blocks or text already in a link', () => {
    const h = chat('edit index.ts and README.md, v2026.12.97, me@example.com, `example.com`, [docs.example.org](https://example.net/x)\n\n```\nexample.org\n```', true)
    expect(h).not.toContain('href="https://index.ts')
    expect(h).not.toContain('href="https://readme.md')
    expect(h).not.toContain('href="https://v2026')
    expect(h).not.toContain('href="https://example.com/"')
    expect(h).not.toContain('href="https://example.org/"')
    expect(h).not.toContain('href="https://docs.example.org')
    expect(h).toContain('href="mailto:me@example.com"')
    expect((h.match(/<a /g) ?? []).length).toBe(2)
  })
  test('Markdown without a bot links them too', () => {
    expect(draw('visit example.com')).toContain('href="https://example.com/"')
  })
})
