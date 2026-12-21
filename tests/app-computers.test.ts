// The menu's Computers row: only inside an app that reports `computers`, and it calls the bridge with no arguments.

import { describe, expect, test } from 'bun:test'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { computersAction, computersApi, computersSheetOpen, setComputersSheet } from '../src/ui/app-computers.ts'
import { menuItems } from '../src/lib/core/nav.ts'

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

  test('with the capability the row shows as a plain row and calls app.computers with no arguments', () => {
    const calls: unknown[][] = []
    const act = computersAction({ seeyourai: { capabilities: { computers: 1 }, call: async (...a: unknown[]) => { calls.push(a); return {} } } })
    expect(act).not.toBeNull()
    const html = draw(act)
    expect(html).toContain('ctl computers')
    expect(html).toContain('>Switch computer<')
    expect(html).not.toContain('saved in the app')
    act!()
    expect(calls).toEqual([['app.computers']])
  })

  test('a refused call is swallowed', async () => {
    const act = computersAction({ seeyourai: { capabilities: { computers: 1 }, call: () => Promise.reject(new Error('unsupported')) } })
    expect(() => act!()).not.toThrow()
    await new Promise(r => setTimeout(r, 0))
  })

  test('version 2 opens the page\'s own sheet; version 1 still opens the app\'s switcher', async () => {
    const calls: unknown[][] = []
    const w = (n: number) => ({ seeyourai: { capabilities: { computers: n }, call: async (...a: unknown[]) => { calls.push(a); return {} } } })
    computersAction(w(1))!()
    expect(calls).toEqual([['app.computers']])
    expect(computersSheetOpen()).toBe(false)
    computersAction(w(2))!()
    expect(computersSheetOpen()).toBe(true)
    expect(calls.length).toBe(1)
    setComputersSheet(false)
  })

  test('the sheet\'s calls: none in a browser or at version 1; each names the app call', async () => {
    expect(computersApi({})).toBeNull()
    expect(computersApi({ seeyourai: { capabilities: { computers: 1 }, call: async () => 1 } })).toBeNull()
    const calls: unknown[][] = []
    const api = computersApi({ seeyourai: { capabilities: { computers: 2 }, call: async (...a: unknown[]) => { calls.push(a); return {} } } })!
    await api.list(); await api.switchTo('a'); await api.rename('a', 'Home'); await api.move('a', -1); await api.add(); await api.remove('a')
    expect(calls).toEqual([
      ['computers.list', {}], ['computers.switch', { id: 'a' }], ['computers.rename', { id: 'a', name: 'Home' }], ['computers.move', { id: 'a', by: -1 }],
      ['computers.add', {}], ['computers.remove', { id: 'a' }],
    ])
  })

  test('the sheet draws name first, address small, a current badge, and no hint on the menu row', async () => {
    const { ComputersView } = (await ui('components/ComputersSheet.tsx')) as { ComputersView: (p: { list: unknown }) => ReactElement }
    const html = renderToStaticMarkup(createElement(ComputersView, { list: { current: 'a', max: 12, computers: [
      { id: 'a', name: 'demo-mac', url: 'https://demo-mac.example.ts.net:4301', current: true, encrypted: true },
      { id: 'b', name: 'demo-linux', url: 'http://demo-linux:4301', current: false, encrypted: false },
    ] } }))
    expect(html).toContain('demo-mac')
    expect(html).toContain('demo-mac.example.ts.net:4301')
    expect(html.match(/computer-current/g)?.length).toBe(1)
    expect(html).toContain('Not encrypted')
    expect(html).toContain('Add a computer')
  })
})
