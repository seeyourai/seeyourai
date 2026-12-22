// A clone started without a title gets a short, useful name, not the opening words of its brief ("You are a copy of…").

import { afterAll, describe, expect, test } from 'bun:test'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtemp } from './tmp.ts'
import { createInstanceService } from '../src/instances/instances.ts'
import { runInstanceCli } from '../src/instances/instance-cli.ts'
import type { InstanceTmux } from '../src/instances/instance-types.ts'
import { nameClone } from '../src/workers/instance-title.ts'

const dirs: string[] = []
afterAll(async () => { for (const d of dirs) await rm(d, { recursive: true, force: true }) })

async function fixture() {
  const home = await mkdtemp(join(tmpdir(), 'clone-name-'))
  dirs.push(home)
  const agentDir = join(home, 'agents', 'helperbot')
  await mkdir(join(agentDir, 'backlog'), { recursive: true })
  await writeFile(join(agentDir, 'AGENTS.md'), '# helperbot\n')
  let n = 0
  const sessions = new Set<string>()
  const tmux: InstanceTmux = { has: async s => sessions.has(s), start: async s => { sessions.add(s); return true }, kill: async s => sessions.delete(s), type: async () => true }
  const svc = createInstanceService({
    home, tmux, mail: { send: async () => {}, replies: async () => [] }, claudeBin: 'claude', selfRun: ['seeyourai'], waitS: 0, log: () => {},
    newId: () => `i-${(++n).toString(16).padStart(8, '0')}`,
    botInfo: async a => (a === 'helperbot' ? { dir: agentDir, botCmd: 'claude' } : null),
    brainHead: async () => '3b18e42c0ffee',
  })
  let said = ''
  const cli = (args: string[]) => { said = ''; return runInstanceCli(args, { home, env: {}, cwd: home, write: s => { said += s }, service: svc, instanceCaller: { list: async () => [] } as never }) }
  return { svc, cli, said: () => said }
}

const BRIEF = 'You are a copy of helperbot. Compare the seed order with the garden calendar.'

const NOW = new Date(2026, 11, 11, 7, 5).getTime()
const FALLBACK = 'Clone of helperbot, 12-11 07:05'

describe('the name made from a brief', () => {
  const table: [string, string, string][] = [
    ['a plain task', 'Check the seed order', 'Check the seed order'],
    ['a plain task keeps its own case', 'iPad layout check', 'iPad layout check'],
    ['an opening role sentence', 'You are a copy of helperbot. Check the seed order.', 'Check the seed order'],
    ['a copy, with a curly apostrophe', 'You’re a clone of helperbot. Check the seed order.', 'Check the seed order'],
    ['act as', 'Act as a gardener. Check the seed order.', 'Check the seed order'],
    ['several role sentences', 'You are a builder. You are working alone. Check the seed order.', 'Check the seed order'],
    ['a role line with no full stop', 'You are a copy of helperbot\nCheck the seed order', 'Check the seed order'],
    ['the task after a colon', 'You are the garden clone: check the seed order.', 'Check the seed order'],
    ['the task after "started to"', 'You are a copy of helperbot, started to check the seed order.', 'Check the seed order'],
    ['one word after the role is not a name', 'You are a copy of helperbot, here to help. Check the seed order.', 'Check the seed order'],
    ['a label', 'You are a builder. GOAL: every bed has a label. Why: so we can tell them apart.', 'Every bed has a label'],
    ['a stated goal wins over what comes before it', 'You are the garden clone. Alex: "Keep it going." Goal: a growing seed library.', 'A growing seed library'],
    ['a stated question', 'You are my clone. Research only: change no code. Question (their words): "which beds get sun?"', 'Which beds get sun'],
    ['a heading', '# Task\n\n- Please check the seed order', 'Check the seed order'],
    ['a wrapped line', 'Check the seed\norder today', 'Check the seed order today'],
    ['an abbreviation', 'Compare two beds, e.g. the north one', 'Compare two beds, e.g. the north one'],
    ['a long task, cut at a word', 'Compare every variety of tomato in the notes folder against the seed order', 'Compare every variety of tomato in the…'],
    ['one long word', 'x'.repeat(300), `${'x'.repeat(39)}…`],
    ['only a role', 'You are a copy of helperbot.', FALLBACK],
    ['one letter', 'a', FALLBACK],
    ['no words', ' \n -- ', FALLBACK],
    ['no brief', '', FALLBACK],
  ]
  for (const [what, brief, name] of table) test(what, () => expect(nameClone({ agent: 'helperbot', brief, now: NOW })).toBe(name))
})

describe('a clone started without a title', () => {
  test('is named after its task, not the opening role words', async () => {
    const { svc } = await fixture()
    const r = await svc.start({ agent: 'helperbot', task: BRIEF })
    if (!r.ok) throw new Error(r.error)
    expect(r.instance.title).toBe('Compare the seed order with the garden…')
  })

  test('the command line says the name used and how to change it; a given title is kept and nothing is added', async () => {
    const { cli, said } = await fixture()
    expect(await cli(['start', 'helperbot', '--here', '--task', BRIEF])).toBe(0)
    expect(said()).toContain('title:   Compare the seed order with the garden… (named for you; change it with: seeyourai instance rename i-00000001 "short name")')
    const given = await fixture()
    expect(await given.cli(['start', 'helperbot', '--here', '--task', BRIEF, '--title', 'Seed order'])).toBe(0)
    expect(given.said()).toContain('title:   Seed order\n')
    expect(given.said()).not.toContain('named for you')
  })
})
