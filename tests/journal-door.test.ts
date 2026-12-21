// The front door of the call journal (src/journal/index.ts).

import { expect, test } from 'bun:test'
import { ENV_TALK_JOURNAL, parseJournalConfig, parseJournalFlag, spokenText } from '../src/journal/index.ts'

test('off unless the agent asks for it, and it says which threads', () => {
  expect(parseJournalConfig({}).enabled).toBe(false)
  expect(parseJournalConfig({ [ENV_TALK_JOURNAL]: 'on' }).enabled).toBe(true)
  expect(parseJournalConfig({ [ENV_TALK_JOURNAL]: 'off' }).enabled).toBe(false)
})

test('as typed for a new agent: off, or the threads it keeps notes on; a mistake is said, not guessed at', () => {
  expect(parseJournalFlag('off')).toEqual({ on: false })
  expect(parseJournalFlag('main,garden')).toMatchObject({ on: true })
  expect(() => parseJournalFlag('main,,garden')).toThrow('--talk-journal')
  expect(() => parseJournalFlag('main,main')).toThrow('distinct')
})

test('what was said comes back without what the call added', () => {
  expect(spokenText('in', 'Shall we plant beans?\n\n(spoken on a call; reply short)')).toBe('Shall we plant beans?')
  expect(spokenText('out', 'Yes, in May.')).toBe('Yes, in May.')
})
