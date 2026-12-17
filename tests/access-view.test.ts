// The Access page: device approvals stay, and the short sign-in list is editable.

import { describe, expect, test } from 'bun:test'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

// Imported by a computed name: these are browser files, outside the test tsconfig's libs.
const ui = (f: string) => import(`../src/ui/${f}`)
const { parseRoute } = (await ui('App.tsx')) as { parseRoute(p: string): { kind: string; tab: string } }
type ShortSignInInfo = { state: string; devices?: { ip: string; label: string }[]; error?: string }
const { AccessView, ShortSignInPanel } = (await ui('views/AccessView.tsx')) as {
  AccessView: () => ReactElement
  ShortSignInPanel: (p: { list: ShortSignInInfo; reload: () => void }) => ReactElement
}

const panel = (list: ShortSignInInfo) => renderToStaticMarkup(createElement(ShortSignInPanel, { list, reload() { /* */ } }))

describe('Access page', () => {
  test('device requests and approved devices are there before any data arrives', () => {
    const html = renderToStaticMarkup(createElement(AccessView))
    expect(html).toContain('Device requests')
    expect(html).toContain('Approved devices')
    expect(html).not.toMatch(/\bPIN|typing/i)
  })
  test('the list: each device can be removed and one can be added', () => {
    const html = panel({ state: 'ok', devices: [{ ip: '192.0.2.4', label: 'tablet' }, { ip: '192.0.2.5', label: '' }] })
    expect(html).toContain('192.0.2.4')
    expect(html.match(/>Remove</g)).toHaveLength(2)
    expect(html).toContain('>Add<')
  })
  test('missing or damaged: says every sign-in is short, and never offers to add to a list it cannot read', () => {
    const missing = panel({ state: 'missing' })
    expect(missing).toContain('every sign-in on this computer lasts 2 hours')
    expect(missing).toContain('Start an empty list')
    const bad = panel({ state: 'corrupt', error: 'x' })
    expect(bad).toContain('damaged')
    expect(bad).not.toContain('Start an empty list')
    for (const h of [missing, bad]) expect(h).not.toContain('>Add<')
  })
  test('junk from an older or newer host does not throw', () => {
    for (const devices of [null, 'x', [null, 1, {}, { ip: 4 }]]) expect(() => panel({ state: 'ok', devices } as never)).not.toThrow()
  })
})

describe('routes', () => {
  test('/access', () => {
    expect(parseRoute('/access').tab).toBe('access')
  })
})
