// The dashboard's base components (shadcn/ui in src/ui/components/ui/, and Section / PropertyList on
// them): what they draw, rendered on the server. The point of them is that a page gets the standard
// spacing and the 44px touch size without setting either, so that is what is checked.

import { describe, expect, test } from 'bun:test'
import { createElement as h, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const ui = (f: string) => import(`../src/ui/${f}`)
type C = (p: Record<string, unknown>) => ReactElement
const { Button } = (await ui('components/ui/button.tsx')) as { Button: C }
const { Badge } = (await ui('components/ui/badge.tsx')) as { Badge: C }
const { Section, SectionStack } = (await ui('components/Section.tsx')) as { Section: C; SectionStack: C }
const { Property, PropertyChoices, PropertyList, PropertyOption } = (await ui('components/PropertyList.tsx')) as Record<'Property' | 'PropertyChoices' | 'PropertyList' | 'PropertyOption', C>
const draw = (e: ReactElement) => renderToStaticMarkup(e)

describe('Button', () => {
  test('the default is the solid brand colour, no gradient; every size is 44px tall on a phone or a touch screen', () => {
    const b = draw(h(Button, { children: 'Save' }))
    expect(b).toContain('data-slot="button"')
    expect(b).toContain('bg-primary text-primary-foreground')
    expect(b).not.toContain('accent-from')
    for (const size of ['default', 'sm', 'xs', 'lg', 'icon']) {
      const x = draw(h(Button, { size, children: 'x' }))
      expect(x).toContain('max-desk:min-h-11')
      expect(x).toContain('pointer-coarse:min-h-11')
    }
  })
  test('a class given to it wins over its own (cn resolves the conflict)', () => {
    const b = draw(h(Button, { variant: 'outline', size: 'sm', className: 'px-0', children: 'x' }))
    expect(b).toContain('px-0')
    expect(b).not.toContain('px-3 ')
  })
})

test('Badge tones are the dashboard\'s status colours', () => {
  expect(draw(h(Badge, { variant: 'ok', children: 'Done' }))).toContain('text-ok')
  expect(draw(h(Badge, { variant: 'attention', children: 'Waiting on you' }))).toContain('bg-warn')
})

describe('Section', () => {
  test('a title row of its own, 44px tall, with the action at its end, then the content', () => {
    const s = draw(h(Section, { title: 'Links', action: h(Button, { children: 'Edit' }), testid: 'x' }, h('p', null, 'body')))
    expect(s).toMatch(/^<section data-slot="section" aria-label="Links" data-testid="x" class="[^"]*gap-2/)
    expect(s).toMatch(/data-slot="section-header" class="[^"]*min-h-11/)
    expect(s.indexOf('data-slot="section-title"')).toBeLessThan(s.indexOf('data-slot="section-action"'))
    expect(s.indexOf('data-slot="section-action"')).toBeLessThan(s.indexOf('<p>body</p>'))
  })
  test('without an action there is no empty action box; a note sits beside the title', () => {
    const s = draw(h(Section, { title: 'Criteria', note: '1 of 2 done' }))
    expect(s).not.toContain('section-action')
    expect(s).not.toContain('min-h-11')
    expect(s).toContain('1 of 2 done')
  })
  test('a stack is the landmark it is asked to be', () => {
    expect(draw(h(SectionStack, { as: 'main', children: 'x' }))).toMatch(/^<main data-slot="section-stack"/)
  })
})

describe('PropertyList', () => {
  test('a property that can change is a button; its choices are drawn only while open', () => {
    const closed = draw(h(PropertyList, null, h(Property, { label: 'Status', value: 'Queue', open: false, onToggle: () => {} }, h(PropertyChoices, { label: 'Status' }, h(PropertyOption, { on: true, onPick: () => {}, children: 'Queue' })))))
    expect(closed).toContain('data-prop="status"')
    expect(closed).toContain('aria-expanded="false"')
    expect(closed).not.toContain('role="listbox"')
    const open = draw(h(PropertyList, null, h(Property, { label: 'Status', value: 'Queue', open: true, onToggle: () => {} }, h(PropertyChoices, { label: 'Status' }, h(PropertyOption, { on: true, onPick: () => {}, children: 'Queue' })))))
    expect(open).toContain('aria-expanded="true"')
    expect(open).toContain('role="listbox"')
    expect(open).toContain('aria-selected="true"')
  })
  test('a plain property is a row, with anything under it in its own strip', () => {
    const p = draw(h(Property, { label: 'Created', value: 'today', children: h(Button, { children: 'Move' }) }))
    expect(p).toContain('data-slot="property-row"')
    expect(p).not.toContain('aria-expanded')
    expect(p).toContain('data-slot="property-extra"')
  })
})
