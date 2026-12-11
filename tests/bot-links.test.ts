// Parsing a bot's links.json. The rules worth pinning down are the ones a
// careless parser would get wrong QUIETLY: a javascript: URL rendered as an
// anchor, an image path escaping the bot folder, a bad entry taking the whole
// file down with it, or a rejected entry vanishing with no explanation.

import { describe, expect, test } from 'bun:test'
import { framingRefusal, isOwnOrigin, parseLinks } from '../src/lib/bot/bot-links.ts'

const parse = (doc: unknown, host = 'box.tail1234.ts.net') =>
  parseLinks(JSON.stringify(doc), { bot: 'testbot', host })

describe('parseLinks', () => {
  test('accepts both the array and the {links:[…]} shapes', () => {
    const a = parse([{ label: 'x', url: 'http://a.test/' }])
    const b = parse({ links: [{ label: 'x', url: 'http://a.test/' }] })
    expect(a.links.map(l => l.url)).toEqual(['http://a.test/'])
    expect(b.links.map(l => l.url)).toEqual(['http://a.test/'])
  })

  test('a bare string is a link, labelled by its own URL', () => {
    const { links, problems } = parse(['https://example.test/x'])
    expect(problems).toEqual([])
    expect(links[0]?.label).toBe('https://example.test/x')
  })

  test('non-http schemes are refused, and say so', () => {
    const { links, problems } = parse([{ label: 'xss', url: 'javascript:alert(1)' }])
    expect(links).toEqual([])
    expect(problems[0]).toContain('unsupported scheme')
  })

  test('one bad entry does not take the file down with it', () => {
    const { links, problems } = parse([{ url: 'nonsense' }, { label: 'good', url: 'http://ok.test/' }])
    expect(links.map(l => l.label)).toEqual(['good'])
    expect(problems).toHaveLength(1)
  })

  test('malformed JSON is reported, not swallowed', () => {
    const { links, problems } = parseLinks('{ not json', { bot: 'testbot' })
    expect(links).toEqual([])
    expect(problems[0]).toContain('not valid JSON')
  })

  describe('host shorthand', () => {
    test('port + path expands against this host, probes over loopback', () => {
      const { links } = parse([{ label: 'dev', port: 5173, path: 'app/demo' }])
      expect(links[0]?.url).toBe('http://box.tail1234.ts.net:5173/app/demo')
      expect(links[0]?.probeUrl).toBe('http://127.0.0.1:5173/app/demo')
      expect(links[0]?.hostRelative).toBe(true)
    })

    test('the string forms work too', () => {
      expect(parse(['5173']).links[0]?.url).toBe('http://box.tail1234.ts.net:5173')
      expect(parse([':5173/x']).links[0]?.url).toBe('http://box.tail1234.ts.net:5173/x')
    })

    test('a full URL is left alone and is not host-relative', () => {
      const { links } = parse([{ url: 'https://seeyour.ai/x' }])
      expect(links[0]?.url).toBe('https://seeyour.ai/x')
      expect(links[0]?.hostRelative).toBe(false)
      expect(links[0]?.probeUrl).toBe('https://seeyour.ai/x')
    })

    test('an out-of-range port is a problem, not a link to port 99999', () => {
      const { links, problems } = parse([{ label: 'bad', port: 99999 }])
      expect(links).toEqual([])
      expect(problems[0]).toContain('1–65535')
    })
  })

  describe('previews', () => {
    test('a relative image is served back through the scoped asset route', () => {
      const { links } = parse([{ url: 'http://a.test/', image: 'shots/app.png' }])
      expect(links[0]?.image).toBe('/api/bot-asset?bot=testbot&path=shots%2Fapp.png')
    })

    test('an image cannot point outside the bot folder', () => {
      const { links, problems } = parse([{ url: 'http://a.test/', image: '../../.ssh/id_rsa' }])
      expect(links[0]?.image).toBeNull()
      expect(problems[0]).toContain('not a path inside the agent folder')
    })

    test('a broken preview costs the preview, never the link', () => {
      const { links } = parse([{ label: 'keepme', url: 'http://a.test/', image: 'file:///etc/passwd' }])
      expect(links[0]?.label).toBe('keepme')
      expect(links[0]?.image).toBeNull()
    })

    test('embed:true frames the resolved url; height is clamped', () => {
      const { links } = parse([{ port: 3000, embed: true, height: 5000 }])
      expect(links[0]?.embed).toBe('http://box.tail1234.ts.net:3000')
      expect(links[0]?.height).toBe(900)
    })

    test('height without an embed is meaningless and stays null', () => {
      expect(parse([{ url: 'http://a.test/', height: 400 }]).links[0]?.height).toBeNull()
    })
  })

  test('duplicates are dropped once, loudly', () => {
    const { links, problems } = parse([{ url: 'http://a.test/' }, { url: 'http://a.test/' }])
    expect(links).toHaveLength(1)
    expect(problems[0]).toContain('duplicate')
  })

  test('reachability starts unknown — never rendered as broken', () => {
    expect(parse(['http://a.test/']).links[0]?.ok).toBeNull()
  })
})

describe('framingRefusal / isOwnOrigin', () => {
  const h = (o: Record<string, string>) => new Headers(o)
  test('SAMEORIGIN and frame-ancestors self: refusal for other origins, fine for the own origin', () => {
    expect(framingRefusal(h({ 'x-frame-options': 'SAMEORIGIN' }))).toBe('X-Frame-Options: sameorigin')
    expect(framingRefusal(h({ 'content-security-policy': "frame-ancestors 'self'" }))).toBe("CSP frame-ancestors 'self'")
    expect(framingRefusal(h({ 'x-frame-options': 'SAMEORIGIN', 'content-security-policy': "frame-ancestors 'self'" }), true)).toBeNull()
  })
  test('DENY and none are refusals everywhere', () => {
    for (const same of [false, true]) {
      expect(framingRefusal(h({ 'x-frame-options': 'DENY' }), same)).not.toBeNull()
      expect(framingRefusal(h({ 'content-security-policy': "frame-ancestors 'none'" }), same)).not.toBeNull()
    }
  })
  test('isOwnOrigin matches loopback or the host name on the dashboard port only', () => {
    expect(isOwnOrigin('http://127.0.0.1:4300/talk', 4300, 'demo-host')).toBe(true)
    expect(isOwnOrigin('http://demo-host:4300/talk', 4300, 'demo-host')).toBe(true)
    expect(isOwnOrigin('http://127.0.0.1:5173/', 4300, 'demo-host')).toBe(false)
    expect(isOwnOrigin('http://other-host:4300/', 4300, 'demo-host')).toBe(false)
    expect(isOwnOrigin('http://127.0.0.1:4300/', undefined, 'demo-host')).toBe(false)
  })
})
