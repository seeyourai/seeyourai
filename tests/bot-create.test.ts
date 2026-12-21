// `add --provider ollama`: what it makes, what it refuses, and that a refusal
// leaves nothing behind. A fake Ollama; the real CLI where it matters.
import { expect } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { addOllamaBot, type AddOllamaDeps, type AddOllamaOpts } from '../src/new-agent/ollama.ts'
import { THINKING_OFF } from '../src/agent-settings/provider.ts'
import { readProviderState } from '../src/agent-settings/provider.ts'
import { renderBotEnvScaffold } from '../src/agents/declaration.ts'
import { parseEnvFile } from '../src/lib/core/env-file.ts'
import { execCapture } from '../src/lib/core/proc.ts'
import { mkdtempSync } from './tmp'
// Skipped, with the reason, where this computer cannot do it (a job's sandbox): tests/helpers/capabilities.ts.
const { test, describe, afterEach, beforeEach } = needs('listen')

const ROOT = join(import.meta.dir, '..')
const CLI = join(ROOT, 'src', 'cli.ts')
const GOOD_CMD = 'claude --no-chrome --strict-mcp-config --mcp-config .mcp.json --allowedTools mcp__web__reply,mcp__web__react'

type Model = { name: string; ctx?: number | 'unknown'; tools?: boolean; cloud?: boolean }
const DEFAULTS: Model[] = [{ name: 'big:latest', ctx: 65536 }, { name: 'small:1b', ctx: 8192 }, { name: 'plain:2b' }, { name: 'mute:1b', ctx: 40960, tools: false }, { name: 'shy:1b', ctx: 'unknown' }, { name: 'far:cloud', ctx: 65536, cloud: true }]
let models: Model[]
let ollama: ReturnType<typeof Bun.serve>
let url: string
const photos = () => `"Read(/${home}/channels/pip/web/attachments/**)"`
let home: string
let dir: string

beforeEach(() => {
  home = mkdtempSync('/tmp/bhc-home-')
  dir = join(home, 'new', 'pip')
  models = DEFAULTS
  ollama = Bun.serve({
    port: 0, hostname: '127.0.0.1',
    async fetch(req) {
      const path = new URL(req.url).pathname
      if (path === '/api/tags') return Response.json({ models: models.map(m => ({ name: m.name, size: 1_500_000_000, capabilities: m.tools === false ? ['completion'] : ['tools'], ...(m.cloud ? { remote_host: 'https://x' } : {}) })) })
      const { model } = (await req.json()) as { model: string }
      const hit = models.find(x => x.name === model)!
      if (hit.ctx === 'unknown') return new Response('no', { status: 500 })
      return Response.json({ parameters: hit.ctx ? `num_ctx                        ${hit.ctx}` : 'stop "x"' })
    },
  })
  url = `http://127.0.0.1:${ollama.port}`
})
afterEach(() => {
  ollama.stop(true)
  rmSync(home, { recursive: true, force: true })
})

const envFile = () => join(home, 'bots', 'pip.env')
const env = () => parseEnvFile(readFileSync(envFile(), 'utf8'))
let said: string[]
const add = (o: AddOllamaOpts = {}, d: Partial<AddOllamaDeps> = {}) => {
  said = []
  return addOllamaBot('pip', { url, dir, ...o }, {
    botsDir: join(home, 'bots'), seeyouraiHome: home, harnessDir: ROOT, say: l => said.push(l),
    clone: async (repo, to) => (await execCapture(['git', 'clone', '-q', repo, to])).code === 0, ...d,
  })
}
const answers = (...a: string[]) => {
  const asked: string[] = []
  return { asked, ask: async (q: string) => { asked.push(q); if (!a.length) throw new Error('left'); return a.shift()! } }
}
/** Refused for this reason, with the home as it was. */
const refused = async (p: Promise<unknown>, why: RegExp | string, kept: string[] = []) => {
  await expect(p).rejects.toThrow(why)
  expect(readdirSync(home).sort()).toEqual(kept)
}

describe('what comes out', () => {
  test('with thinking off, as docs/OLLAMA.md has it', async () => {
    await add({ model: 'big', replies: 'text', noThinking: true })
    expect(env().BOT_CMD).toStartWith(`${THINKING_OFF} claude --no-chrome --strict-mcp-config`)
    expect(readFileSync(join(ROOT, 'docs', 'OLLAMA.md'), 'utf8')).toContain(`BOT_CMD='${THINKING_OFF} claude `)
    const s = await readProviderState({ envPath: envFile(), bot: 'pip', seeyouraiHome: home, harnessDir: ROOT })
    expect(s).toMatchObject({ replies: 'text', notes: [] })
    expect(s.refused).toBeUndefined()
  })

  test('a declaration launch accepts, with nothing left to do', async () => {
    expect(await add({ model: 'big' })).toEqual({ envPath: envFile(), botDir: dir })
    expect(env()).toEqual({ BOT_ID: expect.stringMatching(/^agent_[0-9a-f]{32}$/), BOT_DIR: dir, TMUX_SESSION: 'pip', IDLE_CLEAR_MINUTES: '30', IDLE_SAVE_BEFORE_CLEAR: '1', BOT_CMD: `${GOOD_CMD} ${photos()}`, BOT_PROVIDER: 'ollama', BOT_PROVIDER_URL: url, BOT_PROVIDER_MODEL: 'big:latest', BOT_PROVIDER_CONTEXT: '65536', BOT_PROVIDER_REPLY_FALLBACK: '1' })
    expect(statSync(envFile()).mode & 0o777).toBe(0o600)
    const { command, args } = JSON.parse(readFileSync(join(dir, '.mcp.json'), 'utf8')).mcpServers.web
    expect([command, existsSync(args.at(-1))]).toEqual(['bun', true])
    const s = await readProviderState({ envPath: envFile(), bot: 'pip', seeyouraiHome: home, harnessDir: ROOT })
    expect(s).toMatchObject({ provider: 'ollama', model: 'big:latest', notes: [], replies: 'fallback' })
    expect([s.refused, s.blocker, s.suggestedCmd, s.mcpSnippet]).toEqual([undefined, undefined, undefined, undefined])
    expect(said).toEqual([`created ${dir}/.mcp.json`])
    // The rest of the file is the ordinary scaffold.
    const strip = (t: string) => t.split('\n').filter(l => !/^BOT_(CMD|PROVIDER)/.test(l))
    expect(strip(readFileSync(envFile(), 'utf8'))).toEqual(strip(renderBotEnvScaffold('pip', { dir, id: env().BOT_ID })))
  })

  test('asks for what was left out, and has no default model', async () => {
    // Enter takes the default answer, the fallback.
    const a = answers('', '9', 'nope', '1', 'y', '0', '')
    await add({}, a)
    expect(env()).toMatchObject({ BOT_PROVIDER_MODEL: 'big:latest', BOT_PROVIDER_CONTEXT: '65536', BOT_PROVIDER_REPLY_FALLBACK: '1' })
    expect(a.asked).toEqual([...Array(4).fill('Which one? (number or name) '), ...Array(3).fill('Which one? (1, 2 or 3; Enter for 2) ')])
    expect(said.join('\n')).toContain('1) big:latest  (1.5 GB, context 65536)')
    expect(said.join('\n')).toContain('There is no default')
    rmSync(envFile())
    await add({ model: 'small:1b' }, answers('1'))
    // The reply tool alone is said out loud: without the line it would be the fallback.
    expect(env()).toMatchObject({ BOT_PROVIDER_REPLY_FALLBACK: '0' })
    rmSync(envFile())
    await add({ model: 'small:1b', replies: 'tool' }, answers()) // told, so not asked
    rmSync(envFile())
    // Leaving halfway leaves nothing.
    rmSync(join(home, 'new'), { recursive: true })
    rmSync(join(home, 'bots'), { recursive: true })
    await refused(add({}, answers('1')), 'left')
  })

  test('text replies take the reply tool away and turn the fallback on', async () => {
    await add({ model: 'small:1b' }, answers('3'))
    expect(env()).toMatchObject({ BOT_CMD: `${GOOD_CMD.replace('--allowedTools', '--disallowedTools')} --allowedTools ${photos()}`, BOT_PROVIDER_REPLY_FALLBACK: '1' })
    expect(said.join('\n')).toContain('reaches everyone who can open the chat')
    expect(await readProviderState({ envPath: envFile(), bot: 'pip', seeyouraiHome: home, harnessDir: ROOT })).toMatchObject({ replies: 'text', notes: [] })
    rmSync(envFile())
    await add({ model: 'small:1b', replies: 'text' })
    expect(env().BOT_CMD).toContain('--disallowedTools')
    await expect(add({ model: 'big', replies: 'loud' })).rejects.toThrow('already exists')
    rmSync(envFile())
    await expect(add({ model: 'big', replies: 'loud' })).rejects.toThrow("--replies is tool, fallback, text, not 'loud'")
    expect(existsSync(envFile())).toBe(false)
  })

  test('an existing folder keeps its .mcp.json; only the web server is added', async () => {
    mkdirSync(dir, { recursive: true })
    const mcp = join(dir, '.mcp.json')
    writeFileSync(mcp, '{"x":1,"mcpServers":{"other":{"command":"o"}}}')
    await add({ model: 'big' })
    expect(JSON.parse(readFileSync(mcp, 'utf8'))).toEqual({ x: 1, mcpServers: { other: { command: 'o' }, web: { command: 'bun', args: ['--no-env-file', `--config=${ROOT}/bunfig.toml`, `${ROOT}/channels/web/server.ts`] } } })
    expect(said).toEqual([`added the web server to ${mcp}`])
    rmSync(envFile())
    writeFileSync(mcp, '{"mcpServers":{"web":{"command":"mine"}}}')
    await add({ model: 'big' })
    expect(readFileSync(mcp, 'utf8')).toBe('{"mcpServers":{"web":{"command":"mine"}}}')
    expect(said).toEqual([])
  })

  test("another harness's web channel in it is replaced with this one's, as `new` does for Claude", async () => {
    mkdirSync(dir, { recursive: true })
    const mcp = join(dir, '.mcp.json')
    for (const stale of [{ command: 'bun', args: ['/gone/channels/web/server.ts'] }, { command: '/old/seeyourai', args: ['internal', 'channel', 'web'] }]) {
      writeFileSync(mcp, JSON.stringify({ mcpServers: { other: { command: 'o' }, web: stale } }))
      await add({ model: 'big' })
      expect(JSON.parse(readFileSync(mcp, 'utf8')).mcpServers).toEqual({ other: { command: 'o' }, web: { command: 'bun', args: ['--no-env-file', `--config=${ROOT}/bunfig.toml`, `${ROOT}/channels/web/server.ts`] } })
      expect(said).toEqual([`added the web server to ${mcp}`])
      rmSync(envFile())
    }
  })

  test('without a folder it lives in checkouts; with a repository that is cloned first', async () => {
    expect((await add({ model: 'big', dir: undefined })).botDir).toBe(join(home, 'checkouts', 'pip'))
    expect(existsSync(join(home, 'checkouts', 'pip', '.mcp.json'))).toBe(true)
    const repo = await makeRepo({ 'CLAUDE.md': 'hi', '.mcp.json': '{"mcpServers":{"other":{"command":"o"}}}' })
    rmSync(envFile())
    rmSync(join(home, 'checkouts', 'pip'), { recursive: true }) // a name whose folder is still there is refused
    await add({ model: 'big', repo })
    expect(readFileSync(join(dir, 'CLAUDE.md'), 'utf8')).toBe('hi')
    expect(Object.keys(JSON.parse(readFileSync(join(dir, '.mcp.json'), 'utf8')).mcpServers)).toEqual(['other', 'web'])
    expect(env()).toMatchObject({ BOT_REPO: repo, BOT_DIR: dir })
    expect(readdirSync(join(home, 'new'))).toEqual(['pip'])
  })

  test('warns about a small context, one the model is not made with, and a model that is not local', async () => {
    const warned = async (o: AddOllamaOpts) => {
      await add(o)
      rmSync(envFile())
      return said.filter(l => l.startsWith('warning')).join('\n')
    }
    expect(await warned({ model: 'big' })).toBe('')
    expect(await warned({ model: 'small:1b' })).toContain('8192 is small')
    expect(await warned({ model: 'small:1b', context: '40960' })).toContain('cut off silently')
    expect(await warned({ model: 'far:cloud' })).toContain('leaves this machine')
    // Nobody to ask about the size, but told.
    expect(await warned({ model: 'plain:2b', context: '40960' })).toBe('')
  })
})

async function makeRepo(files: Record<string, string>): Promise<string> {
  const repo = join(home, 'repo')
  mkdirSync(repo)
  for (const [n, t] of Object.entries(files)) {
    mkdirSync(join(repo, n, '..'), { recursive: true })
    writeFileSync(join(repo, n), t)
  }
  const git = (...a: string[]) => execCapture(['git', '-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a])
  await git('init', '-q')
  await git('add', '-A')
  await git('commit', '-qm', 'x')
  return repo
}

describe('refused, with nothing left behind', () => {
  test('models: none running, none installed, not installed, no tools, no context, not chosen', async () => {
    await refused(add({}), /say which model: --model NAME[^]*big:latest/)
    await refused(add({ model: 'absent' }), /has no model 'absent'[^]*small:1b/)
    await refused(add({ model: 'mute:1b' }), 'cannot use tools')
    await refused(add({ model: 'plain:2b' }), /sets no context size[^]*FROM plain:2b[^]*--context N/)
    await refused(add({ model: 'shy:1b' }), 'did not say')
    models = []
    await refused(add({}), /has no models\. Get one[^]*ollama pull/)
    await refused(add({ model: 'big' }), 'has no models')
    ollama.stop(true)
    await refused(add({ model: 'big' }), /not running at http[^]*ollama serve/)
  })

  test('what launch refuses', async () => {
    await refused(add({ model: 'big', context: '32k' }), 'is not a token count')
    await refused(add({ model: 'big', context: '40960\nX=1' }), 'single line')
    for (const [u, why] of [['http://u:p@host', 'credentials'], ['ftp://x', 'must be http'], ['https://api.anthropic.com', 'Anthropic'], ['nope', 'not a URL']] as const) {
      await refused(add({ model: 'big', url: u }), why)
    }
    await refused(add({ model: 'big', harness: '/nonexistent' }), 'not a seeyourai checkout')
    mkdirSync(join(dir, '.claude'), { recursive: true })
    writeFileSync(join(dir, '.claude/settings.json'), '{"apiKeyHelper":"x"}')
    await refused(add({ model: 'big' }), 'sets apiKeyHelper', ['new'])
    writeFileSync(join(dir, '.claude/settings.json'), '{}')
    for (const bad of ['{oops', '[]', '{"mcpServers":[]}']) {
      writeFileSync(join(dir, '.mcp.json'), bad)
      await refused(add({ model: 'big' }), 'fix it first', ['new'])
      expect(readFileSync(join(dir, '.mcp.json'), 'utf8')).toBe(bad)
    }
  })

  test('a name that is taken or no name', async () => {
    mkdirSync(join(home, 'bots'))
    writeFileSync(envFile(), 'BOT_DIR=/x\n')
    await refused(add({ model: 'big' }), 'already exists', ['bots'])
    expect(readFileSync(envFile(), 'utf8')).toBe('BOT_DIR=/x\n')
    await expect(addOllamaBot('../x', { url, model: 'big' }, { botsDir: join(home, 'bots'), seeyouraiHome: home, harnessDir: ROOT, say: () => {}, clone: async () => true })).rejects.toThrow('not an agent name')
  })

  test('a clone that fails, or whose own settings would not launch', async () => {
    await refused(add({ model: 'big', repo: join(home, 'none') }), 'clone failed')
    const repo = await makeRepo({ '.claude/settings.json': '{"env":{"ANTHROPIC_BASE_URL":"x"}}' })
    await refused(add({ model: 'big', repo }), 'overrides ANTHROPIC_BASE_URL', ['repo'])
  })

  test('a declaration that cannot be written undoes the folder and the .mcp.json', async () => {
    writeFileSync(join(home, 'bots'), 'a file where the folder should be')
    await refused(add({ model: 'big' }), /EEXIST|ENOTDIR/, ['bots'])
    mkdirSync(dir, { recursive: true })
    await refused(add({ model: 'big' }), /EEXIST|ENOTDIR/, ['bots', 'new'])
    expect(readdirSync(dir)).toEqual([])
    writeFileSync(join(dir, '.mcp.json'), '{}')
    await refused(add({ model: 'big' }), /EEXIST|ENOTDIR/, ['bots', 'new'])
    expect(readFileSync(join(dir, '.mcp.json'), 'utf8')).toBe('{}')
  })
})

describe('the command', () => {
  const cli = async (...args: string[]) => {
    const p = Bun.spawn(['bun', CLI, 'add', 'pip', '--no-alias', ...args], {
      env: { PATH: process.env.PATH!, HOME: home, SEEYOURAI_HOME: home, TMUX_TMPDIR: home, SEEYOURAI_TEST_SANDBOX: '1', SEEYOURAI_TEST_HOME: home }, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe',
    })
    const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited])
    return { out, err, code }
  }

  test('without --provider nothing is different, and the Ollama flags are refused', async () => {
    const r = await cli('--dir', dir)
    expect(r).toEqual({ code: 0, err: '', out: `created ${envFile()}\nnote: ${dir} does not exist yet; make it before starting the agent:  mkdir -p ${dir}\nnote: pip has no channels, so neither Agent Mail nor Talk reaches it. Agent Mail:  seeyourai mail setup pip   Talk: docs/USING.md#the-talk-tab\n      Both at once, for a folder you have:  seeyourai agent remove pip && seeyourai agent new pip --dir ${dir}\nstart it with:  seeyourai agent run pip\n` })
    expect(readFileSync(envFile(), 'utf8')).toBe(renderBotEnvScaffold('pip', { dir, id: env().BOT_ID }))
    rmSync(envFile())
    await cli('--dir', dir, '--provider', 'claude')
    expect(readFileSync(envFile(), 'utf8')).toBe(renderBotEnvScaffold('pip', { dir, id: env().BOT_ID }))
    rmSync(envFile())
    expect((await cli('--model', 'big')).err).toContain('--model is for --provider ollama')
    expect((await cli('--replies', 'text')).err).toContain('--replies is for --provider ollama')
    expect((await cli('--provider', 'gpt')).err).toContain("unknown --provider 'gpt'")
    expect(readdirSync(join(home, 'bots'))).toEqual([])
  })

  test('with --provider ollama, nobody at the terminal', async () => {
    const none = await cli('--provider', 'ollama', '--ollama-url', url, '--dir', dir)
    expect([none.code, none.err]).toEqual([1, expect.stringContaining('say which model')])
    expect(existsSync(envFile())).toBe(false)
    const r = await cli('--provider', 'ollama', '--ollama-url', url, '--dir', dir, '--model', 'big', '--replies', 'fallback')
    expect([r.code, r.err]).toEqual([0, ''])
    expect(r.out).toContain(`created ${envFile()}`)
    expect(env()).toMatchObject({ BOT_PROVIDER: 'ollama', BOT_PROVIDER_MODEL: 'big:latest', BOT_PROVIDER_REPLY_FALLBACK: '1' })
  })
})
