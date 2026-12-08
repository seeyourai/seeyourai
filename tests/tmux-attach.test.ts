// The command shown on the Terminal page to open a bot's tmux session from a terminal.

import { describe, expect, test } from 'bun:test'
import { attachCommand, shellQuote } from '../src/lib/system/tmux-attach.ts'

describe('attachCommand', () => {
  test('default socket: tmux finds it with no flag, the session by exact name', () => {
    expect(attachCommand('helperbot', {})).toBe('tmux attach -t =helperbot')
  })
  test('a daemon with its own TMUX_TMPDIR: -S names the socket tmux keeps there', () => {
    expect(attachCommand('helperbot', { tmuxTmpdir: '/home/demo/tmux', uid: 1000 })).toBe('tmux -S /home/demo/tmux/tmux-1000/default attach -t =helperbot')
  })
  test('odd characters are quoted for a shell, one quote included', () => {
    expect(attachCommand('adhoc-a b', {})).toBe("tmux attach -t '=adhoc-a b'")
    expect(attachCommand("x'; rm -rf ~ #", {})).toBe(`tmux attach -t '=x'\\''; rm -rf ~ #'`)
    expect(attachCommand('a', { tmuxTmpdir: '/home/demo/my tmux', uid: 1 })).toBe("tmux -S '/home/demo/my tmux/tmux-1/default' attach -t =a")
  })
  test('shellQuote leaves safe words bare and quotes empty and dollar signs', () => {
    expect(shellQuote('abc-1_2.3/x')).toBe('abc-1_2.3/x')
    expect(shellQuote('')).toBe("''")
    expect(shellQuote('$HOME')).toBe("'$HOME'")
  })
})

describe('AttachHint', async () => {
  // Imported by a computed name: browser files, outside the test tsconfig's libs.
  const ui = (f: string) => import(`../src/ui/${f}`)
  const { createElement } = await import('react')
  const { renderToStaticMarkup } = await import('react-dom/server')
  const { AttachHint } = (await ui('components/AttachHint.tsx')) as {
    AttachHint: (p: { host: string; command: string }) => import('react').ReactElement
  }
  test('names the computer, shows the command, has a Copy button, and how to leave and what not to press', () => {
    const h = renderToStaticMarkup(createElement(AttachHint, { host: 'demo-host', command: 'tmux attach -t =helperbot' }))
    expect(h).toContain('terminal on <b>demo-host</b>')
    expect(h).toContain('>tmux attach -t =helperbot</code>')
    expect(h).toMatch(/<button[^>]*>Copy<\/button>/)
    expect(h).toContain('Ctrl-b, then d')
    expect(h).toContain('Ctrl-C')
  })
})
