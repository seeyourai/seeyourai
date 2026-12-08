import { describe, expect, test } from 'bun:test'
import { helpPath as helpPathOf, routeCommand as route } from '../src/lib/core/command-route.ts'
import { BOT_VERBS } from '../src/cli.ts'

// The CLI's own bot verbs.
const routeCommand = (argv: readonly string[]) => route(argv, BOT_VERBS)
const helpPath = (words: readonly string[]) => helpPathOf(words, BOT_VERBS)

describe('routeCommand', () => {
  test('every bot verb under agent or bot is the flat command of the same name', () => {
    for (const verb of BOT_VERBS) {
      const noun = routeCommand(['agent', verb, 'mybot', '--json'])
      const alias = routeCommand(['bot', verb, 'mybot', '--json'])
      const flat = routeCommand([verb, 'mybot', '--json'])
      expect(noun).toEqual({ kind: 'run', verb, args: ['mybot', '--json'], path: ['agent', verb] })
      expect(alias).toEqual(noun)
      expect(flat).toEqual(noun)
    }
  })

  test('agent restart x and bot restart x are restart x', () => {
    expect(routeCommand(['agent', 'restart', 'x'])).toEqual(routeCommand(['restart', 'x']))
    expect(routeCommand(['bot', 'restart', 'x'])).toEqual(routeCommand(['restart', 'x']))
    expect(routeCommand(['restart', 'x'])).toMatchObject({ kind: 'run', verb: 'restart', args: ['x'] })
  })

  test('commands that are not bot verbs are left as they were', () => {
    expect(routeCommand(['mail', 'doctor', 'x'])).toEqual({ kind: 'run', verb: 'mail', args: ['doctor', 'x'], path: ['mail'] })
    expect(routeCommand(['daemon', 'restart'])).toEqual({ kind: 'run', verb: 'daemon', args: ['restart'], path: ['daemon'] })
    expect(routeCommand(['internal', 'watchdog'])).toEqual({ kind: 'run', verb: 'internal', args: ['watchdog'], path: ['internal'] })
    expect(routeCommand(['frobnicate'])).toEqual({ kind: 'run', verb: 'frobnicate', args: [], path: ['frobnicate'] })
  })

  test('the agent or bot noun alone, or with help, is its help', () => {
    expect(routeCommand(['agent'])).toEqual({ kind: 'help', path: ['agent'], asked: false })
    expect(routeCommand(['bot'])).toEqual({ kind: 'help', path: ['agent'], asked: false })
    for (const h of ['--help', '-h', 'help']) {
      expect(routeCommand(['agent', h])).toEqual({ kind: 'help', path: ['agent'], asked: true })
      expect(routeCommand(['bot', h])).toEqual({ kind: 'help', path: ['agent'], asked: true })
    }
  })

  test('a word under agent or bot that is not a bot verb is unknown, not run', () => {
    expect(routeCommand(['agent', 'mail'])).toEqual({ kind: 'unknown', noun: 'agent', verb: 'mail' })
    expect(routeCommand(['bot', 'mail'])).toEqual({ kind: 'unknown', noun: 'bot', verb: 'mail' })
    expect(routeCommand(['bot', 'mybot', 'restart'])).toEqual({ kind: 'unknown', noun: 'bot', verb: 'mybot' })
  })

  test('there is no bots alias', () => {
    expect(routeCommand(['bots'])).toEqual({ kind: 'run', verb: 'bots', args: [], path: ['bots'] })
  })
})

test('helpPath names a command the way help does', () => {
  expect(helpPath([])).toEqual([])
  expect(helpPath(['restart'])).toEqual(['agent', 'restart'])
  expect(helpPath(['agent', 'restart'])).toEqual(['agent', 'restart'])
  expect(helpPath(['bot', 'restart'])).toEqual(['agent', 'restart'])
  expect(helpPath(['agent'])).toEqual(['agent'])
  expect(helpPath(['bot'])).toEqual(['agent'])
  expect(helpPath(['bot', 'nope'])).toEqual(['agent'])
  expect(helpPath(['mail'])).toEqual(['mail'])
})
