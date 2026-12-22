// A bot on a non-Anthropic endpoint (harness/claude-code/local-model.ts): what its Claude Code is
// launched with, and that every bad declaration stops the launch.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { resolveBotContext } from '../src/agents/config.ts'
import { declaredProjectsRoot } from '../src/harness/claude-code/local-model.ts'
import { seedProviderConfig } from '../src/harness/claude-code/local-model-launch.ts'
import { assertProviderLaunchable } from '../src/harness/claude-code/local-model-launch.ts'
import { launchOrWait, runWatchdogOnce } from '../src/session/watchdog.ts'
import { provisionHooks } from '../src/commands/bot-folder.ts'
import { launchService } from '../src/session/launch.ts'
import { attachOrStart } from '../src/commands/bot.ts'
import { authHealthCheck } from '../src/ai-setup/answering-check.ts'
import { gapsForBotDir } from '../src/session/idle-gaps.ts'
import { escapeCwd } from '../src/lib/core/transcript.ts'
import { killTestServer } from './tmux-sandbox.ts'
import { needs } from './helpers/capabilities.ts'
import { mkdtempSync } from './tmp'
const noAsk = (c: string): string => c.replace(' --disallowedTools AskUserQuestion', '') // the launch's own deny (agent-settings/no-terminal-question.ts), tested in no-terminal-question.test.ts

let home: string
let botDir: string
const savedTmux = process.env.TMUX_TMPDIR

beforeAll(() => {
  process.env.TMUX_TMPDIR = mkdtempSync('/tmp/bhp-')
})
afterAll(async () => {
  await killTestServer(process.env.TMUX_TMPDIR)
  rmSync(process.env.TMUX_TMPDIR!, { recursive: true, force: true })
  process.env.TMUX_TMPDIR = savedTmux
})
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'syai-provider-'))
  botDir = join(home, 'bot')
  mkdirSync(join(home, 'bots'), { recursive: true })
  mkdirSync(botDir)
})
afterEach(() => rmSync(home, { recursive: true, force: true }))

const AMBIENT = {
  PATH: '/usr/bin:/bin',
  HOME: '/nonexistent-home',
  ANTHROPIC_API_KEY: 'sk-ambient',
  ANTHROPIC_AUTH_TOKEN: 'ambient-token',
  ANTHROPIC_BASE_URL: 'https://proxy.example',
  ANTHROPIC_CUSTOM_HEADERS: 'x: y',
  CLAUDE_CODE_OAUTH_TOKEN: 'ambient-oauth',
  CLAUDE_CODE_USE_BEDROCK: '1',
  CLAUDE_CONFIG_DIR: '/ambient/claude',
  CLAUDECODE: '1',
  UNRELATED: 'kept',
}

async function resolve(lines: string[], ambient: Record<string, string> = AMBIENT) {
  const botEnvPath = join(home, 'bots', 'pip.env')
  writeFileSync(botEnvPath, [`BOT_DIR=${botDir}`, 'GIT_SYNC=off', ...lines, ''].join('\n'))
  return resolveBotContext({ selfHarnessDir: '/opt/harness', botEnvPath, botNameOverride: 'pip', env: { ...ambient, SEEYOURAI_HOME: home } })
}
const OLLAMA = ['BOT_PROVIDER=ollama', 'BOT_PROVIDER_MODEL=qwen3:8b']
const noLog = async () => {}

const fakeClaude = (marker: string) => {
  writeFileSync(join(home, 'claude'), `#!/bin/sh\ntouch '${marker}'\n`, { mode: 0o755 })
  return join(home, 'claude')
}

describe('an ordinary bot', () => {
  test('gets its ambient environment through unchanged', async () => {
    const ctx = await resolve(["BOT_CMD='claude --dangerously-skip-permissions'"])
    expect(ctx.provider).toBeUndefined()
    expect('provider' in ctx).toBe(false)
    expect(noAsk(ctx.botCmd)).toMatch(/^claude --dangerously-skip-permissions --settings '[^']*claude-settings\.json'$/)
    const { PATH: _p, ...ambient } = AMBIENT
    expect(ctx.childEnv).toMatchObject(ambient)
    const added = Object.keys(ctx.childEnv).filter(k => !(k in AMBIENT)).sort()
    expect(added).toEqual(['BOT_DIR', 'BOT_MAIL_DIR', 'BOT_NAME', 'BOT_RESTRICTED', 'HISTORY_TO_REPO', 'SEEYOURAI_AGENT_SESSION', 'SEEYOURAI_DATA_DIR', 'SEEYOURAI_HOME', 'TELEGRAM_STATE_DIR'])
  })

  test("resolved inside a provider bot's session, it does not inherit the endpoint", async () => {
    const inside = (await resolve([...OLLAMA, 'BOT_PROVIDER_CONTEXT=32768'])).childEnv
    const ctx = await resolve([], inside)
    for (const k of Object.keys(ctx.childEnv)) expect(k).not.toMatch(/^(ANTHROPIC_|CLAUDE_|BOT_PROVIDER|BOT_CHANNEL|BOT_INJECT|BOT_TMUX|MAX_THINKING)/)
    expect(ctx.childEnv.UNRELATED).toBe('kept')
  })
})

describe('a provider bot', () => {
  test('gets the endpoint and nothing of the operator\'s login', async () => {
    const ctx = await resolve([...OLLAMA, 'BOT_PROVIDER_CONTEXT=32768', "BOT_CMD='claude --strict-mcp-config'", 'TMUX_SESSION=pip-s'])
    const configDir = join(home, 'providers', 'pip', 'claude')
    expect(ctx.provider).toEqual({ name: 'ollama', url: 'http://127.0.0.1:11434', model: 'qwen3:8b', contextTokens: 32768, configDir, allowBypass: false, replyFallback: true, textReplies: false, error: undefined })
    const claude = Object.fromEntries(Object.entries(ctx.childEnv).filter(([k]) => /^(ANTHROPIC|CLAUDE)/.test(k)))
    expect(claude).toEqual({
      ANTHROPIC_BASE_URL: 'http://127.0.0.1:11434',
      ANTHROPIC_AUTH_TOKEN: 'ollama',
      ANTHROPIC_API_KEY: '',
      ANTHROPIC_MODEL: 'qwen3:8b',
      ANTHROPIC_DEFAULT_HAIKU_MODEL: 'qwen3:8b',
      ANTHROPIC_DEFAULT_SONNET_MODEL: 'qwen3:8b',
      ANTHROPIC_DEFAULT_OPUS_MODEL: 'qwen3:8b',
      ANTHROPIC_DEFAULT_FABLE_MODEL: 'qwen3:8b',
      CLAUDE_CONFIG_DIR: configDir,
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
      CLAUDE_CODE_MAX_CONTEXT_TOKENS: '32768',
      CLAUDE_CODE_MAX_OUTPUT_TOKENS: '4096',
    })
    expect(ctx.childEnv).toMatchObject({ UNRELATED: 'kept', BOT_CHANNEL_DELIVERY: 'inject', BOT_TMUX_SESSION: 'pip-s', BOT_INJECT_CMD: '/opt/harness/bin/seeyourai', DISABLE_AUTOUPDATER: '1', MAX_THINKING_TOKENS: '0' })
    expect(JSON.stringify(ctx.childEnv)).not.toContain('ambient')
    expect(() => assertProviderLaunchable(ctx)).not.toThrow()
  })

  test('asks for permission prompts unless BOT_CMD chose a mode', async () => {
    expect(noAsk((await resolve(OLLAMA)).botCmd)).toBe('claude --permission-mode default')
    expect(noAsk((await resolve([...OLLAMA, "BOT_CMD='claude --permission-mode plan'"])).botCmd)).toBe('claude --permission-mode plan')
    const bypass = await resolve([...OLLAMA, "BOT_CMD='claude --dangerously-skip-permissions'", 'BOT_PROVIDER_ALLOW_BYPASS=1'])
    expect(noAsk(bypass.botCmd)).toBe('claude --dangerously-skip-permissions')
    expect(bypass.provider!.error).toBeUndefined()
  })

  test('gets Telegram by typed delivery: our own channel in place of the plugin, which Claude Code turns off there', async () => {
    const tg = 'plugin:telegram@claude-plugins-official'
    const ctx = await resolve([...OLLAMA, `BOT_CMD='claude --channels ${tg}'`, 'TELEGRAM_BOT_TOKEN=123:abc', 'TELEGRAM_CHAT_ID=42'])
    expect(noAsk(ctx.botCmd)).toBe('claude --dangerously-load-development-channels server:telegram --permission-mode default')
    // Its server types (BOT_CHANNEL_DELIVERY=inject) and reads its token from the state folder's .env, not the env.
    expect(ctx.childEnv.TELEGRAM_BOT_TOKEN).toBeUndefined()
    expect(ctx.childEnv.TELEGRAM_STATE_DIR).toBe(ctx.telegramStateDir)
    expect(ctx.childEnv.BOT_CHANNEL_DELIVERY).toBe('inject')
    expect(ctx.telegramBotToken).toBe('123:abc')
    // Other channels stay.
    expect(noAsk((await resolve([...OLLAMA, `BOT_CMD='claude --dangerously-load-development-channels ${tg} server:web'`])).botCmd))
      .toBe('claude --dangerously-load-development-channels server:web server:telegram --permission-mode default')
    expect(noAsk((await resolve([...OLLAMA, "BOT_CMD='claude --dangerously-load-development-channels server:telegram server:web'"])).botCmd))
      .toBe('claude --dangerously-load-development-channels server:web server:telegram --permission-mode default')
    // No Telegram in BOT_CMD: none added, and no token handed to the session.
    const none = await resolve([...OLLAMA, "BOT_CMD='claude --dangerously-load-development-channels server:web'", 'TELEGRAM_BOT_TOKEN=123:abc'])
    expect(noAsk(none.botCmd)).toBe('claude --dangerously-load-development-channels server:web --permission-mode default')
    expect(none.childEnv.TELEGRAM_BOT_TOKEN).toBeUndefined()
  })

  test('takes its own URL and config dir', async () => {
    const ctx = await resolve([...OLLAMA, 'BOT_PROVIDER_URL=http://ollama.example:1234/', `BOT_CLAUDE_CONFIG_DIR=${home}/cfg`])
    expect(ctx.childEnv.ANTHROPIC_BASE_URL).toBe('http://ollama.example:1234')
    expect(ctx.childEnv.CLAUDE_CONFIG_DIR).toBe(`${home}/cfg`)
  })
})

describe('a bad declaration never launches', () => {
  const cases: [string, string[], RegExp][] = [
    ['unknown provider', ['BOT_PROVIDER=openai', 'BOT_PROVIDER_MODEL=x'], /unknown BOT_PROVIDER 'openai'/],
    ['misspelt case', ['BOT_PROVIDER=Ollama', 'BOT_PROVIDER_MODEL=x'], /unknown BOT_PROVIDER/],
    ['empty provider', ['BOT_PROVIDER=', 'BOT_PROVIDER_MODEL=x'], /BOT_PROVIDER is not set/],
    ['provider keys without BOT_PROVIDER', ['BOT_PROVIDER_MODEL=x'], /BOT_PROVIDER is not set, but BOT_PROVIDER_MODEL/],
    ['no model', ['BOT_PROVIDER=ollama'], /BOT_PROVIDER_MODEL is required/],
    ['a flag as a model', ['BOT_PROVIDER=ollama', 'BOT_PROVIDER_MODEL=--help'], /not a model name/],
    ['a bad context', [...OLLAMA, 'BOT_PROVIDER_CONTEXT=32k'], /not a token count/],
    ['not a URL', [...OLLAMA, 'BOT_PROVIDER_URL=localhost'], /not a URL/],
    ['not http', [...OLLAMA, 'BOT_PROVIDER_URL=file:///etc'], /must be http/],
    ['credentials in the URL', [...OLLAMA, 'BOT_PROVIDER_URL=http://u:hunter2@h:1'], /must not carry credentials/],
    ['Anthropic itself', [...OLLAMA, 'BOT_PROVIDER_URL=https://api.anthropic.com'], /points at Anthropic/],
    ["the operator's config dir", [...OLLAMA, 'BOT_CLAUDE_CONFIG_DIR=~/.claude'], /must not be the operator's own/],
    ['the ambient config dir', [...OLLAMA, 'BOT_CLAUDE_CONFIG_DIR=/ambient/claude/'], /must not be the operator's own/],
    ['a relative config dir', [...OLLAMA, 'BOT_CLAUDE_CONFIG_DIR=cfg'], /absolute/],
    ['a reply fallback without a provider', ['BOT_PROVIDER_REPLY_FALLBACK=1'], /BOT_PROVIDER is not set, but BOT_PROVIDER_REPLY_FALLBACK/],
    ['an unclear reply fallback', [...OLLAMA, 'BOT_PROVIDER_REPLY_FALLBACK=yes'], /must be 1 or 0/],
    ['skipping permissions', [...OLLAMA, "BOT_CMD='claude --dangerously-skip-permissions'"], /BOT_PROVIDER_ALLOW_BYPASS=1/],
    ['bypass mode', [...OLLAMA, "BOT_CMD='claude --permission-mode bypassPermissions'"], /BOT_PROVIDER_ALLOW_BYPASS=1/],
    ['auto mode', [...OLLAMA, "BOT_CMD='claude --permission-mode=auto'"], /auto permission mode/],
    ['re-pointing it in BOT_CMD', [...OLLAMA, "BOT_CMD='CLAUDE_CONFIG_DIR=/x claude'"], /must not set/],
    ['a second command', [...OLLAMA, "BOT_CMD='true; claude'"], /one plain command/],
    ['another program', [...OLLAMA, "BOT_CMD='env -i claude'"], /one plain command/],
    ['a shell', [...OLLAMA, `BOT_CMD='sh -c "claude"'`], /one plain command/],
    ['a redirection', [...OLLAMA, "BOT_CMD='claude < /tmp/x'"], /one plain command/],
    ['a variable', [...OLLAMA, "BOT_CMD='claude --permission-mode $MODE'"], /one plain command/],
    ['a quoted mode', [...OLLAMA, `BOT_CMD='claude --permission-mode "a"uto'`], /auto permission mode/],
    ['another settings file', [...OLLAMA, "BOT_CMD='claude --settings x.json'"], /must not use --settings/],
  ]
  for (const [name, lines, want] of cases) {
    test(name, async () => {
      const ctx = await resolve(lines)
      expect(ctx.provider!.error).toMatch(want)
      expect(ctx.provider!.error).not.toContain('hunter2')
      // Fails closed even if something spawned it anyway.
      expect(ctx.childEnv.ANTHROPIC_BASE_URL).toBe('http://127.0.0.1:9')
      expect(ctx.childEnv.CLAUDE_CONFIG_DIR).toBe(join(home, 'providers', 'pip', 'claude'))
      expect(JSON.stringify(ctx.childEnv)).not.toContain('ambient')
      expect(() => assertProviderLaunchable(ctx)).toThrow(want)
    })
  }

  test('a symlink to the operator\'s config dir is still the operator\'s config dir', async () => {
    const target = join(home, 'real-claude')
    mkdirSync(target)
    symlinkSync(target, join(home, 'alias'))
    const ctx = await resolve([...OLLAMA, `BOT_CLAUDE_CONFIG_DIR=${home}/alias`], { ...AMBIENT, CLAUDE_CONFIG_DIR: target })
    expect(ctx.provider!.error).toMatch(/operator's own/)
  })

  test('every launch path throws and starts nothing', async () => {
    const marker = join(home, 'ran')
    const ctx = await resolve(['BOT_PROVIDER=ollama', `BOT_CMD='${fakeClaude(marker)}'`])
    const logged: string[] = []
    const log = async (m: string) => void logged.push(m)
    await expect(runWatchdogOnce(ctx, log)).rejects.toThrow(/BOT_PROVIDER_MODEL is required/)
    await expect(launchService(ctx, ['touch', marker], log)).rejects.toThrow(/BOT_PROVIDER_MODEL is required/)
    await expect(attachOrStart(ctx, ['touch', marker])).rejects.toThrow(/BOT_PROVIDER_MODEL is required/)
    expect(logged.filter(l => l.includes('not launching')).length).toBe(2)
    expect(existsSync(marker)).toBe(false)
  })

  test('the watchdog waits and tells once, instead of dying', async () => {
    const ctx = await resolve(['BOT_PROVIDER=ollama'])
    const told: string[] = []
    const seen = new Set<string>()
    const ran: boolean[] = []
    for (let i = 0; i < 3; i++) ran.push(await launchOrWait(ctx, noLog, i, seen, async (_, text) => void told.push(text)))
    expect(told).toEqual([expect.stringMatching(/BOT_PROVIDER_MODEL is required.*seeyourai agent restart pip/)])
    expect(ran).toEqual([false, false, false]) // no agent ran: not counted as Claude Code exiting
  })

  for (const [name, settings, want] of [
    ['endpoint', { env: { ANTHROPIC_BASE_URL: 'https://api.anthropic.com' } }, /overrides ANTHROPIC_BASE_URL/],
    ['login', { env: { CLAUDE_CODE_OAUTH_TOKEN: 'x' } }, /overrides CLAUDE_CODE_OAUTH_TOKEN/],
    ['key helper', { apiKeyHelper: '/bin/echo' }, /apiKeyHelper/],
  ] as const) {
    test(`project settings that change the ${name}`, async () => {
      mkdirSync(join(botDir, '.claude'))
      writeFileSync(join(botDir, '.claude', 'settings.json'), JSON.stringify(settings))
      const marker = join(home, 'ran')
      const ctx = await resolve([...OLLAMA, `BOT_CMD='${fakeClaude(marker)}'`])
      await expect(runWatchdogOnce(ctx, noLog)).rejects.toThrow(want)
      expect(existsSync(marker)).toBe(false)
    })
  }

  test('project settings that are unrelated are fine', async () => {
    mkdirSync(join(botDir, '.claude'))
    writeFileSync(join(botDir, '.claude', 'settings.json'), JSON.stringify({ env: { EDITOR: 'vi' }, permissions: {} }))
    const ctx = await resolve(OLLAMA)
    expect(() => assertProviderLaunchable(ctx)).not.toThrow()
  })
})

describe('seeding the config dir', () => {
  const file = () => join(home, 'providers', 'pip', 'claude', '.claude.json')

  test('creates the first-run answers, private, for the folder under both spellings', async () => {
    const ctx = await resolve(OLLAMA)
    seedProviderConfig(ctx.provider!, botDir, '/opt/harness')
    const cfg = JSON.parse(readFileSync(file(), 'utf8'))
    expect(cfg.hasCompletedOnboarding).toBe(true)
    expect(cfg.theme).toBe('dark')
    for (const d of [botDir, realpathSync(botDir)]) expect(cfg.projects[d]).toEqual({ hasTrustDialogAccepted: true })
    expect(statSync(file()).mode & 0o777).toBe(0o600)
    expect(statSync(join(home, 'providers', 'pip', 'claude')).mode & 0o777).toBe(0o700)
  })

  test('merges, and leaves an already-seeded file alone', async () => {
    const ctx = await resolve(OLLAMA)
    mkdirSync(join(home, 'providers', 'pip', 'claude'), { recursive: true })
    writeFileSync(file(), JSON.stringify({ theme: 'light', userID: 'u', projects: { '/other': { a: 1 }, [botDir]: { allowedTools: ['Read'] } } }))
    seedProviderConfig(ctx.provider!, botDir, '/opt/harness')
    const cfg = JSON.parse(readFileSync(file(), 'utf8'))
    expect(cfg).toMatchObject({ theme: 'light', userID: 'u', hasCompletedOnboarding: true })
    expect(cfg.projects['/other']).toEqual({ a: 1 })
    expect(cfg.projects[botDir]).toEqual({ allowedTools: ['Read'], hasTrustDialogAccepted: true })
    const m = statSync(file()).ino
    seedProviderConfig(ctx.provider!, botDir, '/opt/harness')
    expect(statSync(file()).ino).toBe(m)
  })

  test('refuses to overwrite a file it cannot parse', async () => {
    const ctx = await resolve(OLLAMA)
    mkdirSync(join(home, 'providers', 'pip', 'claude'), { recursive: true })
    writeFileSync(file(), '{"half":')
    expect(() => seedProviderConfig(ctx.provider!, botDir, '/opt/harness')).toThrow(/not valid JSON/)
    expect(readFileSync(file(), 'utf8')).toBe('{"half":')
  })
})

describe('the reply fallback hook', () => {
  const settings = () => join(home, 'providers', 'pip', 'claude', 'settings.json')
  const read = () => JSON.parse(readFileSync(settings(), 'utf8'))
  const seed = async (lines: string[], dir = '/opt/har ness') => seedProviderConfig((await resolve([...OLLAMA, ...lines])).provider!, botDir, dir)
  const ON = 'BOT_PROVIDER_REPLY_FALLBACK=1'
  const OFF = 'BOT_PROVIDER_REPLY_FALLBACK=0'
  const ours = { hooks: [{ type: 'command', command: `'/opt/har ness/bin/seeyourai' internal reply-fallback`, timeout: 30 }] }

  test('is on unless the .env says 0, and when off no settings file is made', async () => {
    await seed([OFF])
    expect(existsSync(settings())).toBe(false)
    expect((await resolve([...OLLAMA, OFF])).childEnv.BOT_PROVIDER_REPLY_FALLBACK).toBe('0')
    // No line: no choice made, so the fallback, as the bot page shows it.
    for (const lines of [[], ['BOT_PROVIDER_REPLY_FALLBACK='], [ON]]) {
      expect((await resolve([...OLLAMA, ...lines])).childEnv.BOT_PROVIDER_REPLY_FALLBACK).toBe('1')
    }
    await seed([])
    expect(read().hooks.Stop).toEqual([ours])
    expect((await resolve([])).childEnv.BOT_PROVIDER_REPLY_FALLBACK).toBeUndefined()
  })

  test('is added to the bot\'s own settings once, next to what is there, and taken out again', async () => {
    const other = { hooks: [{ type: 'command', command: 'mine' }] }
    await seed([OFF])
    writeFileSync(settings(), JSON.stringify({ model: 'x', hooks: { Stop: [other], PreToolUse: [other] } }))
    await seed([ON], '/old/place')
    await seed([ON])
    expect(read()).toEqual({ model: 'x', hooks: { Stop: [other, ours], PreToolUse: [other], UserPromptSubmit: [ours], StopFailure: [ours] } })
    expect(statSync(settings()).mode & 0o777).toBe(0o600)
    const ino = statSync(settings()).ino
    await seed([ON])
    expect(statSync(settings()).ino).toBe(ino) // unchanged: not rewritten
    await seed([OFF])
    expect(read()).toEqual({ model: 'x', hooks: { Stop: [other], PreToolUse: [other] } })
  })

  test('leaves nothing behind when it was the only hook', async () => {
    await seed([ON])
    expect(read()).toEqual({ hooks: { UserPromptSubmit: [ours], Stop: [ours], StopFailure: [ours] } })
    expect(existsSync(join(botDir, '.claude'))).toBe(false)
    await seed(['BOT_PROVIDER_REPLY_FALLBACK=0'])
    expect(read()).toEqual({})
  })

  test('refuses a settings file it cannot parse, and one that turns hooks off', async () => {
    await seed([OFF])
    writeFileSync(settings(), '{"half":')
    await expect(seed([ON])).rejects.toThrow(/not valid JSON/)
    expect(readFileSync(settings(), 'utf8')).toBe('{"half":')
    writeFileSync(settings(), '{"disableAllHooks":true}')
    await expect(seed([ON])).rejects.toThrow(/disableAllHooks/)
    mkdirSync(join(botDir, '.claude'))
    writeFileSync(join(botDir, '.claude', 'settings.json'), '{"disableAllHooks":true}')
    const on = await resolve([...OLLAMA, ON])
    expect(() => assertProviderLaunchable(on)).toThrow(/disableAllHooks/)
    const off = await resolve([...OLLAMA, OFF])
    expect(() => assertProviderLaunchable(off)).not.toThrow()
  })
})

describe('readers that would otherwise look in ~/.claude', () => {
  async function withTranscript(lines: object[]) {
    const ctx = await resolve(OLLAMA)
    const dir = join(ctx.provider!.configDir, 'projects', escapeCwd(botDir))
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 's.jsonl'), lines.map(l => JSON.stringify(l)).join('\n') + '\n')
    return ctx
  }

  test("auth health reads the bot's own transcripts and never says /login", async () => {
    await authHealthCheck(await resolve(OLLAMA), noLog) // first look: nothing yet
    const ctx = await withTranscript([
      { type: 'assistant', timestamp: new Date(Date.now() - 600_000).toISOString(), isApiErrorMessage: true, error: 'authentication_failed', message: { model: '<synthetic>', role: 'assistant', content: [{ type: 'text', text: 'API Error: 401' }] } },
    ])
    ctx.raw.ALERT_QUIET_HOURS = 'off'
    const sent: string[] = []
    await authHealthCheck(ctx, noLog, { send: async (_c, m) => { sent.push(m); return true }, resolveFallback: async c => c })
    const state = JSON.parse(readFileSync(join(ctx.stateDir, 'auth-health.json'), 'utf8'))
    expect(state.outage.kind).toBe('authentication_failed')
    expect(sent.length).toBe(1)
    expect(sent[0]).toContain('model endpoint http://127.0.0.1:11434')
    expect(sent[0]).not.toContain('/login')
    const { recoveryMessage } = await import('../src/ai-setup/answering.ts')
    const who = { botName: 'pip', tmuxSession: 'pip', endpoint: ctx.provider!.url }
    expect(recoveryMessage(who, { kind: 'authentication_failed', start: '2030-01-01T00:00:00Z', recoveredAt: '2030-01-01T00:00:00Z' } as never)).not.toContain('login')
  })

  test('readers that only have the .env (fleet, mail doctor)', () => {
    expect(declaredProjectsRoot({ BOT_PROVIDER: 'ollama', BOT_PROVIDER_MODEL: 'm' }, home, 'pip')).toBe(join(home, 'providers', 'pip', 'claude', 'projects'))
    expect(declaredProjectsRoot({ BOT_CMD: 'claude' }, home, 'pip')).toBeUndefined()
  })

  test('idle-fit', async () => {
    const at = (m: number) => new Date(Date.UTC(2030, 0, 1, 0, m)).toISOString()
    const ctx = await withTranscript([{ timestamp: at(0) }, { timestamp: at(5) }])
    expect(gapsForBotDir(botDir, join(ctx.provider!.configDir, 'projects'))).toEqual([5])
    expect(gapsForBotDir(botDir)).toEqual([])
  })

  test("the plan-usage hook (the operator's Claude plan) is not installed", async () => {
    const read = () => readFileSync(join(botDir, '.claude', 'settings.local.json'), 'utf8')
    await provisionHooks(await resolve([]))
    expect(read()).toContain('limits-context')
    await provisionHooks(await resolve([...OLLAMA, 'PLAN_LIMIT_CONTEXT=on']))
    expect(read()).not.toContain('limits-context')
    expect(read()).toContain('notify-restart')
  })
})

const launchOnce = async () => {
  const ctx = await resolve([...OLLAMA, `BOT_CMD='${fakeClaude(join(home, 'ran'))} --channels plugin:telegram@claude-plugins-official'`])
  await runWatchdogOnce(ctx, noLog)
  expect(existsSync(join(ctx.provider!.configDir, '.claude.json'))).toBe(true)
}

test("a launch writes the provider's own .claude.json", launchOnce)

needs('real-home').test("a launch leaves the operator's ~/.claude.json alone", async () => {
  await launchOnce()
  const real = join(homedir(), '.claude.json')
  if (existsSync(real)) expect(readFileSync(real, 'utf8')).not.toContain(botDir)
})
