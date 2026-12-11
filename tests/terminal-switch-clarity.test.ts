// The Access page when the computer-wide Terminal is off: rows read off, with one notice and one way back on.

import { describe, expect, test } from 'bun:test'
import { isTerminalOffError, terminalSwitchView, TERMINAL_SWITCH_HREF } from '../src/ui/access-state.ts'

describe('terminalSwitchView', () => {
  test('computer Terminal off: the row shows off and disabled with a hint, whatever its stored value', () => {
    for (const on of [true, false]) {
      expect(terminalSwitchView(false, on, false)).toEqual({ checked: false, disabled: true, hint: 'Off for this whole computer' })
    }
  })
  test('computer Terminal on, or not known yet: the row shows its own value', () => {
    expect(terminalSwitchView(true, true, false)).toEqual({ checked: true, disabled: false, hint: null })
    expect(terminalSwitchView(undefined, true, true)).toEqual({ checked: true, disabled: true, hint: null })
  })
})

describe('terminal-off error', () => {
  test('recognises the server message and links to the Access notice', () => {
    expect(isTerminalOffError('Terminal is off on this computer. The owner can turn it on from the Access page, signed in.')).toBe(true)
    expect(isTerminalOffError('Could not connect')).toBe(false)
    expect(TERMINAL_SWITCH_HREF).toBe('/access#terminal-notice')
  })
})
