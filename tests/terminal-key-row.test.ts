// The full terminal's on-screen key row: the bytes each key sends, and the sticky Ctrl.
import { expect, test } from 'bun:test'
import { keyBytes, withCtrl } from '../src/ui/terminal-key-row.ts'
import { capabilitiesOf, capabilityOn, CAPABILITIES } from '../src/lib/access/capabilities.ts'

test('each key of the row sends what a terminal sends', () => {
  expect(keyBytes('Esc')).toBe('\x1b')
  expect(keyBytes('Tab')).toBe('\t')
  expect(keyBytes('Enter')).toBe('\r')
  expect(['Up', 'Down', 'Right', 'Left'].map(k => keyBytes(k as 'Up'))).toEqual(['\x1b[A', '\x1b[B', '\x1b[C', '\x1b[D'])
  // Application cursor mode (a full-screen program asked for it), and Ctrl+arrow.
  expect(keyBytes('Up', { appCursor: true })).toBe('\x1bOA')
  expect(keyBytes('Left', { ctrl: true, appCursor: true })).toBe('\x1b[1;5D')
})

test('sticky Ctrl turns the next character into its control code', () => {
  expect(withCtrl('c')).toBe('\x03')
  expect(withCtrl('C')).toBe('\x03')
  expect(withCtrl('[')).toBe('\x1b')
  expect(withCtrl(' ')).toBe('\x00')
  expect(withCtrl('?')).toBe('\x7f')
  expect(withCtrl('1')).toBe('1')
  expect(withCtrl('ls')).toBe('ls')
})

test('a capability nobody set reads as its one default; a set one keeps its value', () => {
  expect(CAPABILITIES.terminal.default).toBe(true)
  expect(capabilityOn({}, 'terminal')).toBe(CAPABILITIES.terminal.default)
  expect(capabilityOn({ terminal: false }, 'terminal')).toBe(false)
  expect(capabilitiesOf({})).toEqual({ terminal: true })
})
