// The page of a terminal on a worker: its address, and the words before it opens and when it is refused.

import { describe, expect, test } from 'bun:test'

const ui = (f: string) => import(`../src/ui/${f}`)
const { beforeOpening, refusalAction, stateRefusal } = (await ui('worker-terminal.ts')) as {
  beforeOpening(w: string, u?: string): string
  refusalAction(w: string, reason: string | undefined, path: string): { label: string; href?: string; act?: string }
  stateRefusal(w: string, state?: string): { reason: string; text: string } | null
}
const { computerTerminalHref } = (await ui('computer-page.ts')) as { computerTerminalHref(n: string): string }
const { parseRoute } = (await ui('App.tsx')) as { parseRoute(p: string): Record<string, unknown> }

describe('the address', () => {
  test("this computer's button leads to the terminal it always had, a worker's to a page of its own", () => {
    expect(computerTerminalHref('this-computer')).toBe('/terminal')
    expect(computerTerminalHref('demo-linux')).toBe('/machines/demo-linux/terminal')
    expect(parseRoute('/machines/demo-linux/terminal')).toEqual({ kind: 'computer', tab: 'machines', computer: 'demo-linux', terminal: true })
    expect(parseRoute('/machines/demo-linux').terminal).toBeUndefined()
  })
})

describe('the words', () => {
  test('before the first one: which computer, which user, and that it can do anything that user can, in one line', () => {
    const line = beforeOpening('demo-linux', 'demo')
    for (const w of ['demo-linux', 'the user demo', 'anything that user can do', 'reloading this page ends it', 'fresh sign-in']) expect(line).toContain(w)
    expect(line).not.toContain('\n')
    expect(beforeOpening('demo-linux', undefined)).toContain('the user its worker runs as')
  })
  test('a worker that may not is refused before anything is asked of it, with what to do', () => {
    expect(stateRefusal('demo-linux', 'ready')).toBeNull()
    expect(stateRefusal('demo-linux', undefined)).toBeNull()
    expect(stateRefusal('demo-linux', 'old')?.text).toContain('Update this computer first')
    expect(stateRefusal('demo-linux', 'off')?.text).toContain('seeyourai worker terminal on')
    expect(stateRefusal('demo-linux', 'untrusted')?.text).toContain('trusted')
    expect(stateRefusal('demo-linux', 'away')?.text).toContain('not connected')
  })
  test('each refusal has one button', () => {
    expect(refusalAction('demo-linux', 'terminal-old', '/x')).toEqual({ label: 'Update demo-linux', href: '/machines/demo-linux' })
    expect(refusalAction('demo-linux', 'terminal-busy', '/x')).toEqual({ label: 'End that one', act: 'end' })
    expect(refusalAction('demo-linux', 'terminal-away', '/x')).toEqual({ label: 'Try again', act: 'again' })
    expect(refusalAction('demo-linux', undefined, '/x')).toEqual({ label: 'Try again', act: 'again' })
  })
})
