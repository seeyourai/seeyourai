// Self-test: the busy detector still recognises the canned screen of every tested Claude Code version.
// When TESTED_CLAUDE moves, record that version's busy screen here (and in the fixtures) first.

import { describe, expect, test } from 'bun:test'
import { readScreen } from '../src/screen/turn-lines.ts'
import { TESTED_CLAUDE } from '../src/lib/claude/claude-version.ts'
import { CLAUDE_CODE_SCREENS as S } from './fixtures/claude-code-screens.ts'

/** One recorded busy and idle screen per tested version. */
const SAMPLES: Record<string, { busy: string; idle: string }> = {
  '2.1.333': { busy: S.busy, idle: S.idle },
}

describe('busy detector self-test', () => {
  test('the tested version has a canned sample', () => {
    expect(Object.keys(SAMPLES)).toContain(TESTED_CLAUDE)
  })
  for (const [version, s] of Object.entries(SAMPLES)) {
    test(`recognises ${version}'s busy and idle screens`, () => {
      expect(readScreen(s.busy).idle).toBe(false)
      expect(readScreen(s.busy).why).toBe('it is on a turn')
      expect(readScreen(s.idle).idle).toBe(true)
    })
  }
})
