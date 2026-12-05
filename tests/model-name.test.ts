import { describe, expect, test } from 'bun:test'
import { friendlyModel, modelEffortLine } from '../src/lib/claude/model-name.ts'

describe('friendlyModel', () => {
  test('current families', () => {
    expect(friendlyModel('claude-opus-5-5')).toBe('Opus 5.5')
    expect(friendlyModel('claude-sonnet-5-5')).toBe('Sonnet 5.5')
    expect(friendlyModel('claude-haiku-5-5')).toBe('Haiku 5.5')
    expect(friendlyModel('claude-fable-5-2')).toBe('Fable 5.2')
  })
  test('date stamps and context tags are dropped; a bare major has no point', () => {
    expect(friendlyModel('claude-opus-4-1-20250805')).toBe('Opus 4.1')
    expect(friendlyModel('claude-opus-5[1m]')).toBe('Opus 5')
  })
  test('the older word order', () => {
    expect(friendlyModel('claude-3-5-sonnet-20241022')).toBe('Sonnet 3.5')
  })
  test('anything else is the raw id; nothing is empty', () => {
    expect(friendlyModel('qwen3:8b')).toBe('qwen3:8b')
    expect(friendlyModel('claude-mystery-9')).toBe('claude-mystery-9')
    expect(friendlyModel(null)).toBe('')
  })
})

describe('modelEffortLine', () => {
  test('model and effort, either alone, and no effort for the default', () => {
    expect(modelEffortLine('claude-opus-5-5', 'high')).toBe('Opus 5.5 · high')
    expect(modelEffortLine('claude-opus-5-5', 'default')).toBe('Opus 5.5')
    expect(modelEffortLine('claude-opus-5-5', 'session-default')).toBe('Opus 5.5')
    expect(modelEffortLine(null, 'max')).toBe('max')
    expect(modelEffortLine(null, null)).toBe('')
  })
})

import { defaultEffort, isCurrentGeneration } from '../src/lib/claude/model-name.ts'
describe('generations and default effort', () => {
  test('current generation: 5.5 families and Fable 5.2, and newer', () => {
    for (const m of ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-fable-5-2', 'claude-opus-6', 'claude-fable-6-0']) expect(isCurrentGeneration(m)).toBe(true)
    for (const m of ['claude-opus-5', 'claude-opus-4-7', 'claude-fable-5-1', 'claude-sonnet-5', 'opus', 'qwen3', null]) expect(isCurrentGeneration(m as string)).toBe(false)
  })
  test('defaults', () => {
    expect(defaultEffort('claude-opus-5-5')).toBe('medium')
    expect(defaultEffort('claude-opus-4-7')).toBe('xhigh')
    expect(defaultEffort('claude-opus-4-6')).toBe('high')
  })
})
