// The first words of a Live call (src/ui/call-greeting.ts): the one short line, and the once-per-call rule.

import { describe, expect, test } from 'bun:test'
import { greetingText, greetStep, type GreetStepInput } from '../src/ui/call-greeting.ts'

describe('the sentence', () => {
  test('one short line: name, then what is up', () => {
    expect(greetingText('helperbot')).toBe("Hey, helperbot here. What's up?")
  })
  test('a bot on another computer is named without its host', () => {
    expect(greetingText('helperbot@demo-host')).toBe("Hey, helperbot here. What's up?")
  })
})

describe('once per call', () => {
  const base: GreetStepInput = { liveOn: true, phase: 'listening', startedAt: 1000, doneFor: null, mode: 'open' }
  test('greets when the call first listens, once', () => {
    expect(greetStep(base)).toBe('greet')
    expect(greetStep({ ...base, doneFor: 1000 })).toBe('none') // a render again, or back to the call screen
    expect(greetStep({ ...base, doneFor: 1000, phase: 'hearing' })).toBe('none')
  })
  test('a new call is greeted again', () => {
    expect(greetStep({ ...base, doneFor: 1000, startedAt: 9000 })).toBe('greet')
  })
  test('waits while the microphone opens; nothing when off', () => {
    expect(greetStep({ ...base, phase: 'opening' })).toBe('wait')
    expect(greetStep({ ...base, liveOn: false, phase: 'off', startedAt: null })).toBe('none')
  })
  test('skipped (and settled) for hold-to-talk, or when the person already talks', () => {
    expect(greetStep({ ...base, mode: 'go' })).toBe('skip')
    expect(greetStep({ ...base, phase: 'hearing' })).toBe('skip')
    expect(greetStep({ ...base, phase: 'busy' })).toBe('skip')
  })
})
