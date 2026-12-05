import { describe, expect, test } from 'bun:test'
import { runLabel, runParts } from '../src/ui/run-label.ts'

const label = (b: Parameters<typeof runParts>[0], drop: 0 | 1 | 2 = 0) => { const p = runParts(b); return p && runLabel(p, drop) }

describe('run label', () => {
  test('Claude with its observed model and effort', () => {
    const b = { model: 'system-default', observedModel: 'claude-opus-5-5', effortSetting: { level: 'high' } }
    expect(label(b)).toBe('Claude · Opus 5.5 · high')
  })
  test('narrow screens give up the effort first, then the provider word, never the model', () => {
    const b = { observedModel: 'claude-opus-5-5', effortSetting: { level: 'high' } }
    expect(label(b, 1)).toBe('Claude · Opus 5.5')
    expect(label(b, 2)).toBe('Opus 5.5')
  })
  test('Ollama: provider and model, no effort', () => {
    const b = { provider: { name: 'ollama' }, model: 'qwen3.5:2b', effortSetting: { level: 'medium' } }
    expect(label(b)).toBe('Ollama · qwen3.5:2b')
    expect(label(b, 2)).toBe('qwen3.5:2b')
  })
  test('an unknown model: just the provider, and it is not dropped', () => {
    expect(label({ model: 'system-default' })).toBe('Claude')
    expect(label({ model: 'system-default' }, 2)).toBe('Claude')
    expect(label({ provider: { name: 'ollama' }, model: 'system-default' }, 2)).toBe('Ollama')
  })
  test('an unknown effort is left out; a declared model stands in until one is observed', () => {
    expect(label({ model: 'claude-opus-4-7', effortSetting: { level: 'unknown' } })).toBe('Claude · Opus 4.7')
    expect(label({ observedModel: 'claude-opus-5-5', effort: 'session-default' })).toBe('Claude · Opus 5.5')
  })
  test('another computer: only what its data carries', () => {
    expect(runParts({ remote: {}, model: 'system-default' })).toBeNull()
    expect(label({ remote: {}, observedModel: 'claude-sonnet-5-5', effortSetting: { level: 'medium' } })).toBe('Claude · Sonnet 5.5 · medium')
    expect(label({ remote: {}, observedModel: 'qwen3:8b' })).toBe('qwen3:8b')
  })
})
