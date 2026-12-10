import { describe, expect, test } from 'bun:test'
import { runLabel, runNote, runParts } from '../src/ui/run-label.ts'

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

describe('run note: plan or API key', () => {
  const b = { observedModel: 'claude-opus-5-5', effortSetting: { level: 'medium' }, permissions: { mode: 'auto' as const, running: 'auto' as const } }
  test('sits between the effort and the permission words', () => {
    expect(runNote({ ...b, auth: { kind: 'plan' } })!.text).toBe('Claude · Opus 5.5 · medium · Plan · auto mode')
    expect(runNote({ ...b, auth: { kind: 'plan', plan: 'Ultra' } })!.text).toBe('Claude · Opus 5.5 · medium · Ultra plan · auto mode')
    expect(runNote({ ...b, auth: { kind: 'api-key' } })!.title).toContain('API key')
  })
  test('unknown says nothing; another tool or a local model never gets it', () => {
    expect(runNote(b)!.text).toBe('Claude · Opus 5.5 · medium · auto mode')
    expect(runNote({ ...b, harness: 'codex', auth: { kind: 'plan' } })!.text).not.toContain('Plan')
    expect(runNote({ provider: { name: 'ollama' }, model: 'qwen3.5:2b', auth: { kind: 'api-key' } })!.text).toBe('Ollama · qwen3.5:2b')
  })
})

describe('run note (bot page, beside the status)', () => {
  const now = Date.parse('2026-12-07T12:00:00Z')
  test('observed model, friendly name, effort and its source', () => {
    const n = runNote({ observedModel: 'claude-opus-5-5', observedModelAt: '2026-12-07T11:00:00Z', effortSetting: { level: 'medium', source: 'settings' } }, now)!
    expect(n.text).toBe('Claude · Opus 5.5 · medium')
    expect(n.stale).toBe(false)
    expect(n.title).toContain('(settings)')
  })
  test('only declared: marked set:, muted', () => {
    const n = runNote({ model: 'claude-sonnet-5-5' }, now)!
    expect(n.text).toBe('set: Claude · Sonnet 5.5')
    expect(n.stale).toBe(true)
    expect(n.title).toContain('Not seen yet')
  })
  test('an old observation is muted, with its age', () => {
    const n = runNote({ observedModel: 'claude-fable-5-2', observedModelAt: '2026-12-05T12:00:00Z' }, now)!
    expect(n.text).toBe('Claude · Fable 5.2')
    expect(n.stale).toBe(true)
    expect(n.title).toContain('48 h ago')
  })
  test('unknown ids stay as-is; unknown effort is omitted', () => {
    expect(runNote({ observedModel: 'claude-newthing-9', effort: 'default' }, now)!.text).toBe('Claude · claude-newthing-9')
  })
  test('nothing known, or an older computer: nothing', () => {
    expect(runNote({ model: 'system-default', effort: 'unknown' }, now)).toBeNull()
    expect(runNote({ remote: {}, model: null }, now)).toBeNull()
  })
  test('a provider bot: its declared model, not marked set:', () => {
    expect(runNote({ provider: { name: 'ollama' }, model: 'qwen3.5:2b' }, now)!.text).toBe('Ollama · qwen3.5:2b')
  })
})
