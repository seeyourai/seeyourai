// The menu's Computers row: only inside an app that reports `computers`, and it calls the bridge with no arguments.

import { describe, expect, test } from 'bun:test'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { computersAction } from '../src/ui/app-computers.ts'
import { menuItems } from '../src/ui/nav.ts'

const ui = (f: string) => import(`../src/ui/${f}`)
const { MenuPanel } = (await ui('components/NavMenu.tsx')) as {
  MenuPanel: (p: { items: ReturnType<typeof menuItems>; id: string; actions: { back(): void; forward(): void; reload(): void; computers?: (() => void) | null } }) => ReactElement
}
const none = { back() {}, forward() {}, reload() {} }
const draw = (computers: (() => void) | null) => renderToStaticMarkup(createElement(MenuPanel, { items: menuItems({ kind: 'tab', tab: 'home' }), id: 'm', actions: { ...none, computers } }))

describe('computers menu row', () => {
  test('no bridge, no capability or an older app: no action, no row', () => {
    expect(computersAction({})).toBeNull()
    expect(computersAction({ seeyourai: { capabilities: { call: 4 }, call: async () => 1 } })).toBeNull()
    expect(computersAction({ seeyourai: { capabilities: { computers: 0 }, call: async () => 1 } })).toBeNull()
    const html = draw(null)
    expect(html).not.toContain('ctl computers')
    expect(html).not.toContain('Open another computer saved in the app')
  })

  test('with the capability the row shows its hint and calls app.computers with no arguments', () => {
    const calls: unknown[][] = []
    const act = computersAction({ seeyourai: { capabilities: { computers: 1 }, call: async (...a: unknown[]) => { calls.push(a); return {} } } })
    expect(act).not.toBeNull()
    const html = draw(act)
    expect(html).toContain('ctl computers')
    expect(html).toContain('>Switch computer<')
    expect(html).toContain('Open another computer saved in the app')
    act!()
    expect(calls).toEqual([['app.computers']])
  })

  test('a refused call is swallowed', async () => {
    const act = computersAction({ seeyourai: { capabilities: { computers: 1 }, call: () => Promise.reject(new Error('unsupported')) } })
    expect(() => act!()).not.toThrow()
    await new Promise(r => setTimeout(r, 0))
  })
})
