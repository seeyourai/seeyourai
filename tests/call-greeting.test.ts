// The first words of a Live call (src/ui/call-greeting.ts): the sentence, how the boards are read with
// the time injected, and the once-per-call rule. Nothing sleeps: the timeout is a promise the test holds.

import { describe, expect, test } from 'bun:test'
import { composeGreeting, greetingText, greetStep, spokenTitle, type GreetingFacts, type GreetStepInput } from '../src/ui/call-greeting.ts'
import { workFacts } from '../src/ui/bot-list.ts'

const facts = (o: Partial<GreetingFacts> = {}): GreetingFacts => ({ known: true, nowTitle: null, nowCount: 0, queued: 0, waiting: 0, ...o })

describe('the sentence', () => {
  test('working, nothing needed', () => {
    expect(greetingText('helperbot', facts({ nowTitle: 'Order new soil sensors', nowCount: 1 })))
      .toBe('Hi, helperbot here. I am working on: Order new soil sensors. Nothing needed from you.')
  })
  test('nothing in progress, cards waiting', () => {
    expect(greetingText('helperbot', facts({ queued: 3, waiting: 2 })))
      .toBe('Hi, helperbot here. Nothing in progress right now. Two cards are waiting on you.')
    expect(greetingText('helperbot', facts({ waiting: 1 }))).toBe('Hi, helperbot here. Nothing in progress right now. One card is waiting on you.')
    expect(greetingText('helperbot', facts({ waiting: 12 }))).toContain('12 cards are waiting on you.')
  })
  test('several cards in progress: the first, and how many more', () => {
    expect(greetingText('helperbot', facts({ nowTitle: 'Water the plants', nowCount: 3, waiting: 1 })))
      .toBe('Hi, helperbot here. I am working on: Water the plants, and two more. One card is waiting on you.')
  })
  test('no board facts, or an empty board: just the name', () => {
    expect(greetingText('helperbot', null)).toBe('Hi, helperbot here.')
    expect(greetingText('helperbot', facts({ known: false }))).toBe('Hi, helperbot here.')
    expect(greetingText('helperbot', facts())).toBe('Hi, helperbot here.')
  })
  test('a bot on another computer is named without its host', () => {
    expect(greetingText('helperbot@demo-host', null)).toBe('Hi, helperbot here.')
  })
  test('titles are read as plain words: no markup, no links, cut at a word', () => {
    expect(spokenTitle('Fix **the** `build` (see https://example.com/x) now.')).toBe('Fix the build see now')
    const long = spokenTitle('word '.repeat(40))
    expect(long.length).toBeLessThanOrEqual(82)
    expect(long.endsWith('…')).toBe(true)
  })
})

describe('reading the boards', () => {
  const work = [{ bot: 'helperbot', now: [{ title: 'Order new soil sensors' }], counts: { now: 1, queue: 4 } }]
  const never = () => new Promise<void>(() => {})

  test('uses the same facts a Home row does', () => {
    expect(workFacts('helperbot', work, [{ bot: 'helperbot', title: 'x' }, { bot: 'other', title: 'y' }]))
      .toEqual({ known: true, nowTitle: 'Order new soil sensors', nowCount: 1, queued: 4, waiting: 1 })
    expect(workFacts('helperbot@demo-host', [{ bot: 'helperbot', host: 'demo-host', now: [] }], null).known).toBe(true)
  })
  test('composes from both reads', async () => {
    const t = await composeGreeting('helperbot', { work: async () => work, waiting: async () => [], timeout: never })
    expect(t).toBe('Hi, helperbot here. I am working on: Order new soil sensors. Nothing needed from you.')
  })
  test('time running out gives the name only, and a late read changes nothing', async () => {
    let release!: () => void
    const slow = new Promise<typeof work>(r => { release = () => r(work) })
    const t = composeGreeting('helperbot', { work: () => slow, waiting: async () => [], timeout: async () => {} })
    expect(await t).toBe('Hi, helperbot here.')
    release()
  })
  test('a failed read gives the name only; a failed waiting read still names the work', async () => {
    expect(await composeGreeting('helperbot', { work: async () => { throw new Error('down') }, waiting: async () => [], timeout: never })).toBe('Hi, helperbot here.')
    expect(await composeGreeting('helperbot', { work: async () => work, waiting: async () => { throw new Error('down') }, timeout: never }))
      .toContain('I am working on: Order new soil sensors.')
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
