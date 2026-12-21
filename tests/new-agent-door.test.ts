// The front doors of src/new-agent (index.ts, view.ts, app.ts), making agents in a temp folder.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createBot, nameError, NewBotError, planBot, type NewBotDeps, type NewBotRequest } from '../src/new-agent/index.ts'
import { findTemplate, FIRST_AGENT_NAME, templateList } from '../src/new-agent/view.ts'
import { provisionList, type ProvisionDeps } from '../src/new-agent/app.ts'
import { notedShortcut } from '../src/agents/index.ts'
import { parseEnvFile } from '../src/lib/core/env-file.ts'
import { mkdtempSync } from './tmp.ts'

let root: string, home: string, bh: string, harness: string, bin: string

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'new-agent-door-')))
  home = join(root, 'home')
  bh = join(home, '.seeyourai')
  harness = join(root, 'harness')
  bin = join(root, 'bin')
  for (const d of [join(bh, 'bots'), bin, join(harness, 'src', 'commands'), join(harness, 'channels', 'web'), join(harness, 'channels', 'mail')]) mkdirSync(d, { recursive: true })
  writeFileSync(join(harness, 'src', 'commands', 'inject.ts'), '')
  for (const c of ['web', 'mail']) writeFileSync(join(harness, 'channels', c, 'server.ts'), '')
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const deps = (): NewBotDeps => ({
  seeyouraiHome: bh,
  harnessDir: harness,
  home,
  shortcut: { bindir: bin, runner: ['/opt/seeyourai'] },
  hasSession: async () => false,
  which: () => null,
  clone: async () => { throw new Error('no cloning here') },
  ready: { which: () => '/usr/bin/claude', path: async () => null },
})
const ID = `agent_${'ab12'.repeat(8)}`
const req = (over: Partial<NewBotRequest> = {}): NewBotRequest => ({ id: ID, name: 'scout', purpose: 'Keeps the notes tidy.', where: 'new', consent: true, ...over })

describe('index.ts', () => {
  test('a plan says what would be made and writes nothing; a bad name is a field error', async () => {
    const plan = await planBot(req(), deps())
    expect(plan).toMatchObject({ name: 'scout', id: ID, errors: {} })
    expect(plan.will.length).toBeGreaterThan(0)
    expect(existsSync(join(bh, 'bots', 'scout.env'))).toBe(false)
    expect((await planBot(req({ name: '../x' }), deps())).errors.name).toBeString()
    expect([nameError('scout'), typeof nameError('a b')]).toEqual([null, 'string'])
  })

  test('made: its declaration, its AGENTS.md, and a shortcut noted down for removing later; a second one with that name is refused', async () => {
    const r = await createBot(req(), deps())
    expect(r).toMatchObject({ name: 'scout', envPath: join(bh, 'bots', 'scout.env'), shortcut: { link: join(bin, 'scout') } })
    const env = parseEnvFile(readFileSync(r.envPath, 'utf8'))
    expect(env.BOT_DIR).toBe(r.dir)
    expect(env.BOT_ID).toBe(ID)
    expect(readFileSync(join(r.dir, 'AGENTS.md'), 'utf8')).toContain('Keeps the notes tidy.')
    expect(await notedShortcut(bh, 'scout')).toBe(join(bin, 'scout'))
    await expect(createBot(req({ id: `agent_${'cd34'.repeat(8)}` }), deps())).rejects.toBeInstanceOf(NewBotError)
  })

  test('not without consent: nothing is written', async () => {
    await expect(createBot(req({ consent: false }), deps())).rejects.toBeInstanceOf(NewBotError)
    expect(existsSync(join(bh, 'bots', 'scout.env'))).toBe(false)
  })
})

describe('view.ts', () => {
  test('the templates: listed, found by name, and an unknown one says which there are', () => {
    expect(templateList().join('\n')).toContain('assistant')
    expect(typeof findTemplate('assistant')).toBe('object')
    expect(findTemplate('nope')).toContain("There is no template called 'nope'")
    expect(FIRST_AGENT_NAME).toBeString()
  })
})

describe('app.ts', () => {
  test('provision list: only the agents an app made', async () => {
    writeFileSync(join(bh, 'bots', 'scout.env'), 'BOT_CMD=claude\n')
    writeFileSync(join(bh, 'bots', 'app-0f8fad5b.env'), 'PROVISIONED=1\nPROVISIONED_APP=demo\nPROVISIONED_EXTERNAL_ID=0f8fad5b-d9cb-469f-a165-70867728950e\n')
    const d = { seeyouraiHome: bh, botsDir: join(bh, 'bots'), harnessDir: harness, home, hasSession: async () => false } as unknown as ProvisionDeps
    expect((await provisionList(d)).map(e => [e.bot, e.app])).toEqual([['app-0f8fad5b', 'demo']])
    expect(await provisionList(d, { app: 'other' })).toEqual([])
  })
})
