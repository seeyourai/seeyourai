// What a bot may draw on the canvas (lib/channels/canvas-a2ui.ts): the structural checker, and
// that it AGREES with the renderer's own MessageProcessor over the same payloads — the checker
// exists because a channel server cannot load that package, so these are what keep the two honest.

import { describe, expect, test } from 'bun:test'
import { MessageProcessor } from '@a2ui/web_core'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
// Loaded by a computed path: the catalog draws Markdown, which reaches the page's own code (DOM types the server's typecheck has not got); tsconfig.ui.json checks it.
const catalogFile = '../src/ui/canvas/a2ui-catalog.tsx'
const { canvasCatalog, LinkOut, MarkdownBlock, unitFor } = (await import(catalogFile)) as {
  canvasCatalog: () => any; LinkOut: (p: any) => any; MarkdownBlock: (p: { text: unknown }) => any; unitFor: (unit: string, n: number) => string
}
import {
  CANVAS_CATALOG_ID, CANVAS_COMPONENTS, isIdentifier, linkParts, MAX_A2UI_BYTES, MAX_COMPONENTS, safeImageUrl, safeLinkUrl, surfaceIds, validateA2ui,
} from '../src/lib/channels/canvas-a2ui.ts'

const V = '1.0'
const create = (s = 's1') => ({ version: V, createSurface: { surfaceId: s } })
const comps = (cs: unknown[], s = 's1') => ({ version: V, updateComponents: { surfaceId: s, components: cs } })
const data = (value: unknown, path = '/', s = 's1') => ({ version: V, updateDataModel: { surfaceId: s, path, value } })
const T = (id: string, text: string) => ({ id, component: 'Text', text })

/** A canvas like the one in the docs: a heading, two metrics, three things to tap. */
const GOOD = [
  create(),
  comps([
    { id: 'root', component: 'Column', children: ['m_row', 'items'] },
    { id: 'm_row', component: 'Row', children: ['m1', 'm2'] },
    { id: 'm1', component: 'Metric', label: 'Open', value: '3', note: 'two are new' },
    { id: 'm2', component: 'Metric', label: 'Done today', value: '12' },
    { id: 'items', component: 'Column', children: ['b1', 'b2', 'b3'] },
    ...[1, 2, 3].flatMap(n => [
      { id: `b${n}`, component: 'Button', child: `t${n}`, action: { event: { name: 'pick', context: { item: `item${n}` } } } },
      T(`t${n}`, `Item ${n}`),
    ]),
  ]),
]

const bad = (input: unknown): string => {
  const r = validateA2ui(input)
  if (r.ok) throw new Error(`accepted ${JSON.stringify(input).slice(0, 200)}`)
  return r.error
}

describe('validateA2ui', () => {
  test('accepts a real surface, and says which components each surface has', () => {
    const r = validateA2ui(GOOD)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(Object.keys(r.surfaces)).toEqual(['s1'])
    expect(r.surfaces.s1).toEqual(['root', 'm_row', 'm1', 'm2', 'items', 'b1', 't1', 'b2', 't2', 'b3', 't3'])
    expect(surfaceIds(r.messages)).toEqual(['s1'])
  })
  test('the catalog is ours: omitted or the standard one is accepted, and stored as ours', () => {
    for (const catalogId of [undefined, 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json', CANVAS_CATALOG_ID]) {
      const r = validateA2ui([{ version: V, createSurface: { surfaceId: 's1', ...(catalogId ? { catalogId } : {}) } }, comps([T('root', 'hi')])])
      expect(r.ok && (r.messages[0]!.createSurface as { catalogId: string }).catalogId).toBe(CANVAS_CATALOG_ID)
    }
    expect(bad([{ version: V, createSurface: { surfaceId: 's1', catalogId: 'https://evil.example/catalog.json' } }])).toContain('catalogId')
  })
  test('does not change what it was given', () => {
    const input = [{ version: V, createSurface: { surfaceId: 's1' } }, comps([T('root', 'hi')])]
    const copy = JSON.stringify(input)
    validateA2ui(input)
    expect(JSON.stringify(input)).toBe(copy)
  })

  describe('ids are identifiers: a dash draws nothing', () => {
    test('isIdentifier', () => {
      for (const ok of ['root', 'a1', '_x', 'item_3', 'Élan']) expect(isIdentifier(ok)).toBe(true)
      for (const no of ['a-b', '1a', '', 'a b', 'a.b', 'a/b', 'x'.repeat(65), 5, null]) expect(isIdentifier(no)).toBe(false)
    })
    test('a dash in a component id, a child id or a surface id is named in the error', () => {
      expect(bad([create(), comps([{ id: 'a-b', component: 'Text', text: 'x' }])])).toContain('a-b')
      expect(bad([create(), comps([{ id: 'root', component: 'Column', children: ['a-b'] }])])).toContain('letters, digits')
      expect(bad([create('s-1')])).toContain('surfaceId')
    })
  })

  describe('what the renderer would not tell us', () => {
    test('no root, a child that is not there, a loop', () => {
      expect(bad([create(), comps([T('x', 'hi')])])).toContain('"root"')
      expect(bad([create(), comps([{ id: 'root', component: 'Column', children: ['nope'] }])])).toContain('"nope"')
      expect(bad([create(), comps([{ id: 'root', component: 'Card', child: 'root' }])])).toContain('contains itself')
      expect(bad([create(), comps([{ id: 'root', component: 'Card', child: 'a' }, { id: 'a', component: 'Card', child: 'root' }])])).toContain('loop')
    })
    test('a Metric value is text (a number would draw nothing)', () => {
      expect(bad([create(), comps([{ id: 'root', component: 'Metric', label: 'Open', value: 3 }])])).toContain('value must be a string')
    })
    test('an unknown component, an unknown property, a missing one', () => {
      expect(bad([create(), comps([{ id: 'root', component: 'Video', url: 'https://x.example/v.mp4' }])])).toContain('one of')
      expect(bad([create(), comps([{ id: 'root', component: 'TextField', label: 'x' }])])).toContain('one of')
      expect(bad([create(), comps([{ id: 'root', component: 'Text', text: 'x', onClick: 'x' }])])).toContain('not a property')
      expect(bad([create(), comps([{ id: 'root', component: 'Text' }])])).toContain('needs "text"')
    })
    test('messages out of order, twice, or of a kind that is not supported', () => {
      expect(bad([comps([T('root', 'x')])])).toContain('not been created')
      expect(bad([create(), create()])).toContain('twice')
      expect(bad([create(), { version: V, deleteSurface: { surfaceId: 's1' } }])).toContain('clear')
      expect(bad([{ version: '0.9', createSurface: { surfaceId: 's1' } }])).toContain('"1.0"')
      expect(bad([])).toContain('non-empty')
      expect(bad('hello')).toContain('array')
      expect(bad([{ version: V, createSurface: { surfaceId: 's1' }, updateComponents: { surfaceId: 's1', components: [] } }])).toContain('exactly one')
    })
  })

  describe('nothing reaches off the page', () => {
    const img = (url: unknown) => [create(), comps([{ id: 'root', component: 'Image', url }])]
    test('image addresses: https and paths of this dashboard only', () => {
      for (const ok of ['https://img.example/a.png', '/api/bot/helperbot/avatar', '/x.png?v=1']) expect(validateA2ui(img(ok)).ok).toBe(true)
      for (const no of [
        'http://img.example/a.png', 'javascript:alert(1)', 'data:image/png;base64,AAAA', 'file:///etc/passwd', '//img.example/a.png', '/\\img.example', 'ftp://x.example/',
        'https://user:pw@img.example/a.png', 'https://', 'blob:https://x.example/1', 'img.png', '', ' https://img.example/a.png', 'https://img.example/a b.png', 'https://img.example\\@evil.example',
      ]) {
        expect(safeImageUrl(no)).toBe(false)
        bad(img(no))
      }
      // not a literal: a data binding could be changed to anything by a later data update
      expect(bad(img({ '@path': '/where' }))).toContain('literal')
      expect(bad(img({ call: 'formatString', args: { value: 'x' } }))).toContain('literal')
    })
    test('no function call anywhere, which is also how openUrl would be reached', () => {
      const withCall = (props: Record<string, unknown>) => [create(), comps([{ id: 'root', component: 'Text', text: 'x', ...props }])]
      bad([create(), comps([{ id: 'root', component: 'Text', text: { call: 'formatString', args: { value: 'x' } } }])])
      bad([create(), comps([{ id: 'root', component: 'Button', child: 't', action: { functionCall: { call: 'openUrl', args: { url: 'https://evil.example' } } } }, T('t', 'x')])])
      bad([create(), comps([{ id: 'root', component: 'Button', child: 't', action: { event: { name: 'x', context: { u: { call: 'openUrl', args: { url: 'https://evil.example' } } } } } }, T('t', 'x')])])
      bad(withCall({ '@accessibility': { label: { call: 'formatString', args: {} } } }))
    })
    test('a button can only send an event, with plain context', () => {
      const btn = (action: unknown) => [create(), comps([{ id: 'root', component: 'Button', child: 't', action }, T('t', 'x')])]
      expect(validateA2ui(btn({ event: { name: 'pick', context: { a: 1, b: ['x'], c: { d: true } } } })).ok).toBe(true)
      for (const no of [undefined, {}, { event: {} }, { event: { name: '' } }, { event: { name: 'x', go: 1 } }, { event: { name: 'x' }, other: 1 }, 'click']) bad(btn(no))
      expect(bad(btn({ event: { name: 'x', context: { '@evil': 1 } } }))).toContain('not allowed')
    })
    test('no raw markup: text is text, and there is no component that takes HTML', () => {
      expect(CANVAS_COMPONENTS).toEqual(['Text', 'Image', 'Row', 'Column', 'List', 'Card', 'Tabs', 'Divider', 'Button', 'Metric', 'Bars', 'Badge', 'Item', 'Link', 'Section', 'Markdown'])
      expect(validateA2ui([create(), comps([T('root', '<img src=x onerror=alert(1)><script>alert(1)</script>')])]).ok).toBe(true) // allowed as TEXT; drawn escaped (canvas-pane.test.tsx)
      bad([create(), comps([{ id: 'root', component: 'Html', html: '<b>x</b>' }])])
      bad([create(), comps([{ id: 'root', component: 'Text', text: 'x', dangerouslySetInnerHTML: { __html: 'x' } }])])
    })
  })

  describe('readable cards: headings, links, sections, a change on a Metric', () => {
    const one = (c: Record<string, unknown>) => [create(), comps([{ id: 'root', ...c }])]
    test('Text takes the headings h1-h5 (and usageHint, 0.8\'s name), and nothing else', () => {
      for (const v of ['h1', 'h2', 'h3', 'h4', 'h5', 'body', 'caption']) {
        expect(validateA2ui(one({ component: 'Text', text: 'x', variant: v })).ok).toBe(true)
        expect(validateA2ui(one({ component: 'Text', text: 'x', usageHint: v })).ok).toBe(true)
      }
      expect(bad(one({ component: 'Text', text: 'x', variant: 'h6' }))).toContain('variant must be one of')
      expect(bad(one({ component: 'Text', text: 'x', variant: 'title' }))).toContain('variant must be one of')
    })
    test('a Link is a literal https address; anything else is refused', () => {
      expect(validateA2ui(one({ component: 'Link', url: 'https://example.com/pull/42', text: 'The change' })).ok).toBe(true)
      expect(validateA2ui(one({ component: 'Link', url: 'https://example.com/a?b=c#d' })).ok).toBe(true)
      for (const url of ['http://example.com/', 'javascript:alert(1)', 'data:text/html,x', '/bot/x/board', '//evil.example/x', 'https://user:pw@example.com/', 'https://exa mple.com', ' https://example.com', 'ftp://example.com', '', { '@path': '/url' }]) {
        expect(bad(one({ component: 'Link', url }))).toContain('https://')
      }
      expect(bad(one({ component: 'Link', text: 'no address' }))).toContain('needs "url"')
      expect(safeLinkUrl('https://example.com')).toBe(true)
      expect(safeLinkUrl('HTTPS://example.com')).toBe(true)
      expect(safeLinkUrl('https:\\\\evil.example')).toBe(false)
    })
    test('a bare https address in a Text is a link; trailing punctuation and other schemes are not', () => {
      expect(linkParts('See https://example.com/pull/42. Then (https://a.example/x) or http://b.example and javascript:alert(1)')).toEqual([
        { text: 'See ' }, { url: 'https://example.com/pull/42' }, { text: '. Then (' }, { url: 'https://a.example/x' }, { text: ') or http://b.example and javascript:alert(1)' },
      ])
      expect(linkParts('no links here')).toEqual([{ text: 'no links here' }])
      expect(linkParts('')).toEqual([])
    })
    test('a link is drawn opening a new tab with no opener; a non-https address is drawn as plain text', () => {
      const a = renderToStaticMarkup(createElement(LinkOut, { url: 'https://example.com/pull/42' }, 'The change'))
      expect(a).toContain('href="https://example.com/pull/42"')
      expect(a).toContain('target="_blank"')
      expect(a).toContain('rel="noopener noreferrer"')
      for (const url of ['javascript:alert(1)', 'http://example.com/', 'data:text/html,x']) {
        const t = renderToStaticMarkup(createElement(LinkOut, { url }))
        expect(t).not.toContain('<a')
        expect(t).not.toContain('href')
      }
    })
    test('Section has a title and children; a Card may have a title; a Metric a change', () => {
      expect(validateA2ui([create(), comps([{ id: 'root', component: 'Section', title: 'This week', eyebrow: 'Overview', description: 'Two things', children: ['t'] }, T('t', 'x')])]).ok).toBe(true)
      expect(bad([create(), comps([{ id: 'root', component: 'Section', children: ['t'] }, T('t', 'x')])])).toContain('needs "title"')
      expect(validateA2ui([create(), comps([{ id: 'root', component: 'Card', title: 'helperbot', description: 'On demo-host', child: 't' }, T('t', 'x')])]).ok).toBe(true)
      expect(validateA2ui(one({ component: 'Metric', label: 'Size', value: '38 MB', delta: '-38%', trend: 'down', deltaTone: 'good' })).ok).toBe(true)
      expect(bad(one({ component: 'Metric', label: 'Size', value: '1', trend: 'sideways' }))).toContain('trend must be one of')
      expect(bad(one({ component: 'Metric', label: 'Size', value: '1', deltaTone: 'great' }))).toContain('deltaTone must be one of')
    })
  })

  describe('Bars: a unit reads singular for one', () => {
    test('"cards" is "card" for 1 only; other units are left alone', () => {
      expect(unitFor('cards', 1)).toBe('card')
      expect(unitFor('cards', 2)).toBe('cards')
      expect(unitFor('cards', 0)).toBe('cards')
      expect(unitFor('cards', 1.5)).toBe('cards')
      expect(unitFor('done', 1)).toBe('done')
      expect(unitFor('s', 1)).toBe('s')
    })
  })

  describe('Bars, Badge and Item (ours)', () => {
    const one = (c: object) => [create(), comps([{ id: 'root', ...c }])]
    test('a bar list of 1-40 items, each a label and a number', () => {
      expect(validateA2ui(one({ component: 'Bars', items: [{ label: 'Mon', value: 3 }, { label: 'Tue', value: 0, note: 'none' }], max: 5, unit: 'cards' })).ok).toBe(true)
      expect(validateA2ui(one({ component: 'Bars', items: [{ label: 'Mon', value: { '@path': '/n' } }] })).ok).toBe(true)
      expect(bad(one({ component: 'Bars' }))).toContain('needs "items"')
      expect(bad(one({ component: 'Bars', items: [] }))).toContain('1-40')
      expect(bad(one({ component: 'Bars', items: Array.from({ length: 41 }, (_, i) => ({ label: `d${i}`, value: i })) }))).toContain('1-40')
      expect(bad(one({ component: 'Bars', items: [{ label: 'Mon', value: '3' }] }))).toContain('must be a number')
      expect(bad(one({ component: 'Bars', items: [{ label: 'Mon', value: 3, colour: 'red' }] }))).toContain('{"label", "value", "note"?}')
      expect(bad(one({ component: 'Bars', items: [{ value: 3 }] }))).toContain('label')
    })
    test('a badge is text and one of the dashboard\'s tones', () => {
      expect(validateA2ui(one({ component: 'Badge', text: 'Needs you', tone: 'attention' })).ok).toBe(true)
      expect(bad(one({ component: 'Badge', text: 'x', tone: 'purple' }))).toContain('must be one of')
      expect(bad(one({ component: 'Badge' }))).toContain('needs "text"')
    })
    test('an item has a title, and a line and a badge if it likes', () => {
      expect(validateA2ui(one({ component: 'Item', title: 'Answer the supplier', description: 'next: order soil', badge: 'Now', tone: 'ok' })).ok).toBe(true)
      expect(bad(one({ component: 'Item', description: 'x' }))).toContain('needs "title"')
      expect(bad(one({ component: 'Item', title: 'x', html: '<b>' }))).toContain('is not a property of Item')
    })
  })

  describe('bounds', () => {
    test('a payload over the size cap is refused with the size and the cap', () => {
      const big = [create(), comps([T('root', 'x'.repeat(3000))].concat(Array.from({ length: 90 }, (_, i) => T(`t${i}`, 'y'.repeat(3000)))))]
      const e = bad(big)
      expect(e).toContain(`${MAX_A2UI_BYTES / 1024} KB`)
      expect(e).toMatch(/is \d+ KB/)
    })
    test('too many components, too many surfaces, too long a text', () => {
      const many = Array.from({ length: MAX_COMPONENTS + 1 }, (_, i) => T(i === 0 ? 'root' : `t${i}`, 'x'))
      expect(bad([create(), comps(many.slice(0, 200)), comps(many.slice(200))])).toContain('components')
      expect(bad(Array.from({ length: 7 }, (_, i) => create(`s${i}`)))).toContain('surfaces')
      expect(bad([create(), comps([T('root', 'x'.repeat(4001))])])).toContain('longer than')
    })
  })
})

/** What the page's processor does with a payload: its error, or null. */
function drawn(messages: unknown[]): string | null {
  try {
    new MessageProcessor<any>([canvasCatalog()], () => {}).processMessages(messages as any)
    return null
  } catch (e) {
    return e instanceof Error ? e.message : String(e)
  }
}

describe('agrees with the renderer', () => {
  test('everything accepted here is drawn by the real processor, including Metric and the action', () => {
    // A message list with no catalogId is not drawable as it comes; stored, it names ours.
    expect(drawn(GOOD)).toContain('catalogId')
    const good = validateA2ui(GOOD)
    expect(good.ok).toBe(true)
    expect(drawn((good as { messages: unknown[] }).messages)).toBeNull()
    const withData = [create(), comps([{ id: 'root', component: 'Text', text: { '@path': '/title' } }]), data({ title: 'Hello' })]
    expect(validateA2ui(withData).ok).toBe(true)
    expect(drawn((validateA2ui(withData) as { messages: unknown[] }).messages)).toBeNull()
  })
  test('every component, with its options, is accepted here and drawn by the renderer', () => {
    const all = [
      create(),
      comps([
        { id: 'root', component: 'Column', justify: 'start', align: 'stretch', children: ['row', 'list', 'card', 'tabs', 'div', 'img', 'btn', 'met', 'bars', 'badge', 'item', 'cap', 'head', 'hint', 'link', 'sec', 'tcard', 'delta', 'doc'] },
        { id: 'head', component: 'Text', variant: 'h2', text: 'Ship it? https://example.com/pull/1' },
        { id: 'hint', component: 'Text', usageHint: 'h3', text: 'A group' },
        { id: 'link', component: 'Link', url: 'https://example.com/pull/1', text: 'The change' },
        { id: 'sec', component: 'Section', title: 'This week', eyebrow: 'Overview', description: { '@path': '/label' }, children: ['cap'] },
        { id: 'doc', component: 'Markdown', text: '# Plan\n\n- one\n- [two](https://example.com/two)', weight: 1 },
        { id: 'tcard', component: 'Card', title: 'A card', description: 'with a line', child: 'cap' },
        { id: 'delta', component: 'Metric', label: 'Size', value: '38 MB', delta: '-38%', trend: 'down', deltaTone: 'good', note: 'smaller' },
        { id: 'row', component: 'Row', justify: 'spaceBetween', align: 'center', children: ['cap'], weight: 1 },
        { id: 'list', component: 'List', direction: 'horizontal', align: 'start', children: ['cap'] },
        { id: 'card', component: 'Card', child: 'cap' },
        { id: 'tabs', component: 'Tabs', tabs: [{ title: 'One', child: 'cap' }, { title: { '@path': '/second' }, child: 'cap' }] },
        { id: 'div', component: 'Divider', axis: 'horizontal' },
        { id: 'img', component: 'Image', url: 'https://img.example/a.png', description: 'A picture', fit: 'cover', variant: 'mediumFeature' },
        { id: 'btn', component: 'Button', variant: 'primary', child: 'cap', action: { event: { name: 'go', context: { id: 7, tags: ['a'], who: { '@path': '/who' } } } } },
        { id: 'met', component: 'Metric', label: { '@path': '/label' }, value: { '@path': '/value' } },
        { id: 'bars', component: 'Bars', unit: 'cards', max: 10, weight: 1, items: [{ label: 'Mon', value: 3, note: 'a quiet day' }, { label: { '@path': '/label' }, value: { '@path': '/n' } }] },
        { id: 'badge', component: 'Badge', text: 'Needs you', tone: 'attention' },
        { id: 'item', component: 'Item', title: 'Answer the supplier', description: 'next: order soil', badge: 'In progress', tone: 'brand' },
        { id: 'cap', component: 'Text', variant: 'caption', text: 'hi', '@accessibility': { label: 'a caption', live: 'polite' } },
      ]),
      data({ second: 'Two', who: 'x', label: 'Open', value: '3', n: 4 }),
    ]
    const r = validateA2ui(all)
    expect(r.ok).toBe(true)
    expect(drawn((r as { messages: unknown[] }).messages)).toBeNull()
  })
  test('what the renderer refuses outright is refused here first', () => {
    const cases: [string, unknown[]][] = [
      ['a dash in an id', [create(), comps([{ id: 'a-b', component: 'Text', text: 'x' }])]],
      ['no createSurface', [comps([T('root', 'x')])]],
      ['a bad version', [{ version: '0.9', createSurface: { surfaceId: 's1' } }]],
      ['a surface created twice', [create(), create()]],
      ['an extra property', [create(), comps([{ id: 'root', component: 'Text', text: 'x', bogus: 1 }])]],
      ['a wrong type', [create(), comps([{ id: 'root', component: 'Text', text: 5 }])]],
      ['an unknown heading', [create(), comps([{ id: 'root', component: 'Text', text: 'x', variant: 'h6' }])]],
      ['a Section with no title', [create(), comps([{ id: 'root', component: 'Section', children: [] }])]],
      ['an extra property on a Card', [create(), comps([{ id: 'root', component: 'Card', child: 'root', bogus: 1 }])]],
    ]
    for (const [name, msgs] of cases) {
      // The renderer wants its catalog id; give it the one this checker would store.
      const withId = msgs.map(m => {
        const c = (m as { createSurface?: Record<string, unknown> }).createSurface
        return c && (m as { version: string }).version === V ? { ...(m as object), createSurface: { ...c, catalogId: CANVAS_CATALOG_ID } } : m
      })
      expect(`${name}: ${drawn(withId) === null ? 'drawn' : 'refused'}`).toBe(`${name}: refused`)
      expect(`${name}: ${validateA2ui(msgs).ok ? 'accepted' : 'refused'}`).toBe(`${name}: refused`)
    }
  })
  test('the checker\'s component list is the catalog\'s', () => {
    const names = [...(canvasCatalog().components.keys() as Iterable<string>)].sort()
    expect(names).toEqual([...CANVAS_COMPONENTS].sort())
    expect([...canvasCatalog().functions.keys()]).toEqual([])
  })
})

describe('the Markdown part', () => {
  const doc = (text: unknown) => [create(), comps([{ id: 'root', component: 'Markdown', text }])]
  /** What the part draws for this text, as HTML (the page's processor accepting the payload is checked too). */
  function html(text: string): string {
    const r = validateA2ui(doc(text))
    expect(r.ok).toBe(true)
    expect(drawn((r as { messages: unknown[] }).messages)).toBeNull()
    return renderToStaticMarkup(createElement(MarkdownBlock, { text }))
  }
  test('is in the catalog, needs its text, and may be a page long (but not more)', () => {
    expect(validateA2ui(doc('# Hi')).ok).toBe(true)
    expect(bad(doc({ '@path': '/doc' }))).toContain('literal')
    expect(validateA2ui(doc('x'.repeat(16000))).ok).toBe(true)
    expect(bad(doc('x'.repeat(16001)))).toContain('longer than 16000')
    expect(bad([create(), comps([{ id: 'root', component: 'Markdown' }])])).toContain('needs "text"')
    expect(bad(doc(7))).toContain('literal string')
    expect(canvasCatalog().components.has('Markdown')).toBe(true)
  })
  test('draws headings, lists, a table, code and a link as elements', () => {
    const h = html('# Plan\n\n- one\n- two\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n```sh\nls\n```\n\n[ok](https://example.com/x)')
    expect(h).toContain('<h1>Plan</h1>')
    expect(h).toContain('<li>one</li>')
    expect(h).toContain('<table>')
    expect(h).toContain('chat-code')
    expect(h).toContain('href="https://example.com/x"')
    expect(h).toContain('target="_blank"')
    expect(h).toContain('rel="noopener noreferrer"')
  })
  test('raw HTML, script, an onerror picture and javascript: links are inert text', () => {
    const h = html([
      '<script>alert(1)</script>',
      '',
      '<img src=x onerror="alert(2)">',
      '',
      '<a href="javascript:alert(3)">raw anchor</a>',
      '',
      '[md link](javascript:alert(4))',
      '',
      '[data link](data:text/html;base64,AAAA)',
      '',
      '[plain http](http://example.com/a)',
      '',
      '![pic](javascript:alert(5))',
      '',
      '<div onclick="alert(6)">raw div</div>',
    ].join('\n'))
    expect(h).not.toMatch(/<script/i)
    expect(h).not.toMatch(/<img[^>]*onerror/i)
    expect(h).not.toMatch(/<div[^>]*onclick/i)
    expect(h).not.toMatch(/href="(?:javascript|data|http:)/i)
    expect(h).not.toMatch(/src="javascript/i)
    expect(h).not.toContain('dangerouslySetInnerHTML')
    // The markup is shown, as text.
    expect(h).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(h).toContain('&lt;img src=x onerror=&quot;alert(2)&quot;&gt;')
    expect(h).toContain('md link')
  })
})
