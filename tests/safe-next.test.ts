// After signing in, a page goes to an address on its own origin or to `/`.

import { expect, test } from 'bun:test'
import { loginPage } from '../src/commands/login-page.ts'
import { safeNext } from '../src/lib/access/safe-next.ts'

const O = 'http://homebot.example:4300'
const BAD = ['//evil.example', '/\\evil.example', '\\\\evil.example', '/\t/evil.example', '/\n/evil.example', '\t//evil.example', 'https://evil.example/', 'javascript:alert(1)', 'evil.example', ' //evil.example', '']
const GOOD: [string, string][] = [['/', `${O}/`], ['/terminal?bot=x&cmd=a%20b#c', `${O}/terminal?bot=x&cmd=a%20b#c`], ['/%5Cevil.example', `${O}/%5Cevil.example`], ['/.//evil.example', `${O}//evil.example`]]

/** The function as the sign-in page has it. */
const inPage = () => {
  const src = /const safeNext = (function safeNext[\s\S]*?\n\});?\n/.exec(loginPage())
  expect(src).not.toBe(null)
  return new Function(`return ${src![1]}`)() as typeof safeNext
}

test('only this origin', () => {
  for (const f of [safeNext, inPage()]) {
    for (const n of BAD) expect([n, f(n, O)]).toEqual([n, '/'])
    expect(f(null, O)).toBe('/')
    for (const [n, to] of GOOD) {
      expect([n, f(n, O)]).toEqual([n, to])
      // Wherever the browser is, following it stays here.
      expect(new URL(f(n, O), `${O}/login`).origin).toBe(O)
    }
  }
})
