// The first page of a new install says how to get in: a PIN at the computer itself, a code on another device.
import { describe, expect, test } from 'bun:test'
import { loginPage } from '../src/commands/login-page.ts'

describe('login page, first device', () => {
  const html = loginPage()
  test('names the command that prints the code, ready to copy, and what to do when it expired', () => {
    expect(html).toContain('<code id="enrollCmd">seeyourai auth enroll</code>')
    expect(html).toContain('id="copyEnrollCmd"')
    expect(html).toContain('runs out after a few minutes')
    expect(html).toContain('run the same command for a new one')
  })
  test('at the computer itself it names the PIN command, not the code (a code is refused at localhost)', () => {
    expect(html).toContain('<code id="firstPinCmd">seeyourai auth pin</code>')
    expect(html).toContain("if (!state.configured && onLoopback)")
  })
  test('never carries a code itself', () => {
    expect(html).not.toMatch(/\b\d{3} ?\d{3} ?\d{3}\b/)
  })
})
