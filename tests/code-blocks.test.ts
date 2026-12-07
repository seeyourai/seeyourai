// Code in a message: what is read (chat-code.ts: fences, `inline code`), what the highlighter
// returns (highlight-entry.ts: tokens, never markup) and what is drawn (CodeBlock, LinkedText).
// Code is inert: whatever a block holds is text on the page.

import { describe, expect, test } from 'bun:test'
import { createElement, type ComponentType } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { splitCode, splitInlineCode, stripCodeMarks } from '../src/ui/chat-code.ts'
import { highlight, languageOf, tokensOf } from '../src/ui/highlight-entry.ts'

// Components are loaded by a path built at run time: the server's TypeScript config has no DOM library, and they use it.
const ui = (f: string) => import(`../src/ui/${f}`)
const { CodeBlock, Tokens } = (await ui('components/CodeBlock.tsx')) as { CodeBlock: ComponentType<{ code: string; copy: string; lang?: string }>; Tokens: ComponentType<{ tokens: { text: string; cls?: string }[] | null; code: string }> }
const { LinkedText } = (await ui('components/LinkedText.tsx')) as { LinkedText: ComponentType<{ text: string; links: boolean }> }
const { RichText } = (await ui('components/RichText.tsx')) as { RichText: ComponentType<{ text: string }> }

describe('fences', () => {
  test('a language tag, and ~~~ fences', () => {
    expect(splitCode('```kotlin\nval a = 1\n```')).toEqual([{ kind: 'code', code: 'val a = 1', copy: 'val a = 1', lang: 'kotlin' }])
    expect(splitCode('~~~py\nprint(1)\n~~~')).toEqual([{ kind: 'code', code: 'print(1)', copy: 'print(1)', lang: 'py' }])
  })
  test('a longer fence holds a shorter one; a different mark does not close it', () => {
    expect(splitCode('````md\n```ts\nx\n```\n````')).toEqual([{ kind: 'code', code: '```ts\nx\n```', copy: '```ts\nx\n```', lang: 'md' }])
    expect(splitCode('~~~\na\n```\nb\n~~~')).toEqual([{ kind: 'code', code: 'a\n```\nb', copy: 'a\n```\nb' }])
  })
  test('a fence indented inside a list is taken out of its indent', () => {
    const [text, code, after] = splitCode('1. Do this:\n   ```bash\n   echo hi\n     deeper\n   ```\n2. Then that')
    expect(text).toEqual({ kind: 'text', text: '1. Do this:' })
    expect(code).toEqual({ kind: 'code', code: 'echo hi\n  deeper', copy: 'echo hi\n  deeper', lang: 'bash' })
    expect(after).toEqual({ kind: 'text', text: '2. Then that' })
  })
  test('a fence with no closing line runs to the end; an empty one is nothing', () => {
    expect(splitCode('a\n```ts\nconst x = 1\nconst y')).toEqual([{ kind: 'text', text: 'a' }, { kind: 'code', code: 'const x = 1\nconst y', copy: 'const x = 1\nconst y', lang: 'ts' }])
    expect(splitCode('a\n```\n```\nb').map(p => p.kind)).toEqual(['text'])
  })
})

describe('inline code', () => {
  test('a span, a double-backtick span holding a backtick, an unclosed one', () => {
    expect(splitInlineCode('run `ls -la` now')).toEqual([{ kind: 'text', text: 'run ' }, { kind: 'code', code: 'ls -la' }, { kind: 'text', text: ' now' }])
    expect(splitInlineCode('use `` like `this` `` ok')).toEqual([{ kind: 'text', text: 'use ' }, { kind: 'code', code: 'like `this`' }, { kind: 'text', text: ' ok' }])
    expect(splitInlineCode('a ` b')).toEqual([{ kind: 'text', text: 'a ` b' }])
    expect(splitInlineCode('a `b\nc` d')).toEqual([{ kind: 'text', text: 'a `b\nc` d' }])
  })
  test('previews lose the marks', () => {
    expect(stripCodeMarks('Run `bun test` and ``a `b` c``')).toBe('Run bun test and a `b` c')
    expect(stripCodeMarks('see:\n```ts\nx\n```')).toBe('see:\nx')
  })
  test('drawn as code, in LinkedText with links on or off; an address inside it stays plain', () => {
    const on = renderToStaticMarkup(createElement(LinkedText, { text: 'try `x --help` or https://x.test/a', links: true }))
    expect(on).toContain('<code class="chat-inline-code">x --help</code>')
    expect(on).toContain('href="https://x.test/a"')
    expect(renderToStaticMarkup(createElement(LinkedText, { text: 'try `x`', links: false }))).toContain('<code class="chat-inline-code">x</code>')
    expect(renderToStaticMarkup(createElement(LinkedText, { text: '`https://x.test/a`', links: true }))).not.toContain('<a ')
  })
  test('RichText: a fenced block and the words around it', () => {
    const html = renderToStaticMarkup(createElement(RichText, { text: 'Use `a`:\n```json\n{"a":1}\n```' }))
    expect(html).toContain('chat-inline-code')
    expect(html).toContain('chat-code-lang')
    expect(html).toContain('Copy')
  })
})

describe('the highlighter', () => {
  test('knows the languages fences name; no tag or an unknown one is plain, never guessed', () => {
    for (const t of ['ts', 'TypeScript', 'js', 'json', 'sh', 'bash', 'python', 'kotlin', 'swift', 'yaml', 'diff', 'md', 'css', 'html']) expect(languageOf(t)).not.toBeNull()
    expect(languageOf(undefined)).toBeNull()
    expect(languageOf('klingon')).toBeNull()
    expect(highlight('const a = 1', undefined)).toBeNull()
  })
  test('tokens carry the exact text back, with classes on the pieces', () => {
    const code = 'const name: string = "demo-host" // hi\nfunction f(a) { return a < 2 && 1 }'
    const t = highlight(code, 'ts')!
    expect(t.map(x => x.text).join('')).toBe(code)
    expect(t.find(x => x.text === 'const')?.cls).toBe('keyword')
    expect(t.find(x => x.text === '"demo-host"')?.cls).toBe('string')
  })
  test('markup in the markup is read as text: entities come back, nothing else is a tag', () => {
    expect(tokensOf('a &lt;b&gt; &amp; <span class="hljs-string">&quot;x&quot;</span>')).toEqual([{ text: 'a <b> & ' }, { text: '"x"', cls: 'string' }])
  })
})

describe('code is inert', () => {
  const evil = '<script>alert(1)</script>\n<img src=x onerror="alert(2)">'
  test('a block, plain and highlighted, draws escaped text', () => {
    const plain = renderToStaticMarkup(createElement(CodeBlock, { code: evil, copy: evil }))
    const colored = renderToStaticMarkup(createElement(Tokens, { tokens: highlight(evil, 'html'), code: evil }))
    for (const html of [plain, colored]) {
      expect(html).not.toContain('<script')
      expect(html).not.toContain('<img')
      expect(html).not.toContain('onerror="')
      // Every tag left is one of ours (a span, the block's own parts); the code's are text.
      expect((html.match(/<[a-z]+/g) ?? []).every(t => ['<span', '<div', '<pre', '<code', '<button'].includes(t))).toBe(true)
    }
    expect(plain).toContain('&lt;script&gt;')
    expect(plain).toContain('&lt;img src=x onerror=')
    // and across every language, the text out is the text in
    for (const l of ['ts', 'json', 'bash', 'python', 'kotlin', 'swift', 'yaml', 'diff', 'md', 'css', 'html']) {
      expect(highlight(evil, l)!.map(x => x.text).join('')).toBe(evil)
    }
  })
  test('Copy copies the raw code; the label names the language', () => {
    const html = renderToStaticMarkup(createElement(CodeBlock, { code: 'a < b', copy: 'a < b', lang: 'ts' }))
    expect(html).toContain('>Copy<')
    expect(html).toContain('aria-label="Copy ts code"')
    expect(html).toContain('<span class="chat-code-lang" aria-hidden="true">ts</span>')
  })
  test('inline code and a message holding markup', () => {
    const html = renderToStaticMarkup(createElement(LinkedText, { text: '`<img src=x onerror=1>`', links: true }))
    expect(html).not.toContain('<img')
    expect(html).toContain('&lt;img')
  })
})

describe('Telegram, mail and schedule bubbles', () => {
  test('a Telegram message: an http link is a link, code is code', async () => {
    const { TelegramBubble } = (await ui('components/ChatThread.tsx')) as { TelegramBubble: ComponentType<{ bot: string; item: unknown; youLabel: string; botLabel: string }> }
    const item = { key: 't1', ts: '2026-12-02T14:50:00.000Z', source: 'telegram', direction: 'out', text: 'Open http://demo-host:4300/page.html and run `bun test`:\n```bash\nbun test\n```' }
    const html = renderToStaticMarkup(createElement(TelegramBubble, { bot: 'helperbot', item, youLabel: 'you', botLabel: 'helperbot' }))
    expect(html).toContain('href="http://demo-host:4300/page.html"')
    expect(html).toContain('<code class="chat-inline-code">bun test</code>')
    expect(html).toContain('chat-code-lang')
    expect(html).not.toContain('`')
  })
})
