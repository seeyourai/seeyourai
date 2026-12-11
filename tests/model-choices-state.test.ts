// "Runs on": picking another harness clears the model and never shows the old harness's list.
import { describe, expect, test } from 'bun:test'
import { choicesFor, choicesKey, modelAfterSwitch, received, type Loaded } from '../src/ui/model-choices-state.ts'

const grok = { models: [{ id: 'demo-grok-1', label: 'Demo Grok 1' }] }
const agy = { models: [{ id: 'demo-agy-1', label: 'Demo Agy 1' }] }

describe('model list per harness', () => {
  test('switching clears the model, unless going back to the saved harness', () => {
    expect(modelAfterSwitch('antigravity', 'grok', 'demo-grok-1')).toBe('')
    expect(modelAfterSwitch('grok', 'grok', 'demo-grok-1')).toBe('demo-grok-1')
  })
  test('right after a switch the old list is not shown (loading)', () => {
    const loaded: Loaded<typeof grok> = received(choicesKey('grok', 'grok'), grok)
    expect(choicesFor(loaded, choicesKey('antigravity', 'grok'))).toBeUndefined()
  })
  test('a late response from the old harness cannot fill the new list', () => {
    let loaded: Loaded<typeof grok> = null
    loaded = received(choicesKey('antigravity', 'grok'), agy) // the new harness answers first
    loaded = received(choicesKey('grok', 'grok'), grok) // the old one answers late and lands last
    expect(choicesFor(loaded, choicesKey('antigravity', 'grok'))).toBeUndefined()
    expect(choicesFor(loaded, choicesKey('grok', 'grok'))).toEqual(grok)
  })
  test('a failed ask is an answer (null), not endless loading', () => {
    expect(choicesFor(received(choicesKey('codex', 'grok'), null), choicesKey('codex', 'grok'))).toBeNull()
  })
})
