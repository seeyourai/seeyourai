// "Is the bot on a turn?" is read three ways, from loosest to most careful. This pins what each
// says about the same screens, so one can be moved or rebuilt without another's answer changing:
//   hint     showsTurn(pane, { spinner: false }): "esc to interrupt" anywhere — whether a typed
//            command waits (send-command, idle-clear, the app API, mail doctor)
//   turn     showsTurn(pane): that, or a spinner line anywhere (bot readiness, the open-turn watch)
//   screen   readScreen: only where Claude Code itself writes, and its input box (schedules)

import { describe, expect, test } from 'bun:test'
import { readScreen, showsTurn } from '../src/screen/turn-lines.ts'

const rule = '─'.repeat(60)
const pane = (above: string, inBox = '❯ ') => `${above}\n${rule}\n${inBox}\n${rule}\n  ⏵⏵ bypass permissions on\n`

// [name, pane, hint, turn, screen-idle]
const CASES: [string, string, boolean, boolean, boolean][] = [
  ['idle, done spinner', pane('✻ Baked for 12s'), false, false, true],
  ['spinner with the hint', pane('✻ Baking… (12s · esc to interrupt)'), true, true, false],
  ['spinner without the hint', pane('✳ Baking… (12s · thinking)'), false, true, false],
  ['bare spinner', pane('⏺ Reading.\n\n· Baking…'), false, true, false],
  ['hint only in the footer', pane('').replace('permissions on', 'permissions on · esc to interrupt'), true, true, false],
  ['an answer quoting the hint', pane('⏺ It says "esc to interrupt" while it works.'), true, true, true],
  ['an answer quoting a spinner line', pane('⏺ Like this:\n\n  ✻ Baking… (12s · esc to interrupt)\n  * Baking…'), true, true, true],
  ['a list item with an ellipsis', pane('⏺ This:\n  * a list in its answer…'), false, false, true],
  ['a bullet whose ellipsis is mid-word', pane('⏺ ok\n* see a…b'), false, true, true],
  ['a draft in the box', pane('', '❯ half a sentence'), false, false, true],
  ['a dialog', 'Do you want to proceed?\n❯ 1. Yes\n  2. No\n\nEsc to cancel', false, false, false],
]

describe('the three busy readings', () => {
  for (const [name, p, hint, turn, idle] of CASES) {
    test(name, () => {
      expect(showsTurn(p, { spinner: false })).toBe(hint)
      expect(showsTurn(p)).toBe(turn)
      expect(readScreen(p).idle).toBe(idle)
    })
  }
})
