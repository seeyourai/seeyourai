import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authKind, authTitle, authWords } from '../src/lib/claude/auth-kind.ts'
import { readAuth } from '../src/lib/claude/auth-read.ts'
import { gatherFleet } from '../src/commands/fleet.ts'
import { mkdtemp } from './tmp'

const KEY = 'sk-ant-test-xxxx'

describe('authKind', () => {
  test('a key in the declaration, the launch command or a settings file = API key', () => {
    expect(authKind({ env: { ANTHROPIC_API_KEY: KEY } })).toEqual({ kind: 'api-key' })
    expect(authKind({ botCmd: `ANTHROPIC_API_KEY=${KEY} claude --model opus` })).toEqual({ kind: 'api-key' })
    expect(authKind({ botCmd: `env ANTHROPIC_AUTH_TOKEN=${KEY} claude` })).toEqual({ kind: 'api-key' })
    expect(authKind({ settingsTexts: [JSON.stringify({ env: { ANTHROPIC_API_KEY: KEY } })] })).toEqual({ kind: 'api-key' })
  })
  test('an apiKeyHelper in any settings file = API key', () => {
    expect(authKind({ settingsTexts: [null, JSON.stringify({ apiKeyHelper: '/bin/get-key' })] })).toEqual({ kind: 'api-key' })
  })
  test('a key beats the sign-in', () => {
    expect(authKind({ env: { ANTHROPIC_API_KEY: KEY }, signedInPlan: 'Max' })).toEqual({ kind: 'api-key' })
  })
  test('an empty key is no key', () => {
    expect(authKind({ env: { ANTHROPIC_API_KEY: '  ' }, botCmd: 'ANTHROPIC_API_KEY= claude', signedInPlan: 'Max' })).toEqual({ kind: 'plan', plan: 'Max' })
    expect(authKind({ settingsTexts: ['not json', JSON.stringify({ apiKeyHelper: '' })] })).toBeNull()
  })
  test('a signed-in subscription or an oauth token = Plan', () => {
    expect(authKind({ signedInPlan: 'Ultra' })).toEqual({ kind: 'plan', plan: 'Ultra' })
    expect(authKind({ env: { CLAUDE_CODE_OAUTH_TOKEN: 'tok-test' } })).toEqual({ kind: 'plan' })
  })
  test('nothing known, or a cloud provider = nothing', () => {
    expect(authKind({})).toBeNull()
    expect(authKind({ env: { CLAUDE_CODE_USE_BEDROCK: '1' }, signedInPlan: 'Max' })).toBeNull()
    expect(authKind({ settingsTexts: [JSON.stringify({ env: { CLAUDE_CODE_USE_VERTEX: 'true', ANTHROPIC_API_KEY: KEY } })] })).toBeNull()
  })
  test('the words', () => {
    expect(authWords({ kind: 'api-key' })).toBe('API key')
    expect(authWords({ kind: 'plan' })).toBe('Plan')
    expect(authWords({ kind: 'plan', plan: 'Ultra' })).toBe('Ultra plan')
    expect(authWords({ kind: 'plan', plan: 'a<b>' })).toBe('Plan')
    expect(authWords(null)).toBeNull()
    expect(authTitle({ kind: 'api-key' })).toContain('API key')
  })
})

describe('readAuth and the fleet', () => {
  let home: string
  const saved = process.env.CLAUDE_CONFIG_DIR
  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'syai-auth-'))
    await mkdir(join(home, 'claude'), { recursive: true })
    process.env.CLAUDE_CONFIG_DIR = join(home, 'claude')
  })
  afterEach(async () => {
    if (saved === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = saved
    await rm(home, { recursive: true, force: true })
  })

  test('reads the --settings file, the agent folder and the user settings', async () => {
    const dir = join(home, 'brain')
    await mkdir(join(dir, '.claude'), { recursive: true })
    expect(await readAuth({ botDir: dir, botCmd: 'claude', home })).toBeNull()
    await writeFile(join(home, 'claude', 'settings.json'), JSON.stringify({ apiKeyHelper: '/bin/key' }))
    expect(await readAuth({ botDir: dir, botCmd: 'claude', home })).toEqual({ kind: 'api-key' })
    await rm(join(home, 'claude', 'settings.json'))
    await writeFile(join(home, 'extra.json'), JSON.stringify({ env: { ANTHROPIC_API_KEY: KEY } }))
    expect(await readAuth({ botDir: dir, botCmd: `claude --settings ${join(home, 'extra.json')}`, home })).toEqual({ kind: 'api-key' })
    expect(await readAuth({ botDir: dir, botCmd: `claude --settings '{"apiKeyHelper":"/x"}'`, home })).toEqual({ kind: 'api-key' })
    await mkdir(join(home, 'cache'), { recursive: true })
    await writeFile(join(home, 'cache', 'plan-limits.json'), JSON.stringify({ fetchedAt: new Date().toISOString(), plan: 'Ultra' }))
    expect(await readAuth({ botDir: dir, botCmd: 'claude', home })).toEqual({ kind: 'plan', plan: 'Ultra' })
  })

  test('the fleet carries the label only: no key, helper path or account field', async () => {
    await mkdir(join(home, 'bots'), { recursive: true })
    const make = async (name: string, lines: string[]) => {
      const dir = join(home, 'brains', name)
      await mkdir(dir, { recursive: true })
      await writeFile(join(dir, 'CLAUDE.md'), `# ${name}\n`)
      await writeFile(join(home, 'bots', `${name}.env`), [`BOT_DIR=${dir}`, ...lines].join('\n') + '\n')
    }
    await make('keyed', ["BOT_CMD='claude'", `ANTHROPIC_API_KEY=${KEY}`])
    await make('helper', [`BOT_CMD='claude --settings {"apiKeyHelper":"/opt/secret-helper"}'`])
    await make('signedin', ["BOT_CMD='claude'"])
    await make('local', ["BOT_CMD='claude'", 'BOT_PROVIDER=ollama', 'BOT_PROVIDER_MODEL=tiny', `ANTHROPIC_API_KEY=${KEY}`])
    await mkdir(join(home, 'cache'), { recursive: true })
    await writeFile(join(home, 'cache', 'plan-limits.json'), JSON.stringify({ fetchedAt: new Date().toISOString(), plan: 'Ultra', email: 'owner@example.com' }))
    const fleet = await gatherFleet({ claudeProjectsDir: join(home, 'projects'), seeyouraiHome: home, hasSession: async () => false })
    const auth = (n: string) => fleet.bots.find(b => b.bot === n)!.auth
    expect(auth('keyed')).toEqual({ kind: 'api-key' })
    expect(auth('helper')).toEqual({ kind: 'api-key' })
    expect(auth('signedin')).toEqual({ kind: 'plan', plan: 'Ultra' })
    expect(auth('local')).toBeUndefined()
    const body = JSON.stringify(fleet)
    for (const secret of [KEY, 'secret-helper', 'owner@example.com']) expect(body).not.toContain(secret)
  })
})
