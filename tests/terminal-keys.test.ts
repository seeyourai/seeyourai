// The Terminal page's key buttons: the server takes only names from a fixed list and maps each to
// one tmux key, and the page draws a button for each.

import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { webRoute } from '../src/commands/web-routes.ts'
import { TERMINAL_KEYS, isTerminalKey } from '../src/lib/system/terminal-keys.ts'
import { mkdtempSync } from './tmp'

const { KeyButtons } = (await import(`../src/ui/${'views/TerminalView.tsx'}`)) as { KeyButtons: (p: { disabled: boolean; onKey: (k: string) => void }) => import('react').ReactElement }

describe('terminal key allow-list', () => {
  test('each allowed name maps to the one tmux key it stands for', () => {
    expect(TERMINAL_KEYS).toEqual({ Enter: 'Enter', Esc: 'Escape', Up: 'Up', Down: 'Down', Space: 'Space', Tab: 'Tab' })
    for (const k of Object.keys(TERMINAL_KEYS)) expect(isTerminalKey(k)).toBe(true)
  })

  test('anything else is refused, including tmux key names, Ctrl keys and object-prototype names', () => {
    for (const k of ['C-c', 'Escape', 'enter', 'toString', '__proto__', '', 'Enter Enter', 7, null, undefined]) expect(isTerminalKey(k)).toBe(false)
  })
})

describe('the send route with a key', () => {
  const home = mkdtempSync(join(tmpdir(), 'syai-term-keys-'))
  mkdirSync(join(home, 'bots'))
  mkdirSync(join(home, 'brains', 'alpha'), { recursive: true })
  writeFileSync(join(home, 'brains', 'alpha', 'AGENTS.md'), '# alpha\n')
  writeFileSync(join(home, 'bots', 'alpha.env'), `BOT_DIR=${home}/brains/alpha\nTMUX_SESSION=alpha-s\n`)
  const route = webRoute({ port: 0, seeyouraiHome: home, hasSession: async s => s === 'alpha-s', remotePeers: async () => [] })
  const post = (body: unknown) => route(new Request('http://127.0.0.1/api/terminal/alpha/send', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }))!

  test('an unknown key is a 400 and nothing is sent', async () => {
    for (const key of ['C-c', 'rm -rf', 'Escape', 5, '']) {
      const res = (await post({ key }))!
      expect(res.status).toBe(400)
      expect(await res.json()).toEqual({ error: 'unknown key' })
    }
    rmSync(home, { recursive: true, force: true })
  })
})

describe('the key buttons', () => {
  test('one button per allowed key, in the order Enter, Esc, up, down, Space, Tab', () => {
    const html = renderToStaticMarkup(createElement(KeyButtons, { disabled: false, onKey: () => {} }))
    const keys = [...html.matchAll(/data-key="(\w+)"/g)].map(m => m[1])
    expect(keys).toEqual(['Enter', 'Esc', 'Up', 'Down', 'Space', 'Tab'])
    expect(html).toContain('↑')
    expect(html).not.toContain('disabled=""')
  })

  test('all are disabled while the session is not running', () => {
    const html = renderToStaticMarkup(createElement(KeyButtons, { disabled: true, onKey: () => {} }))
    expect(html.match(/disabled=""/g)?.length).toBe(6)
  })
})
