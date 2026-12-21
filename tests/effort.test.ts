import { describe, expect, test } from 'bun:test'
import { envPrefix, resolveEffort, settingsFlag } from '../src/agent-settings/effort.ts'

const OPUS55 = 'claude-opus-5-5'
const top = (l: string) => JSON.stringify({ effortLevel: l })
const saved = (model: string, l: string) => JSON.stringify({ modelSettings: { [model]: { effortLevel: l } } })

describe('resolveEffort, step by step', () => {
  test('1. CLAUDE_CODE_EFFORT_LEVEL beats everything: env file, then the launch command prefix', () => {
    const rest = { observedModel: OPUS55, botCmd: 'claude --effort low', userSettings: saved(OPUS55, 'high') }
    expect(resolveEffort({ ...rest, envLevel: 'max' })).toEqual({ level: 'max', source: 'environment' })
    expect(resolveEffort({ ...rest, botCmd: 'CLAUDE_CODE_EFFORT_LEVEL=xhigh claude --effort low' })).toEqual({ level: 'xhigh', source: 'environment' })
  })
  test('3. --effort beats settings', () => {
    expect(resolveEffort({ observedModel: OPUS55, botCmd: 'claude --effort low', botSettings: saved(OPUS55, 'high') })).toEqual({ level: 'low', source: 'launch command' })
    expect(resolveEffort({ observedModel: OPUS55, botCmd: 'claude --effort=max' }).level).toBe('max')
  })
  test('4. the level saved for the model, by model id, in user settings: the real install', () => {
    expect(resolveEffort({ observedModel: OPUS55, botCmd: 'claude', userSettings: saved(OPUS55, 'high') }))
      .toEqual({ level: 'high', source: 'saved for this model in your Claude settings' })
  })
  test('modelSettings matches by id: another model is not it; a dated or [1m] id is the same model', () => {
    const user = saved('claude-sonnet-5-5', 'high')
    expect(resolveEffort({ observedModel: OPUS55, userSettings: user })).toEqual({ level: 'medium', source: 'Claude default for Opus 5.5' })
    expect(resolveEffort({ observedModel: 'claude-opus-5-5[1m]', userSettings: saved(OPUS55, 'low') }).level).toBe('low')
    expect(resolveEffort({ observedModel: 'claude-opus-5-5-20260101', userSettings: saved(OPUS55, 'low') }).level).toBe('low')
  })
  test('user top-level effortLevel is IGNORED for a 5.5 model and honoured for an older one', () => {
    expect(resolveEffort({ observedModel: OPUS55, userSettings: top('high') })).toEqual({ level: 'medium', source: 'Claude default for Opus 5.5' })
    expect(resolveEffort({ observedModel: 'claude-fable-5-2', userSettings: top('high') }).source).toBe('Claude default for Fable 5.2')
    expect(resolveEffort({ observedModel: 'claude-opus-4-6', userSettings: top('low') })).toEqual({ level: 'low', source: 'your Claude settings' })
    expect(resolveEffort({ observedModel: 'claude-opus-5', userSettings: top('low') }).level).toBe('low') // 5, not 5.5
  })
  test('top-level effortLevel IS honoured from bot settings and the --settings file, for any model', () => {
    expect(resolveEffort({ observedModel: OPUS55, botSettings: top('high') })).toEqual({ level: 'high', source: 'agent settings' })
    expect(resolveEffort({ observedModel: OPUS55, botCmd: 'claude --settings /x/s.json', settingsFlag: top('low') })).toEqual({ level: 'low', source: '--settings file' })
  })
  test('within one file the model\'s saved level beats the top-level key', () => {
    const both = JSON.stringify({ effortLevel: 'low', modelSettings: { [OPUS55]: { effortLevel: 'xhigh' } } })
    expect(resolveEffort({ observedModel: OPUS55, botSettings: both })).toEqual({ level: 'xhigh', source: 'saved for this model in agent settings' })
  })
  test('across files the highest scope decides: --settings, agent local, agent shared, user', () => {
    const all = { observedModel: OPUS55, settingsFlag: top('low'), botSettingsLocal: top('medium'), botSettings: top('high'), userSettings: saved(OPUS55, 'xhigh') }
    expect(resolveEffort(all).level).toBe('low')
    expect(resolveEffort({ ...all, settingsFlag: null }).level).toBe('medium')
    expect(resolveEffort({ ...all, settingsFlag: null, botSettingsLocal: null }).level).toBe('high')
    // a file with nothing for this model passes through; the user's saved level for it then decides
    expect(resolveEffort({ ...all, settingsFlag: null, botSettingsLocal: null, botSettings: null })).toEqual({ level: 'xhigh', source: 'saved for this model in your Claude settings' })
    // a bot's top-level key outranks the user's saved level: the higher file wins outright
    expect(resolveEffort({ observedModel: OPUS55, botSettings: top('low'), userSettings: saved(OPUS55, 'high') }).level).toBe('low')
  })
  test('5. the model default: medium for 5.5 and Fable 5.2, xhigh for Opus 4.7, high for others', () => {
    for (const m of [OPUS55, 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-fable-5-2', 'claude-fable-5-3']) expect(resolveEffort({ observedModel: m }).level).toBe('medium')
    expect(resolveEffort({ observedModel: 'claude-opus-4-7' })).toEqual({ level: 'xhigh', source: 'Claude default for Opus 4.7' })
    expect(resolveEffort({ observedModel: 'claude-opus-4-6' }).level).toBe('high')
  })
  test('which model: observed, else --model, else the settings model; none = unknown', () => {
    expect(resolveEffort({ botCmd: 'claude --model claude-opus-4-7' }).level).toBe('xhigh')
    expect(resolveEffort({ observedModel: OPUS55, botCmd: 'claude --model claude-opus-4-7' }).level).toBe('medium')
    expect(resolveEffort({ userSettings: JSON.stringify({ model: 'claude-opus-4-7' }) }).level).toBe('xhigh')
    expect(resolveEffort({})).toEqual({ level: 'unknown', source: 'model not known yet' })
    expect(resolveEffort({ botCmd: 'claude --model opus' }).level).toBe('unknown') // an alias names no version
  })
  test('model-free sources still answer when the model is unknown; user top-level does not', () => {
    expect(resolveEffort({ botSettings: top('high') }).level).toBe('high')
    expect(resolveEffort({ userSettings: top('high') }).level).toBe('unknown')
  })
  test('a broken file, an unaccepted level and max in settings fall through', () => {
    expect(resolveEffort({ observedModel: OPUS55, botSettings: '{nope', userSettings: saved(OPUS55, 'high') }).level).toBe('high')
    expect(resolveEffort({ observedModel: OPUS55, botSettings: top('max') }).source).toBe('Claude default for Opus 5.5')
  })
})

describe('reading the launch command', () => {
  test('env prefix words', () => {
    expect(envPrefix('A=1 CLAUDE_CODE_EFFORT_LEVEL="high" claude', 'CLAUDE_CODE_EFFORT_LEVEL')).toBe('high')
    expect(envPrefix('claude CLAUDE_CODE_EFFORT_LEVEL=high', 'CLAUDE_CODE_EFFORT_LEVEL')).toBeNull()
  })
  test('--settings: a path or inline JSON', () => {
    expect(settingsFlag('claude --settings /a/b.json --model x')).toBe('/a/b.json')
    expect(settingsFlag(`claude --settings '{"effortLevel":"low"}'`)).toBe('{"effortLevel":"low"}')
    expect(settingsFlag('claude')).toBeNull()
  })
})
