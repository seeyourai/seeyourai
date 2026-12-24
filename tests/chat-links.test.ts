// Links in chat messages: the pure splitter (src/ui/chat-links.ts) and what the
// message body actually renders with it — links in plain text, literal text in
// code blocks, plain text everywhere when the page has links off.

import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { proposalHref } from '../src/lib/core/proposal-link.ts'
import { safeHref, splitLinks, trimTrailing, type LinkPart } from '../src/ui/chat-links.ts'
const { Markdown } = await import(['..', 'src', 'ui', 'components', 'Markdown.tsx'].join('/'))
import { hasCapability, PROFILES } from '../packages/talk-sdk/src/browser/profiles.ts'

const links = (text: string) => splitLinks(text).filter((p): p is Extract<LinkPart, { kind: 'link' }> => p.kind === 'link')
const linkTexts = (text: string) => links(text).map(p => p.text)
const joined = (text: string) => splitLinks(text).map(p => p.text).join('')

describe('splitLinks: what is an address', () => {
  test('http and https, with IPs, ports, paths, queries and fragments', () => {
    expect(linkTexts('open http://192.0.2.10:5191/signin now')).toEqual(['http://192.0.2.10:5191/signin'])
    expect(linkTexts('https://example.com/a/b?x=1&y=two#frag')).toEqual(['https://example.com/a/b?x=1&y=two#frag'])
    expect(linkTexts('HTTPS://EXAMPLE.COM/Path')).toEqual(['HTTPS://EXAMPLE.COM/Path'])
    expect(linkTexts('http://[2001:db8::1]:8080/x')).toEqual(['http://[2001:db8::1]:8080/x'])
    expect(linkTexts('http://localhost:4300/talk')).toEqual(['http://localhost:4300/talk'])
  })

  test('several in one message, in order, with the text between kept', () => {
    const parts = splitLinks('a http://example.com/1 b https://example.org/2 c')
    expect(parts).toEqual([
      { kind: 'text', text: 'a ' },
      { kind: 'link', text: 'http://example.com/1', href: 'http://example.com/1' },
      { kind: 'text', text: ' b ' },
      { kind: 'link', text: 'https://example.org/2', href: 'https://example.org/2' },
      { kind: 'text', text: ' c' },
    ])
  })

  test('a bare hostname (no scheme) stays text', () => {
    expect(linkTexts('see example.com or www.example.com/x or 192.0.2.1:80')).toEqual([])
  })

  test('only http(s): javascript:, data:, file:, ftp: are never links', () => {
    for (const t of ['javascript:alert(1)', 'data:text/html,<b>x</b>', 'file:///etc/passwd', 'ftp://example.com/x', 'mailto:a@example.com']) {
      expect(links(t)).toEqual([])
    }
    // An http address can't smuggle another scheme into the href.
    for (const p of links('http://example.com/?next=javascript:alert(1) https://example.com/x')) {
      expect(p.href.startsWith('http://') || p.href.startsWith('https://')).toBe(true)
    }
  })

  test('not inside a word, and a scheme with no host is not an address', () => {
    expect(linkTexts('xhttp://example.com')).toEqual([])
    expect(linkTexts('http:// and https://')).toEqual([])
    expect(linkTexts('http://...')).toEqual([])
  })

  test('the parts always join back to the exact text', () => {
    for (const t of [
      '', 'no links here', 'see (http://example.com/x).', 'https://example.com/wiki/Foo_(bar), ok?',
      '"http://example.com/q?a=1"', 'line one\nhttp://example.com\nline three', 'http:// x',
    ]) expect(joined(t)).toBe(t)
  })
})

describe('splitLinks: sentence punctuation is not part of the address', () => {
  test('trailing . , ! ? : ; and quotes are dropped', () => {
    expect(linkTexts('Go to http://example.com/signin.')).toEqual(['http://example.com/signin'])
    expect(linkTexts('http://example.com, then')).toEqual(['http://example.com'])
    expect(linkTexts('Is it https://example.com/x?')).toEqual(['https://example.com/x'])
    expect(linkTexts('Done: https://example.com/x!')).toEqual(['https://example.com/x'])
    expect(linkTexts('at https://example.com/x: the page')).toEqual(['https://example.com/x'])
    expect(linkTexts('https://example.com/x; next')).toEqual(['https://example.com/x'])
    expect(linkTexts('wait for it https://example.com/x...')).toEqual(['https://example.com/x'])
    expect(linkTexts("it's 'https://example.com/x'")).toEqual(['https://example.com/x'])
    expect(linkTexts('he said "https://example.com/x"')).toEqual(['https://example.com/x'])
    expect(linkTexts('**https://example.com/x**')).toEqual(['https://example.com/x'])
  })

  test('punctuation INSIDE the address stays', () => {
    expect(linkTexts('https://example.com/a.b,c;d:e!f?g=1 done')).toEqual(['https://example.com/a.b,c;d:e!f?g=1'])
  })

  test('an unpartnered closing bracket is the sentence; a balanced one is the address', () => {
    expect(linkTexts('(see https://example.com/x)')).toEqual(['https://example.com/x'])
    expect(linkTexts('(see https://example.com/x).')).toEqual(['https://example.com/x'])
    expect(linkTexts('https://en.example.org/wiki/Foo_(bar)')).toEqual(['https://en.example.org/wiki/Foo_(bar)'])
    expect(linkTexts('(https://en.example.org/wiki/Foo_(bar))')).toEqual(['https://en.example.org/wiki/Foo_(bar)'])
    expect(linkTexts('[docs](https://example.com/docs)')).toEqual(['https://example.com/docs'])
    expect(linkTexts('[https://example.com/x]')).toEqual(['https://example.com/x'])
  })

  test('trimTrailing / safeHref directly', () => {
    expect(trimTrailing('http://example.com/x).,')).toBe('http://example.com/x')
    expect(trimTrailing('http://example.com/(a)')).toBe('http://example.com/(a)')
    expect(safeHref('http://example.com')).toBe('http://example.com/')
    expect(safeHref('javascript:alert(1)')).toBeNull()
    expect(safeHref('not a url')).toBeNull()
  })

  test('<angle brackets> and whitespace end an address', () => {
    expect(linkTexts('<https://example.com/x>')).toEqual(['https://example.com/x'])
    expect(linkTexts('https://example.com/x\tnext')).toEqual(['https://example.com/x'])
  })
})

// MessageBody lives in ChatThread.tsx, which uses DOM types; the tests' tsc
// program is DOM-free (see tsconfig.json), so it is loaded by a computed path
// that tsc does not follow. It is still the real component, rendered for real.
const LINKED_TEXT = '../src/ui/components/' + 'LinkedText.tsx'
const { LinkedText } = (await import(LINKED_TEXT)) as { LinkedText: (p: { text: string; links: boolean; bot?: string }) => unknown }
const CHAT_THREAD = '../src/ui/components/' + 'ChatThread.tsx'
type MessageBodyProps = { bot: string; text: string; links?: boolean }
const { MessageBody } = (await import(CHAT_THREAD)) as { MessageBody: (p: MessageBodyProps) => unknown }
const render = (text: string, linksOn?: boolean) =>
  renderToStaticMarkup(createElement(MessageBody as never, { bot: 'testbot', text, ...(linksOn === undefined ? {} : { links: linksOn }) }))

describe('MessageBody renders links', () => {
  test('an address is an <a> that opens a new tab, without the opener', () => {
    const html = render('Sign in at http://example.com:5191/signin.', true)
    expect(html).toContain('<a class="chat-link" href="http://example.com:5191/signin" target="_blank" rel="noopener noreferrer">http://example.com:5191/signin</a>.')
  })

  test('an address inside a code block stays literal (no link), next to a linked one outside', () => {
    const html = render('Run this:\n```\ncurl https://example.com/api\n```\nthen open https://example.com/ui', true)
    expect(html).toContain('<pre class="overflow-x-auto whitespace-pre"><code>curl https://example.com/api</code></pre>')
    expect(html.match(/<a class="chat-link"/g)?.length).toBe(1)
    expect(html).toContain('href="https://example.com/ui"')
    const shell = render('$ open https://example.com/x', true)
    expect(shell).not.toContain('chat-link')
  })

  test('text is escaped by React, never injected as HTML', () => {
    const html = render('<img src=x onerror=alert(1)> https://example.com/?q=<b>', true)
    expect(html).not.toContain('<img')
    expect(html).not.toContain('<b>')
    expect(html).toContain('&lt;img')
  })

  test('links off: the address is plain text, exactly as before', () => {
    const html = render('open http://example.com/x now', false)
    expect(html).not.toContain('<a')
    expect(html).toBe('<div class="chat-text min-w-0 wrap-anywhere">open http://example.com/x now</div>')
  })

  test('default (no links prop) is off', () => {
    expect(render('http://example.com')).not.toContain('<a')
  })
})

describe('LinkedText (shared with the Mail view)', () => {
  test('on: links; off: the text', () => {
    expect(renderToStaticMarkup(createElement(LinkedText as never, { text: 'x https://example.com/y.', links: true })))
      .toBe('x <a class="chat-link" href="https://example.com/y" target="_blank" rel="noopener noreferrer">https://example.com/y</a>.')
    expect(renderToStaticMarkup(createElement(LinkedText as never, { text: 'x https://example.com/y.', links: false }))).toBe('x https://example.com/y.')
  })

  test('a clone chat path in a card note links inside the dashboard', () => {
    const path = '/bot/helperbot/clone/i-00000001'
    const renderNote = (text: string) => renderToStaticMarkup(createElement(LinkedText as never, { text, links: true }))
    expect(renderNote(`Open the clone at ${path}.`)).toBe(`Open the clone at <a class="chat-link" href="${path}">${path}</a>.`)
    for (const text of [`/tmp${path}`, `/${path}`, `${path}/extra`, `${path}.json`, '/bot/%FF/clone/i-00000001']) {
      expect(renderNote(text)).toBe(text)
    }
  })

  test('so does an agent\'s Memory page, the link it gives with a rule that is in force', () => {
    const renderNote = (text: string) => renderToStaticMarkup(createElement(LinkedText as never, { text, links: true }))
    expect(renderNote('Undo: /bot/helperbot/memory.')).toBe('Undo: <a class="chat-link" href="/bot/helperbot/memory">/bot/helperbot/memory</a>.')
    for (const text of ['/tmp/bot/helperbot/memory', '/bot/helperbot/memory/extra', '/bot/helperbot/memory.md', '/bot/helperbot/memory-old']) expect(renderNote(text)).toBe(text)
  })
})

describe('a link to one proposal', () => {
  const path = proposalHref('helperbot', 'c-1a2b3c4d')
  const linked = (text: string) => splitLinks(text, true, true).filter((p): p is Extract<LinkPart, { kind: 'link' }> => p.kind === 'link').map(p => p.href)

  test('is a tap inside the dashboard, in plain text and in an agent\'s Markdown', () => {
    expect(path).toBe('/brain?view=waiting&agent=helperbot&pick=c-1a2b3c4d')
    for (const text of [path, `Here: ${path}.`, `(${path})`, `${path}, when you have a minute`, `${path}\nThanks`]) expect(linked(text)).toEqual([path])
    expect(linked(proposalHref('helper.bot@demo', 'c-1a2b3c4d'))).toEqual(['/brain?view=waiting&agent=helper.bot%40demo&pick=c-1a2b3c4d'])
    const html = renderToStaticMarkup(createElement(Markdown as never, { text: `I proposed it: ${path}`, bot: undefined }))
    expect(html).toContain(`<a class="chat-link" href="${path.replaceAll('&', '&amp;')}">`)
  })

  test('only that exact address: nothing longer, no other page, not from another host', () => {
    for (const text of [`/tmp${path}`, `/${path}`, `x${path}`, `${path}0`, `${path}&x=1`, `${path}/more`, `${path}.json`, `${path}#top`, '/brain?view=waiting&agent=helperbot', '/brain?view=search&agent=helperbot&pick=c-1a2b3c4d',
      '/brain?view=waiting&agent=%FF&pick=c-1a2b3c4d', '/brain?view=waiting&agent=a/b&pick=c-1a2b3c4d', '/brain?view=waiting&agent=helperbot&pick=c-nothexxx']) {
      expect([text, linked(text)]).toEqual([text, []])
    }
    expect(linked(`https://example.com${path}`)).toEqual([`https://example.com${path}`])
  })
})

describe("the 'links' capability", () => {
  test('the owner page links', () => { expect(hasCapability(PROFILES.owner, 'links')).toBe(true) })
})

describe('splitLinks: bare host names (bare = true)', () => {
  const bareLinks = (t: string) => splitLinks(t, false, true).filter((p): p is Extract<LinkPart, { kind: 'link' }> => p.kind === 'link')
  const bareTexts = (t: string) => bareLinks(t).map(p => p.text)

  test('a host with a known TLD links to https, trailing punctuation outside', () => {
    expect(bareLinks('sign up at example-agent.com and open filings.example.gov.')).toEqual([
      { kind: 'link', text: 'example-agent.com', href: 'https://example-agent.com/' },
      { kind: 'link', text: 'filings.example.gov', href: 'https://filings.example.gov/' },
    ])
    expect(bareTexts('(see docs.example.org/guide?x=1), ok')).toEqual(['docs.example.org/guide?x=1'])
    expect(bareTexts('try example.io: it works')).toEqual(['example.io'])
    expect(bareTexts('bbc.co.uk and example.com:8080/x')).toEqual(['bbc.co.uk', 'example.com:8080/x'])
    expect(splitLinks('a example.com b', false, true).map(p => p.text).join('')).toBe('a example.com b')
  })
  test('off by default', () => {
    expect(links('open example.com now')).toEqual([])
  })
  test('no false hits: file names, code, versions', () => {
    for (const t of ['index.ts', 'README.md', 'package.json', 'foo.test.ts', 'see src/app.js', 'v2026.12.97', '1.2.3', 'e.g. this', 'done.Next', 'example.com.json', 'x.dev.ts'])
      expect(bareTexts(t)).toEqual([])
  })
  test('emails stay plain; a full URL links once, whole', () => {
    expect(bareTexts('mail me@example.com or me@mail.example.com or kim.io@example.org')).toEqual([])
    expect(bareLinks('go https://example.com/a and example.org')).toEqual([
      { kind: 'link', text: 'https://example.com/a', href: 'https://example.com/a' },
      { kind: 'link', text: 'example.org', href: 'https://example.org/' },
    ])
  })
})
