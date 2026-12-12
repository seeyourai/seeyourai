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

describe('help for the nouns whose first word is a verb', () => {
  test('job, worker, instance and board with help, --help or -h are that noun\'s help', () => {
    for (const noun of ['job', 'worker', 'instance', 'board']) {
      for (const h of ['help', '--help', '-h']) expect(routeCommand([noun, h])).toEqual({ kind: 'help', path: [noun], asked: true })
    }
  })

  test('--help or -h after a verb is that verb\'s help', () => {
    expect(routeCommand(['job', 'run', '--help'])).toEqual({ kind: 'help', path: ['job', 'run'], asked: true })
    expect(routeCommand(['job', 'run', '--on', 'demo-host', '-h'])).toEqual({ kind: 'help', path: ['job', 'run'], asked: true })
    expect(routeCommand(['worker', 'invite', '--help'])).toEqual({ kind: 'help', path: ['worker', 'invite'], asked: true })
  })

  test('help as a later word, or inside a prompt, is not help', () => {
    expect(routeCommand(['job', 'run', 'help me write the docs'])).toMatchObject({ kind: 'run', verb: 'job' })
    expect(routeCommand(['board', 'add', 'help'])).toMatchObject({ kind: 'run', verb: 'board', args: ['add', 'help'] })
    expect(routeCommand(['job', 'list'])).toEqual({ kind: 'run', verb: 'job', args: ['list'], path: ['job'] })
  })

  test('other commands keep their own words', () => {
    expect(routeCommand(['mail', 'help'])).toEqual({ kind: 'run', verb: 'mail', args: ['help'], path: ['mail'] })
  })
})

describe('the CLI prints the usage and exits 0', () => {
  const cli = (...args: string[]) => Bun.spawnSync([process.execPath, 'run', 'src/cli.ts', ...args], {
    env: { ...process.env, SEEYOURAI_TEST_SANDBOX: '1', SEEYOURAI_HOME: '/nonexistent-seeyourai-home' },
  })

  for (const args of [['job', '--help'], ['job', '-h'], ['job', 'help'], ['worker', 'help'], ['instance', 'help'], ['board', 'help']]) {
    test(args.join(' '), () => {
      const r = cli(...args)
      expect(r.exitCode).toBe(0)
      expect(r.stdout.toString()).toContain(`  seeyourai ${args[0]} `)
      expect(r.stderr.toString()).not.toContain('unknown')
    })
  }

  test('a verb\'s --help prints that verb\'s lines; an unknown verb falls back to the noun', () => {
    const run = cli('job', 'run', '--help')
    expect(run.exitCode).toBe(0)
    expect(run.stdout.toString()).toContain('seeyourai job run')
    expect(run.stdout.toString()).not.toContain('seeyourai job cancel')
    const nope = cli('job', 'nope', '--help')
    expect(nope.exitCode).toBe(0)
    expect(nope.stdout.toString()).toContain('seeyourai job cancel')
  })
})
