// `seeyourai setup`: its steps, with a fake Ollama and nobody's claude; the real CLI
// where nobody is at the terminal.

import { expect } from 'bun:test'
import { needs as needsCapability } from './helpers/capabilities.ts'
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { MachineCheck } from '../src/commands/machine-check.ts'
import { OllamaPull } from '../src/commands/ollama-setup.ts'
import { isSmall, missing, setupSteps, throughSsh, type SetupCliDeps } from '../src/cli/setup-cli.ts'
import type { DeclaredBrief } from '../src/lib/bot/bot-roster.ts'
import { execCapture } from '../src/lib/system/proc.ts'
import { FakeOllama } from './fixtures/fake-ollama.ts'
import { mkdtempSync } from './tmp'
// Skipped, with the reason, where this computer cannot do it (a job's sandbox): tests/helpers/capabilities.ts.
const { test, describe, afterEach, beforeEach } = needsCapability('listen')

let o: FakeOllama
let said: string[]
let shown: string[]
let asked: string[]
let signed: boolean | null
let signIns: number
let bots: DeclaredBrief[]
let needs: MachineCheck[]
beforeEach(() => {
  o = new FakeOllama()
  said = []; shown = []; asked = []; signed = false; signIns = 0; bots = []; needs = []
})
afterEach(() => o.stop())

const deps = (over: Partial<SetupCliDeps> = {}): SetupCliDeps => ({
  needs: async () => needs, bots: async () => bots, signIn: async () => { signIns++; signed = true },
  login: { status: async () => ({ installed: true, loggedIn: signed }), keychainNote: () => null },
  ollama: { url: o.url, freeDisk: async () => 100e9, freeMemory: async () => 80 }, sleep: async () => { await Bun.sleep(2) }, ...over,
})
const run = (answers: string[], over: Partial<SetupCliDeps> = {}) => setupSteps(deps(over), {
  ask: async q => { asked.push(q); if (!answers.length) throw new Error('stopped'); return answers.shift()! }, say: l => { said.push(l) }, progress: l => { shown.push(l) },
})
const text = () => said.join('\n')

describe('with Claude', () => {
  test('signs in, in their terminal, then a bot on Claude', async () => {
    expect(await run([''])).toEqual(['--provider', 'claude'])
    expect(signIns).toBe(1)
    expect(text()).toContain('Signed in.')
  })
  test('already signed in: no second time', async () => {
    signed = true
    expect(await run(['1'])).toEqual(['--provider', 'claude'])
    expect(signIns).toBe(0)
  })
  test('not signed in afterwards: says so, makes nothing', async () => {
    for (const after of [false, null]) {
      signed = false
      await expect(run([''], { signIn: async () => { signed = after } })).rejects.toThrow(after === false ? 'not logged in' : 'does not say')
    }
  })
  test('a keychain that may refuse is said before', async () => {
    await run([''], { login: { status: async () => ({ installed: true, loggedIn: signed }), keychainNote: () => 'This dashboard was started over SSH' } })
    expect(text()).toContain('warning: This terminal was started over SSH')
  })
})

describe('with Ollama', () => {
  test('Enter: the 2B, downloaded, a copy with room, text replies, thinking off, no Remote Control', async () => {
    o.pull = { lines: FakeOllama.good(), pauseMs: 5 }
    expect(await run(['2', ''])).toEqual(['--provider', 'ollama', '--model', 'qwen3.5-2b-32k', '--context', '32768', '--replies', 'text', '--no-thinking', '--no-remote-control'])
    expect(text()).toContain('qwen3.5:2b (2.7 GB download)  (Enter)')
    expect(text()).toContain('Experimental')
    expect(shown.join()).toMatch(/Downloading \d+% of 2\.7 GB/)
  })
  test('one that is there, by number; a larger one may think', async () => {
    o.models = [{ name: 'big:latest', size: 20e9, numCtx: 65536 }]
    expect(await run(['2', '2'])).toEqual(['--provider', 'ollama', '--model', 'big:latest', '--context', '65536', '--replies', 'fallback', '--no-remote-control'])
    expect(o.calls.some(c => c.startsWith('pull') || c.startsWith('create'))).toBe(false)
  })
  test('asked again after a bad name, a number that is none, and a download that failed', async () => {
    o.pull = { lines: [{ error: 'pull model manifest: file does not exist' }] }
    await expect(run(['2', 'a b', '9', 'nope'])).rejects.toThrow('stopped')
    expect(asked.length).toBe(5)
    expect(o.calls.filter(c => c.startsWith('pull'))).toEqual(['pull nope'])
    expect(text()).toContain('nope: ')
  })
  test('cloud models and those without tools are not offered', async () => {
    o.models = [{ name: 'x:cloud', cloud: true }, { name: 'plain:1b', tools: false }, { name: 'ok:4b' }]
    await expect(run(['2'])).rejects.toThrow('stopped')
    expect(said.slice(said.findIndex(l => l.startsWith('Experimental')) + 1)).toEqual(['  1) qwen3.5:2b (2.7 GB download)  (Enter)', '  2) ok:4b'])
  })
  test('a typed one that cannot be a bot, and another download in the way: asked again', async () => {
    o.models = [{ name: 'plain:1b', tools: false }]
    await expect(run(['2', 'plain:1b'])).rejects.toThrow('stopped')
    expect(text()).toContain('cannot use tools')
    o.models = [{ name: 'far:8b', cloud: true }]
    said = []
    await expect(run(['2', 'far:8b', 'near:cloud'])).rejects.toThrow('stopped')
    expect(said.filter(l => l.includes('servers')).map(l => l.split(' runs')[0])).toEqual(['far:8b: It', 'near:cloud'])
    o.models = [{ name: 'plain:1b', tools: false }]
    const pull = new OllamaPull({ url: o.url, freeDisk: async () => 100e9 })
    o.pull = { hold: true, lines: [] }
    await pull.start('other:1b')
    const real = pull.state.bind(pull)
    pull.state = () => { const v = real(); return v.state === 'running' ? { ...v, state: 'failed' as const } : v }
    said = []
    await expect(run(['2', 'ok:4b'], { pull })).rejects.toThrow('stopped')
    expect(said.filter(l => l.includes('other:1b'))).toEqual(['other:1b is being downloaded right now.'])
    expect(text()).not.toContain('ok:4b:')
    pull.cancel()
  })
  test('not running: how to get and start it', async () => {
    o.stop()
    await expect(run(['2'])).rejects.toThrow(/ollama\.com\/download[\s\S]*ollama serve/)
  })
  test('little memory and running bots are said', async () => {
    bots = [{ name: 'a', provider: 'claude', running: true }]
    await expect(run(['y', '2'], { ollama: { url: o.url, freeMemory: async () => 12 } })).rejects.toThrow('stopped')
    expect(text()).toContain('Only 12%')
    expect(text()).toContain('1 other agent runs')
  })
})

test('what is missing comes first; an agent that is there needs no second', async () => {
  needs = [{ id: 'tmux', label: 'tmux', required: true, state: 'fail', detail: 'Not installed.', fix: { text: 'Install it.', command: 'brew install tmux' } }]
  await expect(run([''])).rejects.toThrow('brew install tmux')
  expect(asked).toEqual([])
  needs = []
  bots = [{ name: 'a', provider: 'ollama', running: false }]
  expect(await run([''])).toBeNull()
  expect(text()).toContain('a (Ollama, stopped)')
})

test('nobody there: what is missing', async () => {
  expect(await missing(deps())).toEqual([expect.stringContaining('not signed in'), 'Agents: none yet.'])
  expect((await missing(deps()))[0]).toBe("Claude: not signed in. To sign in, run claude auth login in a terminal on this machine, or use Log in with Claude on the dashboard's setup page. Or run agents on Ollama.")
  bots = [{ name: 'a', provider: 'ollama', running: true }]
  expect(await missing(deps())).toEqual([])
  bots = [{ name: 'a', provider: 'claude', running: true }]
  expect(await missing(deps())).toEqual([expect.stringContaining('not signed in')])
  bots = [{ name: 'b', provider: 'ollama', running: true }, { name: 'a', provider: 'claude', running: false }]
  expect(await missing(deps())).toEqual([expect.stringContaining('not signed in')])
  signed = true
  expect(await missing(deps())).toEqual([])
})

test('small is what OLLAMA.md calls small', () => {
  expect([isSmall({ size: 2.7e9 }), isSmall({ size: 20e9 }), isSmall(undefined)]).toEqual([true, false, true])
})

test('the CLI, without a terminal: exit 1, nothing made', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'syai-setupcli-')))
  try {
    mkdirSync(join(root, 'bin'))
    writeFileSync(join(root, 'bin', 'claude'), '#!/bin/sh\nexit 1\n', { mode: 0o755 })
    const env = { PATH: `${join(root, 'bin')}:/usr/bin:/bin`, HOME: root, SEEYOURAI_HOME: join(root, 'bh'), SEEYOURAI_TEST_SANDBOX: '1', TMUX_TMPDIR: root }
    const r = await execCapture([process.execPath, join(import.meta.dir, '..', 'src', 'cli.ts'), 'setup'], { env })
    expect([r.code, r.stdout]).toEqual([1, expect.stringContaining('not set up yet:')])
    expect(r.stdout).toContain('Agents: none yet.')
    expect(existsSync(join(root, 'bh', 'bots'))).toBe(false)
    expect((await execCapture([process.execPath, join(import.meta.dir, '..', 'src', 'cli.ts'), 'setup', 'x'], { env })).code).toBe(1)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}, 30_000)

test('over SSH the dashboard says whether Claude is signed in; its no, or no dashboard, changes nothing', async () => {
  const login = (loggedIn: boolean | null, note: string | null = 'x') => ({ status: async () => ({ installed: true, loggedIn }), keychainNote: () => note })
  const check = (state: MachineCheck['state']) => async () => [{ id: 'login', label: 'Logged in', state, detail: '' } as MachineCheck]
  const is = async (l: ReturnType<typeof login>, d: () => Promise<MachineCheck[] | null>) => (await throughSsh(l, d)).loggedIn
  expect(await is(login(false), check('ok'))).toBe(true)
  expect(await is(login(null), check('ok'))).toBe(true)
  for (const s of ['fail', 'warn', 'unknown'] as const) expect(await is(login(false), check(s))).toBe(false)
  expect(await is(login(false), async () => null)).toBe(false)
  expect(await is(login(false), async () => { throw new Error('down') })).toBe(false)
  // At the machine it can see for itself, and nobody else is asked.
  expect(await is(login(false, null), () => { throw new Error('asked') })).toBe(false)
  expect(await is(login(true), () => { throw new Error('asked') })).toBe(true)
})

test('every link to Talk is one the app knows', async () => {
  const root = join(import.meta.dir, '..', 'src')
  const bad: string[] = []
  for await (const f of new Bun.Glob('**/*.{ts,tsx}').scan(root)) if (/[`'"}]\/talk\/\$\{/.test(await Bun.file(join(root, f)).text())) bad.push(f)
  expect(bad).toEqual([])
})

describe('brain folder', () => {
  let home: string
  let user: string
  beforeEach(() => {
    home = realpathSync(mkdtempSync(join(tmpdir(), 'syai-setup-brain-')))
    user = join(home, 'user')
    mkdirSync(user, { recursive: true })
    signed = true
  })
  afterEach(() => rmSync(home, { recursive: true, force: true }))

  test('Enter accepts the default folder, creates it, and saves BRAIN_ROOT', async () => {
    expect(await run(['', ''], { brain: { home, env: {}, userHome: user } })).toEqual(['--provider', 'claude'])
    expect(existsSync(join(home, 'brain'))).toBe(true)
    expect(readFileSync(join(home, 'config'), 'utf8')).toContain(`BRAIN_ROOT=${join(home, 'brain')}`)
    expect(text()).toContain('Where should your brain live?')
  })

  test('choice 2 sets a custom folder', async () => {
    expect(await run(['2', '~/my-brain', ''], { brain: { home, env: {}, userHome: user } })).toEqual(['--provider', 'claude'])
    expect(existsSync(join(user, 'my-brain'))).toBe(true)
    expect(readFileSync(join(home, 'config'), 'utf8')).toContain(`BRAIN_ROOT=${join(user, 'my-brain')}`)
  })

  test('choice 3 clones an existing brain git repo into a folder', async () => {
    const cloned: { repo: string; dir: string }[] = []
    expect(await run(['3', 'https://github.com/example/brain.git', '~/cloned-brain', ''], {
      brain: { home, env: {}, userHome: user, clone: async (repo, dir) => { cloned.push({ repo, dir }); mkdirSync(dir, { recursive: true }); return true } },
    })).toEqual(['--provider', 'claude'])
    expect(cloned).toEqual([{ repo: 'https://github.com/example/brain.git', dir: join(user, 'cloned-brain') }])
    expect(readFileSync(join(home, 'config'), 'utf8')).toContain(`BRAIN_ROOT=${join(user, 'cloned-brain')}`)
  })

  test('already configured: does not ask again', async () => {
    writeFileSync(join(home, 'config'), `BRAIN_ROOT=${join(user, 'existing')}\n`)
    expect(await run([''], { brain: { home, env: {}, userHome: user } })).toEqual(['--provider', 'claude'])
    expect(text()).not.toContain('Where should your brain live?')
  })
})
