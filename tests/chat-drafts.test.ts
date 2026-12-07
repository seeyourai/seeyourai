// Unsent chat text is kept per bot and thread in memory, and forgotten once sent.

import { test, expect, describe } from 'bun:test'
import { createDraftStore, shouldRefocusAfterSend } from '../src/ui/chat-drafts.ts'

describe('draft store', () => {
  test('keeps a draft per bot and per thread', () => {
    const d = createDraftStore()
    d.set('helperbot', 'main', 'half a thought')
    d.set('otherbot', 'main', 'something else')
    d.set('helperbot', 'voice', 'in the talk thread')
    expect(d.get('helperbot', 'main')).toBe('half a thought')
    expect(d.get('otherbot', 'main')).toBe('something else')
    expect(d.get('helperbot', 'voice')).toBe('in the talk thread')
    expect(d.get('thirdbot', 'main')).toBe('')
  })
  test('clear (a send) forgets only that box', () => {
    const d = createDraftStore()
    d.set('helperbot', 'main', 'one')
    d.set('otherbot', 'main', 'two')
    d.clear('helperbot', 'main')
    expect(d.get('helperbot', 'main')).toBe('')
    expect(d.get('otherbot', 'main')).toBe('two')
  })
  test('emptying the box forgets the draft; spaces alone are not a draft', () => {
    const d = createDraftStore()
    d.set('helperbot', 'main', 'x')
    d.set('helperbot', 'main', '')
    expect(d.get('helperbot', 'main')).toBe('')
    d.set('helperbot', 'main', '  \n')
    expect(d.get('helperbot', 'main')).toBe('')
  })
  test('stores are independent (nothing is shared through storage)', () => {
    const a = createDraftStore(), b = createDraftStore()
    a.set('helperbot', 'main', 'only here')
    expect(b.get('helperbot', 'main')).toBe('')
  })
})

describe('focus after send', () => {
  test('Enter in the box keeps focus there, on any device', () => {
    expect(shouldRefocusAfterSend({ boxHadFocus: true, finePointer: false })).toBe(true)
  })
  test('the Send button on a computer hands focus back to the box', () => {
    expect(shouldRefocusAfterSend({ boxHadFocus: false, finePointer: true })).toBe(true)
  })
  test('a tap on Send on a phone with the keyboard down does not raise it', () => {
    expect(shouldRefocusAfterSend({ boxHadFocus: false, finePointer: false })).toBe(false)
  })
})
