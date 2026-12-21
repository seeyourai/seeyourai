// A bot on Pi (BOT_HARNESS=pi): which tool a declaration picks, the local-model config, the launch
// command and environment, the instructions it reads, and the launch itself with an injected spawn.
// No Pi binary and no model is used.
import { START_LINE } from '../src/harness/shared/wake.ts'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { harnessOf, launchCmdOf } from '../src/harness/which.ts'
import { applyPiEnv, piAvailable, piLaunchCmd, piLocalModelOf, piModelOf, renderPiModels } from '../src/harness/pi/program.ts'
import { provisionAssembledInstructions } from '../src/harness/shared/assemble-instructions.ts'
import { GENERATED_HEADER } from '../src/lib/core/agent-files.ts'
import { providePiFolder, runPiOnce } from '../src/harness/pi/run.ts'
import { resolveBotContext } from '../src/agents/config.ts'
import { shellQuote } from '../src/lib/system/tmux-attach.ts'
import { makeTestCtx } from './fixtures/test-ctx.ts'
import { mkdtempSync } from './tmp'

let dir: string
beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'syai-pi-')))
})
afterEach(() => Bun.spawnSync(['rm', '-rf', dir]))

describe('harnessOf', () => {
  test('pi and pi-coding-agent pick Pi, with its own default command', () => {
    expect(harnessOf({ BOT_HARNESS: 'pi' }).harness.kind).toBe('pi')
    expect(harnessOf({ BOT_HARNESS: ' Pi-Coding-Agent ' }).harness.defaultCmd).toBe('pi --no-approve')
    expect(harnessOf({ BOT_HARNESS: 'pi' }).error).toBeUndefined()
  })
  test('a stock Claude BOT_CMD next to BOT_HARNESS=pi is ignored; a hand-edited one is kept with a warning', () => {
    const pi = harnessOf({ BOT_HARNESS: 'pi' }).harness
    expect(launchCmdOf({ BOT_HARNESS: 'pi', BOT_CMD: 'claude --permission-mode auto' }, pi).cmd).toBe('pi --no-approve')
    expect(launchCmdOf({ BOT_HARNESS: 'pi', BOT_CMD: 'claude --model x' }, pi).warning).toContain('Pi')
    expect(launchCmdOf({ BOT_HARNESS: 'pi' }, pi).cmd).toBe('pi --no-approve')
  })
})

describe('detection', () => {
  test('a plain pi command needs pi on PATH, with the install command in the reason', () => {
    expect(piAvailable('pi --no-approve', () => null)).toEqual({ ok: false, reason: expect.stringContaining('npm install -g --ignore-scripts @earendil-works/pi-coding-agent') })
    expect(piAvailable('pi --no-approve', b => (b === 'pi' ? '/opt/demo/bin/pi' : null))).toEqual({ ok: true })
  })
  test('a command that names its own program is not second-guessed', () => {
    expect(piAvailable('/opt/demo/bin/pi --no-approve', () => null)).toEqual({ ok: true })
  })
})

describe('local model', () => {
  test('no model declared means no config and no flags', () => {
    expect(piLocalModelOf({}).local).toBeNull()
    expect(renderPiModels(null)).toBeNull()
    expect(piLaunchCmd('pi --no-approve', null)).toBe('pi --no-approve')
  })
  test('an Ollama model becomes a models.json entry on the OpenAI-compatible endpoint', () => {
    const { local } = piLocalModelOf({ BOT_PROVIDER_MODEL: 'demo-model:7b', BOT_PROVIDER_URL: 'http://demo-host:11434/', BOT_PROVIDER_CONTEXT: '32768' })
    expect(local).toEqual({ url: 'http://demo-host:11434', model: 'demo-model:7b', contextTokens: 32768 })
    expect(JSON.parse(renderPiModels(local)!)).toEqual({
      providers: { ollama: { baseUrl: 'http://demo-host:11434/v1', api: 'openai-completions', apiKey: 'ollama', models: [{ id: 'demo-model:7b', contextWindow: 32768 }] } },
    })
  })
  test('the default endpoint is the local Ollama', () => {
    expect(piLocalModelOf({ BOT_PROVIDER_MODEL: 'demo-model' }).local?.url).toBe('http://127.0.0.1:11434')
  })
  test('bad declarations are errors, not launches', () => {
    expect(piLocalModelOf({ BOT_PROVIDER_MODEL: '--evil' }).error).toContain('not a model name')
    expect(piLocalModelOf({ BOT_PROVIDER_MODEL: 'a b' }).error).toContain('not a model name')
    expect(piLocalModelOf({ BOT_PROVIDER_MODEL: 'm', BOT_PROVIDER_URL: 'ftp://demo-host' }).error).toContain('http(s)')
    expect(piLocalModelOf({ BOT_PROVIDER_MODEL: 'm', BOT_PROVIDER_CONTEXT: 'big' }).error).toContain('token count')
  })
  test('the launch names the provider and model, unless BOT_CMD already chose one', () => {
    const local = { url: 'http://127.0.0.1:11434', model: 'demo-model' }
    expect(piLaunchCmd('pi --no-approve', local)).toBe('pi --no-approve --provider ollama --model demo-model')
    expect(piLaunchCmd('pi --model other', local)).toBe('pi --model other')
    expect(piModelOf('pi --model=other --x')).toBe('other')
    expect(piModelOf('pi')).toBeNull()
  })
})

describe('environment', () => {
  test('Pi gets its own config folder, no update traffic and no Telegram', () => {
    const env: Record<string, string> = { TELEGRAM_BOT_TOKEN: 'x', TELEGRAM_CHAT_ID: '1', PATH: '/bin' }
    applyPiEnv(env, '/demo/state')
    expect(env.PI_CODING_AGENT_DIR).toBe('/demo/state/pi-agent')
    expect(env.PI_OFFLINE).toBe('1')
    expect(env.TELEGRAM_BOT_TOKEN).toBeUndefined()
    expect(env.TELEGRAM_STATE_DIR).toBe('/demo/state/no-telegram')
    expect(env.PATH).toBe('/bin')
  })
  test('resolveBotContext on BOT_HARNESS=pi gives the pi command and the env', async () => {
    const home = join(dir, 'home')
    const botDir = join(dir, 'helperbot')
    mkdirSync(join(home, 'bots'), { recursive: true })
    mkdirSync(botDir, { recursive: true })
    const envPath = join(home, 'bots', 'helperbot.env')
    writeFileSync(envPath, `BOT_DIR=${botDir}\nBOT_HARNESS=pi\nBOT_PROVIDER_MODEL=demo-model\n`)
    const ctx = await resolveBotContext({ selfHarnessDir: process.cwd(), botEnvPath: envPath, env: { ...process.env, SEEYOURAI_HOME: home } })
    expect(ctx.harness).toBe('pi')
    expect(ctx.harnessError).toBeUndefined()
    expect(ctx.botCmd).toBe('pi --no-approve')
    expect(ctx.childEnv.PI_CODING_AGENT_DIR).toBe(join(ctx.stateDir, 'pi-agent'))
  })
})

describe('instructions', () => {
  const put = (name: string, text: string) => { mkdirSync(join(dir, name, '..'), { recursive: true }); writeFileSync(join(dir, name), text) }
  test('AGENTS.override.md carries the filled-in CLAUDE.md and the managed rules; CLAUDE.md is untouched', async () => {
    put('CLAUDE.md', '# helperbot\n@memory/MEMORY.md\n')
    put('memory/MEMORY.md', 'remember the milk')
    const wrote = await provisionAssembledInstructions(dir, 'agents-override', () => {}, { generated: 'RULES-BLOCK', own: '' })
    expect(wrote).toBe('AGENTS.override.md')
    const out = readFileSync(join(dir, 'AGENTS.override.md'), 'utf8')
    expect(out.startsWith(GENERATED_HEADER)).toBe(true)
    expect(out).toContain('remember the milk')
    expect(out).toContain('RULES-BLOCK')
    expect(readFileSync(join(dir, 'CLAUDE.md'), 'utf8')).toContain('@memory/MEMORY.md')
    expect(readFileSync(join(dir, '.gitignore'), 'utf8')).toBe('AGENTS.override.md\n')
  })
})

describe('launch', () => {
  const ctxFor = (extra: Record<string, string> = {}, over: Record<string, unknown> = {}) => {
    const botDir = join(dir, 'helperbot')
    const stateDir = join(botDir, '.watchdog')
    mkdirSync(stateDir, { recursive: true })
    writeFileSync(join(botDir, 'CLAUDE.md'), '# helperbot\nbe kind\n')
    return makeTestCtx('helperbot', { botDir, stateDir, harnessDir: process.cwd(), logFile: join(stateDir, 'harness.log'), botCmd: 'pi --no-approve', raw: { BOT_HARNESS: 'pi', ...extra }, ...over })
  }

  test('a local model: models.json is written in the private folder and the launch names it, with the start line as the prompt', async () => {
    const ctx = ctxFor({ BOT_PROVIDER_MODEL: 'demo-model' })
    let cmd = ''
    await runPiOnce(ctx, async () => {}, 0, { screen: async () => null, spawn: c => { cmd = c; return { exited: Promise.resolve(0) } } })
    expect(cmd).toBe(`pi --no-approve --provider ollama --model demo-model ${shellQuote(START_LINE)}`)
    const models = JSON.parse(readFileSync(join(ctx.stateDir, 'pi-agent', 'models.json'), 'utf8'))
    expect(models.providers.ollama.models).toEqual([{ id: 'demo-model' }])
  })

  test('no local model: no models.json, BOT_CMD as written', async () => {
    const ctx = ctxFor()
    let cmd = ''
    await runPiOnce(ctx, async () => {}, 0, { screen: async () => null, spawn: c => { cmd = c; return { exited: Promise.resolve(3) } } }).then(code => expect(code).toBe(3))
    expect(cmd).toBe(`pi --no-approve ${shellQuote(START_LINE)}`)
    expect(existsSync(join(ctx.stateDir, 'pi-agent', 'models.json'))).toBe(false)
  })

  test('a bad local-model declaration refuses the launch', async () => {
    const ctx = ctxFor({ BOT_PROVIDER_MODEL: '--evil' })
    await expect(providePiFolder(ctx, async () => {})).rejects.toThrow('not launching')
  })

  test('pi missing from PATH refuses the launch with the install command', async () => {
    const ctx = ctxFor({}, { childEnv: { PATH: join(dir, 'empty') } })
    await expect(runPiOnce(ctx, async () => {}, 0, { screen: async () => null })).rejects.toThrow('npm install -g --ignore-scripts @earendil-works/pi-coding-agent')
  })
})

describe('jobs', () => {
  test('Pi is not a job harness', async () => {
    const { normalizeJobHarness } = await import('../src/workers/job-command.ts')
    expect(normalizeJobHarness('pi')).toBeNull()
    expect(normalizeJobHarness('pi-coding-agent')).toBeNull()
  })
})
