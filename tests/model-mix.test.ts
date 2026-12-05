// Tests for the dashboard's model-mix formatter (src/ui/format.ts).
//
// This is the string that answers "which models did this bot actually use
// today, and which of them were sub-agents" — the fleet card has one line for
// it, so the formatting rules (what gets a 🤖, what gets turns instead of
// dollars, what gets truncated) are the whole feature.

import { describe, expect, test } from 'bun:test'
import { modelMix, modelNotes, observedBeforeLaunch, type FleetModelUse } from '../src/ui/format.ts'

const use = (o: Partial<FleetModelUse> & { model: string }): FleetModelUse => ({
  cost: 0,
  messages: 0,
  subCost: 0,
  subMessages: 0,
  ...o,
})

describe('modelMix', () => {
  test('shows each model with its spend, biggest first as given', () => {
    expect(
      modelMix([
        use({ model: 'claude-opus-5', cost: 8.1, messages: 40 }),
        use({ model: 'claude-fable-5', cost: 1.25, messages: 10 }),
      ]),
    ).toEqual(['opus-5 $8.10', 'fable-5 $1.25'])
  })

  test('marks the sub-agent share, and says "all" when a model is only sub-agents', () => {
    expect(
      modelMix([
        use({ model: 'claude-sonnet-5', cost: 4, messages: 20, subCost: 4, subMessages: 20 }),
        use({ model: 'claude-opus-5', cost: 10, messages: 30, subCost: 4, subMessages: 12 }),
      ]),
    ).toEqual(['sonnet-5 $4.00 🤖\u2009all', 'opus-5 $10.00 🤖\u200940%'])
  })

  test('a tiny sub-agent share reads as <1%, never as a 0% robot', () => {
    expect(modelMix([use({ model: 'claude-opus-5', cost: 100, messages: 50, subCost: 0.2, subMessages: 1 })])).toEqual([
      'opus-5 $100 🤖\u2009<1%',
    ])
  })

  test('falls back to turn counts when a model priced at $0', () => {
    // An unpriced/unknown model still ran real turns — "$0.00" would hide that.
    expect(modelMix([use({ model: 'some-local-model', cost: 0, messages: 7, subMessages: 7 })])).toEqual([
      'some-local-model 7 turns 🤖\u2009all',
    ])
    expect(modelMix([use({ model: 'some-local-model', cost: 0, messages: 1 })])).toEqual(['some-local-model 1 turn'])
  })

  test('truncates to the limit and says how many were dropped', () => {
    const models = ['a', 'b', 'c', 'd', 'e'].map(m => use({ model: m, cost: 1, messages: 1 }))
    expect(modelMix(models)).toEqual(['a $1.00', 'b $1.00', 'c $1.00', '+2 more'])
    expect(modelMix(models, 5)).toHaveLength(5) // nothing dropped, no "+N more"
  })

  test('an idle bot renders nothing rather than a row of zeroes', () => {
    expect(modelMix([])).toEqual([])
    expect(modelMix(undefined)).toEqual([])
  })
})

describe('modelNotes', () => {
  test('an unpinned model keeps saying so once a real model is known', () => {
    expect(modelNotes('claude-opus-5', 'system-default')).toEqual(['system default'])
  })
  test('surfaces a declared flag that disagrees with what is running', () => {
    expect(modelNotes('claude-opus-5', 'claude-fable-5')).toEqual(['declared fable-5'])
  })
  test('adds the age of the reading only once it is old enough to mislead', () => {
    const now = Date.parse('2026-01-16T12:00:00Z')
    const fresh = new Date(now - 60_000).toISOString()
    const old = new Date(now - 60 * 60_000).toISOString()
    expect(modelNotes('claude-opus-5', 'claude-opus-5', fresh, now)).toEqual([])
    expect(modelNotes('claude-opus-5', 'claude-opus-5', old, now)).toEqual(['1h 0m ago'])
  })
  test('a reading from before the current launch says "last run", however recent', () => {
    // The fleet card that read "15h 17m ago" on a bot "up 14h 16m".
    const now = Date.parse('2026-12-04T22:00:00Z')
    const seen = new Date(now - (15 * 60 + 17) * 60_000).toISOString()
    const launched = new Date(now - (14 * 60 + 16) * 60_000).toISOString()
    expect(modelNotes('claude-opus-5', 'system-default', seen, now, launched)).toEqual(['system default', 'last run · 15h 17m ago'])
    // Fresh, but still the previous run's: a restart a minute after its last turn.
    const justBefore = new Date(now - 2 * 60_000).toISOString()
    const justLaunched = new Date(now - 60_000).toISOString()
    expect(modelNotes('claude-opus-5', 'claude-opus-5', justBefore, now, justLaunched)).toEqual(['last run · 2m ago'])
    // A turn since the launch is this run's: only its age, once old.
    expect(modelNotes('claude-opus-5', 'claude-opus-5', launched, now, seen)).toEqual(['14h 16m ago'])
  })
})

describe('observedBeforeLaunch', () => {
  test('true only when both times are known and the reading is the older', () => {
    expect(observedBeforeLaunch('2026-12-04T06:00:00Z', '2026-12-04T07:00:00Z')).toBe(true)
    expect(observedBeforeLaunch('2026-12-04T08:00:00Z', '2026-12-04T07:00:00Z')).toBe(false)
    expect(observedBeforeLaunch('2026-12-04T06:00:00Z', null)).toBe(false)
    expect(observedBeforeLaunch(undefined, '2026-12-04T07:00:00Z')).toBe(false)
    expect(observedBeforeLaunch('garbage', '2026-12-04T07:00:00Z')).toBe(false)
  })
})
