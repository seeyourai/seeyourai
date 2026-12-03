import { describe, expect, test } from 'bun:test'
import { parseArgs, usageOf } from '../src/lib/core/args.ts'

describe('parseArgs', () => {
  test('collects positionals in order', () => {
    const r = parseArgs(['a', 'b', 'c'])
    expect(r.positionals).toEqual(['a', 'b', 'c'])
    expect(r.values).toEqual({})
    expect(r.bools).toEqual({})
  })

  test('value flags consume the next token', () => {
    const r = parseArgs(['demo', '--repo', 'url', '--dir', '/x'], { valueFlags: ['repo', 'dir'] })
    expect(r.positionals).toEqual(['demo'])
    expect(r.values).toEqual({ repo: 'url', dir: '/x' })
  })

  test('bool flags are standalone switches', () => {
    const r = parseArgs(['demo', '--no-alias'], { boolFlags: ['no-alias'] })
    expect(r.positionals).toEqual(['demo'])
    expect(r.bools['no-alias']).toBe(true)
  })

  test('mixes positionals, values, and bools regardless of order', () => {
    const r = parseArgs(['--latest', 'name', '--from', 'cli', 'extra'], {
      valueFlags: ['from'],
      boolFlags: ['latest'],
    })
    expect(r.positionals).toEqual(['name', 'extra'])
    expect(r.values).toEqual({ from: 'cli' })
    expect(r.bools.latest).toBe(true)
  })

  test('throws on an unknown flag', () => {
    expect(() => parseArgs(['--bogus'], { valueFlags: ['from'] })).toThrow(/unknown arg '--bogus'/)
  })

  test('throws when a value flag is missing its value', () => {
    expect(() => parseArgs(['--from'], { valueFlags: ['from'] })).toThrow(/--from needs a value/)
  })
})

test('one command\'s help: its lines and what is under them, nothing of the next', () => {
  const text = 'top\n\n  seeyourai new [name]   make\n       [--dir]\n  seeyourai newer   other\n       more\n  seeyourai new --x   again\n\nBots are\n'
  expect(usageOf(text, ['new'])).toBe('  seeyourai new [name]   make\n       [--dir]\n  seeyourai new --x   again\n')
  expect(usageOf(text, ['nope'])).toBeNull()
  expect(usageOf(text, [''])).toBeNull()
  expect(usageOf(text, [])).toBeNull()
})

test('a noun\'s help is every line under it; a verb of it, only its own', () => {
  const text = 'Bots\n  seeyourai bot list   all\n  seeyourai bot new [name]   make\n       [--dir]\nMail\n  seeyourai mail doctor   test\n'
  expect(usageOf(text, ['bot'])).toBe('  seeyourai bot list   all\n  seeyourai bot new [name]   make\n       [--dir]\n')
  expect(usageOf(text, ['bot', 'new'])).toBe('  seeyourai bot new [name]   make\n       [--dir]\n')
  expect(usageOf(text, ['bot', 'gone'])).toBeNull()
  expect(usageOf(text, ['new'])).toBeNull()
})
