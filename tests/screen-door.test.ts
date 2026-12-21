// The screen piece through its reading door (src/screen/look.ts): what may be done to a pane never contradicts itself, on any screen.

import { describe, expect, test } from 'bun:test'
import { lookAt } from '../src/screen/look.ts'

const DIM = '\x1b[2m'
const OFF = '\x1b[0m'
const line = '─'.repeat(40)
const box = (text: string) => `${line}\n❯ ${text}\n${line}\n  ? for shortcuts`

const SCREENS: Record<string, { pane: string | null; type: 'free' | 'busy' | 'draft' | 'blocked' }> = {
  'could not be read': { pane: null, type: 'busy' },
  'an empty box': { pane: `⏺ Done.\n\n${box('')}`, type: 'free' },
  'a grey hint in the box': { pane: `⏺ Done.\n\n${box(`${DIM}Try "fix the tests"${OFF}`)}`, type: 'free' },
  "someone's unsent text": { pane: `⏺ Done.\n\n${box('do not send thi')}`, type: 'draft' },
  'a turn': { pane: `✻ Baking… (12s · esc to interrupt)\n\n${box('')}`, type: 'busy' },
  'a permission question': {
    pane: ' Bash command\n\n   ls\n\n Do you want to proceed?\n ❯ 1. Yes\n   2. No\n\n Enter to confirm · Esc to cancel', type: 'blocked',
  },
  'a question in words nobody knows': { pane: ' Which colour?\n ❯ 1. Red\n   2. Blue\n\n Enter to select · Esc to cancel', type: 'blocked' },
  'nothing at all': { pane: '', type: 'blocked' },
}

for (const [name, s] of Object.entries(SCREENS)) {
  describe(name, () => {
    const screen = lookAt(s.pane)

    test(`typing: ${s.type}`, () => {
      expect(screen.typable()).toBe(s.type)
    })

    test('free to type means its box is there and empty, it is idle, and no question is open', () => {
      if (screen.typable() !== 'free') return
      expect(screen.box.state).toBe('ready')
      expect(screen.state).toMatchObject({ idle: true, empty: true })
      expect(screen.noQuestion).toBe(true)
      expect(screen.question).toBeNull()
    })

    test('a question and "no question" are never both true', () => {
      expect(screen.question !== null && screen.noQuestion).toBe(false)
    })
  })
}

test('a turn the hooks know of makes a free box busy, and never opens a blocked one', () => {
  expect(lookAt(SCREENS['an empty box']!.pane).typable({ turnOpen: true })).toBe('busy')
  expect(lookAt(SCREENS['a permission question']!.pane).typable({ turnOpen: true, busyOk: true })).toBe('blocked')
})
