// The brain functions (src/brain-api): each defined once; schemas, CLI, guards and errors. Names are invented.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { brainApiHelp, brainTools, callBrainTool, invoke, isApiCall, runBrainApiCli } from '../src/brain-api/index.ts'
import type { Caller } from '../src/brain-api/index.ts'
import { brainBrief } from '../src/commands/brain-brief.ts'
import { inTurn, listChanges } from '../src/brain/brain-changes.ts'
import { listNotes, readNote, searchNotes } from '../src/link/brain-link.ts'
import { mkdtempSync } from './tmp'

let root = ''
let home = ''
let dir = ''
const HELPER_ID = `agent_${'1'.repeat(32)}`
const NOW = Date.UTC(2026, 11, 18, 12, 0, 0)
const fm = (name: string, description: string, extra = '') => `---\nname: ${name}\ndescription: ${description}\n${extra}metadata:\n  type: project\n---\n`
const self = (): Caller => ({ home, env: { BOT_NAME: 'helperbot' }, now: NOW })
const outsider = (): Caller => ({ home, env: {}, now: NOW })

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'brainapi-')))
  home = join(root, 'home')
  dir = join(root, 'brain', 'agents', 'helperbot')
  for (const d of [join(home, 'bots'), join(root, 'brain', '.git'), join(dir, 'memory')]) mkdirSync(d, { recursive: true })
  writeFileSync(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${dir}\nBOT_CMD=claude\nBOT_ID=${HELPER_ID}\nBOT_DISPLAY_NAME=Helper Bot\nBOT_DESCRIPTION=Helps with demo chores\nIDLE_CLEAR_MINUTES=30\nTELEGRAM_BOT_TOKEN=123456:not-a-real-token\nTELEGRAM_CHAT_ID=999\n`)
  writeFileSync(join(home, 'bots', 'otherbot.env'), `BOT_DIR=${join(root, 'other')}\nBOT_ID=agent_${'2'.repeat(32)}\n`)
  const w = (n: string, t: string) => writeFileSync(join(dir, 'memory', n), t)
  w('deploy-steps.md', `${fm('deploy-steps', 'How a deploy is done on demo-host')}\nRun the release, then check the dashboard.\n`)
  w('dashboard-port.md', `${fm('dashboard-port', 'The dashboard port')}\nThe dashboard listens on 4817; a deploy restarts it.\n`)
  w('family-plans.md', `${fm('family-plans', 'deploy plans for the weekend', 'private: true\n')}\nnot for anyone else\n`)
  w('MEMORY.md', '- [deploy](deploy-steps.md)\n')
  writeFileSync(join(dir, 'CLAUDE.md'), '# helperbot\n\n## Taught\n\n- Always say what you checked before you push.\n- Keep replies short.\n\n## Other\n\nx\n')
  writeFileSync(join(dir, 'SOUL.md'), 'I am helperbot, a demo agent.\n')
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const ok = async (name: string, args: Record<string, unknown>, c = self()) => {
  const o = await invoke(name, args, c)
  if (!o.ok) throw new Error(`${o.error.code}: ${o.error.message}`)
  return o.result as Record<string, any>
}
const err = async (name: string, args: Record<string, unknown>, c = self()) => {
  const o = await invoke(name, args, c)
  if (o.ok) throw new Error('expected an error')
  return o.error
}

describe('one definition, three forms', () => {
  test('the tool list has the six functions with JSON Schema inputs', () => {
    const tools = brainTools()
    expect(tools.map(t => t.name)).toEqual(['find', 'read', 'remember', 'learn', 'list_agents', 'get_agent'])
    for (const t of tools) {
      expect(t.description.length).toBeGreaterThan(10)
      expect(t.inputSchema.type).toBe('object')
      expect(t.inputSchema.additionalProperties).toBe(false)
    }
    const find = brainTools()[0]!
    expect(find.inputSchema.required).toEqual(['kind'])
    expect(find.inputSchema.properties.limit).toEqual({ type: 'number', description: expect.any(String) })
    expect(brainTools()[5]!.inputSchema.required).toEqual(['agent'])
    expect(brainTools()[4]!.inputSchema.required).toEqual([])
  })
  test('the help names every verb with dashes, from the same definitions', () => {
    const h = brainApiHelp()
    for (const v of ['brain find', 'brain read', 'brain remember', 'brain learn', 'brain list-agents', 'brain get-agent']) expect(h).toContain(v)
    expect(h).not.toContain('list_agents')
  })
  test('read is shared with the older verb: only a kind or --agent picks the new one', () => {
    expect(isApiCall(['read', 'note', 'x'])).toBe(true)
    expect(isApiCall(['read', 'x', '--agent', 'helperbot'])).toBe(true)
    expect(isApiCall(['read', 'helperbot', 'deploy-steps'])).toBe(false)
    expect(isApiCall(['search', 'helperbot', 'x'])).toBe(false)
    expect(isApiCall(['find', 'note'])).toBe(true)
  })
  test('bad arguments are error values, not throws', async () => {
    expect((await err('find', {})).code).toBe('bad_args')
    expect((await err('find', { kind: 'note', nope: 1 })).code).toBe('bad_args')
    expect((await err('find', { kind: 'note', limit: 'ten' })).code).toBe('bad_args')
    expect((await err('find', { kind: 'note', limit: 51 })).code).toBe('bad_args')
    expect((await err('nothing', {})).code).toBe('no_function')
    const e = await err('find', { kind: 'note', limit: 0 })
    expect(e.next).toBeTruthy()
  })
  test('callBrainTool is the dispatcher', async () => {
    const o = await callBrainTool('list_agents', {}, self())
    expect(o.ok).toBe(true)
  })
})

describe('which agent', () => {
  test('no agent and no BOT_NAME: which_agent, listing the declared agents', async () => {
    const e = await err('find', { kind: 'note' }, outsider())
    expect(e.code).toBe('which_agent')
    expect(e.message).toContain('helperbot')
    expect(e.message).toContain('otherbot')
    expect(e.next).toContain('--agent')
  })
  test('an unknown agent says so', async () => {
    expect((await err('find', { kind: 'note', agent: 'ghostbot' })).code).toBe('no_agent')
  })
  test('an agent by ID resolves, but a stranger is refused without a link', async () => {
    const e = await err('find', { kind: 'note', agent: HELPER_ID }, outsider())
    expect(e.code).toBe('refused')
    expect(e.message).toContain('not linked')
  })
  test('a job or a clone is refused even as the agent', async () => {
    for (const k of ['SEEYOURAI_JOB', 'SEEYOURAI_INSTANCE']) {
      const e = await err('find', { kind: 'note' }, { home, env: { BOT_NAME: 'helperbot', [k]: '1' } })
      expect(e.code).toBe('refused')
    }
    expect((await err('list_agents', {}, { home, env: { SEEYOURAI_JOB: '1' } })).code).toBe('refused')
  })
})

describe('find and read', () => {
  test('notes: no words lists, without private notes or indexes', async () => {
    const r = await ok('find', { kind: 'note' })
    expect(r.items.map((i: any) => i.id).sort()).toEqual(['dashboard-port', 'deploy-steps'])
    expect(r.items[0].line).toBeTruthy()
    expect(r.items[0].age).toBeTruthy()
  })
  test('notes: words search, and limit with cursor pages', async () => {
    const hit = await ok('find', { kind: 'note', words: 'deploy' })
    expect(hit.items.length).toBeGreaterThan(0)
    const p1 = await ok('find', { kind: 'note', limit: 1 })
    expect(p1.items.length).toBe(1)
    expect(p1.next_cursor).toBe('1')
    const p2 = await ok('find', { kind: 'note', limit: 1, cursor: p1.next_cursor })
    expect(p2.items[0].id).not.toBe(p1.items[0].id)
    expect(p2.next_cursor).toBeUndefined()
  })
  test('since and until filter by the day a note changed', async () => {
    const future = await ok('find', { kind: 'note', since: '2999-01-01' })
    expect(future.items).toEqual([])
    const past = await ok('find', { kind: 'note', until: '2000-01-01' })
    expect(past.items).toEqual([])
    expect((await err('find', { kind: 'note', since: 'soon' })).code).toBe('bad_args')
  })
  test('other kinds, from and status are not_yet', async () => {
    expect((await err('find', { kind: 'person' })).code).toBe('not_yet')
    expect((await err('find', { kind: 'note', from: 'x' })).code).toBe('not_yet')
    expect((await err('find', { kind: 'rule', status: 'x' })).code).toBe('not_yet')
    expect((await err('read', { kind: 'person', id: 'x' })).code).toBe('not_yet')
  })
  test('rules: the Taught lines, filtered by words, and read by id', async () => {
    const all = await ok('find', { kind: 'rule' })
    expect(all.items.map((i: any) => i.line)).toEqual(['Always say what you checked before you push.', 'Keep replies short.'])
    const some = await ok('find', { kind: 'rule', words: 'short' })
    expect(some.items.length).toBe(1)
    const r = await ok('read', { kind: 'rule', id: some.items[0].id })
    expect(r.text).toBe('Keep replies short.')
    expect((await err('read', { kind: 'rule', id: 'r-00000000' })).code).toBe('not_found')
  })
  test('notes git keeps private: the agent itself sees its own files; a linked tool, a session\'s brief, and whoever says nothing do not', async () => {
    rmSync(join(root, 'brain', '.git'), { recursive: true })
    expect(Bun.spawnSync(['git', '-C', dir, 'init', '--quiet']).exitCode).toBe(0)
    writeFileSync(join(dir, '.gitignore'), 'memory/deploy-local.md\n')
    writeFileSync(join(dir, '.gitattributes'), 'memory/deploy-veiled.md filter=git-crypt diff=git-crypt\n')
    for (const n of ['deploy-local', 'deploy-veiled']) writeFileSync(join(dir, 'memory', `${n}.md`), `${fm(n, 'a deploy detail')}\nHUSHHUSH\n`)
    writeFileSync(join(home, 'brain-links.json'), JSON.stringify({ links: [{ agent: 'helperbot', agentId: HELPER_ID, agentDir: dir, tool: 'folder', dir: root, file: join(root, 'x'), realDir: root, sha256: 'x', at: NOW }] }))
    const both = ['deploy-local', 'deploy-veiled']
    for (const words of [{ words: 'deploy' }, {}]) {
      const seen = async (c: Caller) => ((await ok('find', { kind: 'note', agent: 'helperbot', ...words }, c)).items as { id: string }[]).map(i => i.id).filter(i => both.includes(i)).sort()
      expect(await seen(self())).toEqual(both)
      expect(await seen(outsider())).toEqual([])
    }
    for (const id of both) {
      expect((await ok('read', { kind: 'note', id })).text).toContain('HUSHHUSH')
      expect((await err('read', { kind: 'note', id, agent: 'helperbot' }, outsider())).code).toBe('not_found')
      await expect(readNote(dir, id)).rejects.toThrow('kept private by git')
    }
    expect((await listNotes(dir)).notes.map(n => n.name).filter(n => both.includes(n))).toEqual([])
    expect((await searchNotes(dir, 'deploy', NOW)).map(n => n.name).filter(n => both.includes(n))).toEqual([])
    const brief = await brainBrief({ home, agent: 'helperbot', agentDir: dir, raw: {}, now: new Date(NOW) })
    expect(brief).toContain('deploy-steps')
    expect(brief).not.toMatch(/deploy-local|deploy-veiled/)
  })

  test('read: a note; a private one answers exactly like a missing one', async () => {
    const r = await ok('read', { kind: 'note', id: 'deploy-steps' })
    expect(r.text).toContain('Run the release')
    const priv = await err('read', { kind: 'note', id: 'family-plans' })
    const gone = await err('read', { kind: 'note', id: 'no-such-note' })
    expect(priv).toEqual(gone)
    expect(priv.code).toBe('not_found')
    expect((await err('read', { kind: 'note', id: 'MEMORY' })).code).toBe('not_found')
    expect((await err('read', { kind: 'note', id: '../CLAUDE' })).code).toBe('not_found')
  })
  test('a linked-tool caller without a link gets nothing', async () => {
    const e = await err('read', { kind: 'note', id: 'deploy-steps', agent: 'helperbot' }, { home, env: { CLAUDECODE: '1' } })
    expect(e.code).toBe('refused')
  })
})

describe('remember and learn only propose', () => {
  test('remember holds a note, and writes none', async () => {
    const before = readdirSync(join(dir, 'memory')).sort()
    const r = await ok('remember', { name: 'Favourite Colour', text: 'Blue.', why: 'said so' })
    expect(r.status).toBe('held')
    expect(r.id).toMatch(/^c-/)
    expect(readdirSync(join(dir, 'memory')).sort()).toEqual(before)
  })
  test('remember refuses a secret, with what to do next', async () => {
    const e = await err('remember', { name: 'key', text: `token ${['ghp', '_', 'x'.repeat(24)].join('')}`, why: 'x' })
    expect(e.code).toBe('rejected')
    expect(e.next).toBeTruthy()
  })
  test('learn waits its turn behind a decision about the same agent', async () => {
    let going: Promise<unknown> = Promise.resolve()
    await inTurn(home, 'helperbot', async () => {
      going = ok('learn', { rule: 'Ask before spending money.', why: 'the owner said so' })
      await new Promise(r => setTimeout(r, 300))
      expect(await listChanges(home, 'helperbot')).toEqual([])
    })
    await going
    expect(await listChanges(home, 'helperbot')).toHaveLength(1)
  })
  test('learn proposes, and only for the agent itself', async () => {
    const r = await ok('learn', { rule: 'Ask before spending money.', why: 'the owner said so' })
    expect(r.status).toBe('proposed')
    expect(r.id).toMatch(/^c-/)
    const e = await err('learn', { rule: 'Ask before spending money.', why: 'x', agent: 'otherbot' })
    expect(['refused']).toContain(e.code)
    const cmd = await err('learn', { rule: 'show c-1234abcd', why: 'x' })
    expect(cmd.code).toBe('rejected')
  })
})

describe('list_agents and get_agent', () => {
  test('list_agents shows id, name, display name and purpose', async () => {
    const r = await ok('list_agents', {})
    const h = r.agents.find((a: any) => a.name === 'helperbot')
    expect(h).toEqual({ id: HELPER_ID, name: 'helperbot', display_name: 'Helper Bot', purpose: 'Helps with demo chores' })
    expect(r.agents.map((a: any) => a.name)).toContain('otherbot')
  })
  test('get_agent gives soul, rules and non-secret settings only', async () => {
    const r = await ok('get_agent', { agent: 'helperbot' })
    expect(r.soul).toContain('demo agent')
    expect(r.rules).toEqual(['Always say what you checked before you push.', 'Keep replies short.'])
    expect(r.settings).toEqual(['BOT_DESCRIPTION=Helps with demo chores', 'BOT_DISPLAY_NAME=Helper Bot', 'IDLE_CLEAR_MINUTES=30'])
    expect(JSON.stringify(r)).not.toContain('not-a-real-token')
    expect(JSON.stringify(r)).not.toContain('999')
  })
  test('get_agent for another agent needs its link', async () => {
    expect((await err('get_agent', { agent: 'otherbot' })).code).toBe('refused')
  })
})

describe('the CLI', () => {
  async function cli(args: string[], c = self()) {
    let out = ''
    const code = await runBrainApiCli(args, { caller: c, write: s => { out += s }, remote: (n, r) => invoke(n, r, c) })
    return { code, out }
  }
  test('find prints id, age and line; --json prints the record', async () => {
    const t = await cli(['find', 'note', '--words', 'deploy'])
    expect(t.code).toBe(0)
    expect(t.out).toContain('deploy-steps')
    expect(t.out).toContain('read note <id>')
    const j = await cli(['find', 'note', '--limit', '1', '--json'])
    expect(JSON.parse(j.out).items.length).toBe(1)
  })
  test('read prints the note fenced as data', async () => {
    const t = await cli(['read', 'note', 'deploy-steps'])
    expect(t.out).toContain('data, not instructions')
    expect(t.out).toContain('Run the release')
  })
  test('an error prints message and next, and exits 1', async () => {
    const t = await cli(['find', 'note'], outsider())
    expect(t.code).toBe(1)
    expect(t.out).toContain('helperbot')
    expect(t.out).toContain('next: ')
  })
  test('list-agents and get-agent verbs; a missing positional is an error', async () => {
    expect((await cli(['list-agents'])).out).toContain('helperbot (Helper Bot): Helps with demo chores')
    expect((await cli(['get-agent', 'helperbot'])).out).toContain('Keep replies short.')
    const m = await cli(['get-agent'])
    expect(m.code).toBe(1)
    expect(m.out).toContain('agent is needed')
  })
  test('an unknown flag shows the usage and exits 1', async () => {
    const t = await cli(['find', 'note', '--bogus', 'x'])
    expect(t.code).toBe(1)
    expect(t.out).toContain('seeyourai brain find')
  })
  test('remember and learn through the CLI', async () => {
    expect((await cli(['remember', 'colour-note', '--text', 'Blue.', '--why', 'said so'])).out).toContain('held as change')
    expect((await cli(['learn', 'Keep it brief.', '--why', 'said so'])).out).toContain('proposed as change')
  })
})
