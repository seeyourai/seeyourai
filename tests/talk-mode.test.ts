// Which view the talk page opens in (src/ui/talk-mode.ts).

import { describe, expect, test } from 'bun:test'
import { initialTalkMode } from '../src/ui/talk-mode.ts'

describe('initialTalkMode', () => {
  test('no microphone here (plain http): chat, whatever was chosen last', () => {
    expect(initialTalkMode(null, false)).toBe('chat')
    expect(initialTalkMode('talk', false)).toBe('chat')
    expect(initialTalkMode('chat', false)).toBe('chat')
  })
  test('with a microphone: the view chosen last, else talk', () => {
    expect(initialTalkMode(null, true)).toBe('talk')
    expect(initialTalkMode('talk', true)).toBe('talk')
    expect(initialTalkMode('chat', true)).toBe('chat')
    expect(initialTalkMode('nonsense', true)).toBe('talk')
  })
})
