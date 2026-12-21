// A bot on Grok Build (BOT_HARNESS=grok): which tool a declaration picks, what the hooks answer,
// what each launch is given (and kept from), the check before a launch, and, where a grok binary
// is installed, `grok inspect --json` in a temporary home to prove the Claude Code setup is not
// followed in. No model is called and no real home is read.
import { AGENT_INBOX, readPending } from '../src/harness/shared/agent-inbox.ts'
import { runHook } from '../src/harness/shared/hook.ts'
import { parseTurnState } from '../src/harness/shared/turn-state.ts'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { harnessOf } from '../src/harness/which.ts'
import { applyGrokEnv, COMPAT_ENV, decideGrokHook, GROK_HOOKS_FILE, GROK_CONFIG_FILE, grokLaunchCmd, grokScreenOf, pluginsToDisable, mcpJsonToBlock, renderGrokConfig, renderGrokFiles, renderGrokHooks, unexpectedExtensions } from '../src/harness/grok/program.ts'
import { runGrokHook } from '../src/harness/grok/hook.ts'
import { inspectGrok, provisionGrokFolder, runGrokOnce } from '../src/harness/grok/run.ts'
import { dropForAgent } from '../channels/agent-inbox.ts'
import { resolveBotContext } from '../src/agents/config.ts'
import { runLabel, runParts } from '../src/ui/run-label.ts'
import { OTHER_TOOL_GROK, readPermissionState } from '../src/agent-settings/permissions.ts'
import { makeTestCtx } from './fixtures/test-ctx.ts'
import { mkdtempSync } from './tmp'
import { shortModelOf } from '../src/harness/shared/model-choices.ts'

let dir: string
beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'syai-grok-')))
})
afterEach(() => Bun.spawnSync(['rm', '-rf', dir]))

const msg = (name: string, content: string) => ({ name, source: 'web', content, meta: {} })
const servers = { mail: { command: 'bun', args: ['mail.ts'] }, web: { command: 'bun', args: ['web.ts'], env: { A: 'b' } } }

describe('harnessOf', () => {
  test('grok and grok-build pick Grok Build, with its own default command', () => {
    expect(harnessOf({ BOT_HARNESS: 'grok' }).harness.kind).toBe('grok')
    expect(harnessOf({ BOT_HARNESS: ' Grok-Build ' }).harness.defaultCmd).toBe('grok --always-approve --no-alt-screen')
  })
})

describe('decideGrokHook', () => {
  test('Stop with a message waiting blocks the stop with it as the reason, once, and says busy', () => {
    const a = decideGrokHook('Stop', { model: 'grok-x', sessionId: 's1' }, [msg('1.json', 'hi')], 9)
    expect(a.out).toEqual({ decision: 'block', reason: '<channel source="web">\nhi\n</channel>' })
    expect(a.state).toEqual({ state: 'busy', at: 9, model: 'grok-x', conversationId: 's1' })
    expect(a.take).toEqual(['1.json'])
  })
  test('Stop with nothing waiting is idle; a prompt is busy; a session start is idle; other events say nothing', () => {
    expect(decideGrokHook('Stop', {}, [], 1)).toEqual({ out: {}, state: { state: 'idle', at: 1 }, take: [] })
    expect(decideGrokHook('UserPromptSubmit', {}, [msg('1.json', 'x')], 1).take).toEqual([])
    expect(decideGrokHook('UserPromptSubmit', {}, [], 1).state?.state).toBe('busy')
    expect(decideGrokHook('SessionStart', {}, [], 1).state?.state).toBe('idle')
    expect(decideGrokHook('StopFailure', {}, [], 1).state?.state).toBe('idle')
    expect(decideGrokHook('Nope', {}, [], 1)).toEqual({ out: {}, take: [] })
  })
})

describe('runGrokHook', () => {
  test('hands a message over once and writes grok-state.json; bad stdin and unknown events still answer', () => {
    const inbox = join(dir, '.watchdog', AGENT_INBOX)
    dropForAgent(inbox, 'web', { content: 'ping', meta: { thread: 't' } })
    const out = JSON.parse(runGrokHook('Stop', dir, '{"model":"model-a"}'))
    expect(out.decision).toBe('block')
    expect(out.reason).toContain('ping')
    expect(readPending(inbox)).toEqual([])
    expect(JSON.parse(runGrokHook('Stop', dir, 'not json'))).toEqual({})
    expect(parseTurnState(readFileSync(join(dir, '.watchdog', 'grok-state.json'), 'utf8'))?.state).toBe('idle')
    expect(runGrokHook('Mystery', dir, '')).toBe('{}')
  })
  test('the Antigravity hook is unchanged by the shared runner', () => {
    expect(runHook({ decide: decideGrokHook, stateFile: 'x.json', handsOver: ['Stop'] }, 'Stop', dir, '{}')).toBe('{}')
    expect(existsSync(join(dir, '.watchdog', 'x.json'))).toBe(true)
  })
})

describe('its own screens', () => {
  test('trust and sign-in are seen; its prompt is not', () => {
    expect(grokScreenOf('Do you trust the contents of this directory?\n 1. Yes')).toBe('trust')
    expect(grokScreenOf('Approve in your browser to finish signing in')).toBe('login')
    expect(grokScreenOf('> ask grok anything')).toBeNull()
  })
})

describe('isolation: what each launch is given', () => {
  test('applyGrokEnv turns off every compat cell that has an environment variable, telemetry and updates, and drops Telegram', () => {
    expect(COMPAT_ENV).toHaveLength(10)
    const env: Record<string, string> = { TELEGRAM_BOT_TOKEN: 't', TELEGRAM_CHAT_ID: '1', TELEGRAM_STATE_DIR: '/real' }
    applyGrokEnv(env, '/s')
    for (const k of COMPAT_ENV) expect(env[k]).toBe('0')
    expect(env.TELEGRAM_BOT_TOKEN).toBeUndefined()
    expect(env.TELEGRAM_CHAT_ID).toBeUndefined()
    expect(env.TELEGRAM_STATE_DIR).toBe('/s/no-telegram')
    expect(env.GROK_TELEMETRY_ENABLED).toBe('false')
    expect(env.GROK_DISABLE_AUTOUPDATER).toBe('1')
    expect(env.BOT_CHANNEL_DELIVERY).toBe('hook')
    expect(env.BOT_AGENT_INBOX).toBe('/s/agent-inbox')
    expect(JSON.parse(env.GROK_CONFIG!)).toEqual({ features: { telemetry: false } })
  })
  test('the project config holds only our servers and the plugins to keep off, always telegram and bot-mesh', () => {
    const toml = Bun.TOML.parse(renderGrokConfig(servers, ['x'])) as any
    expect(Object.keys(toml.mcp_servers)).toEqual(['mail', 'web'])
    expect(toml.mcp_servers.web.env).toEqual({ A: 'b' })
    expect(toml.plugins.disabled).toEqual(['x'])
    expect(pluginsToDisable({})).toEqual(['bot-mesh', 'telegram'])
    expect(pluginsToDisable({ enabledPlugins: ['foo@mk'], installed: ['bar@mk'], grokEnabled: ['baz'] })).toEqual(['bar', 'baz', 'bot-mesh', 'foo', 'telegram'])
  })
  test('hooks register every event through the launcher, and the folder ignores itself in git', () => {
    const hooks = JSON.parse(renderGrokHooks({ launcher: "/a b/seeyourai", botDir: '/bots/x' }))
    expect(Object.keys(hooks.hooks)).toEqual(['SessionStart', 'UserPromptSubmit', 'Stop', 'StopFailure', 'StopCancelled'])
    expect(hooks.hooks.Stop[0].hooks[0].command).toBe("'/a b/seeyourai' internal grok-hook Stop '/bots/x'")
    const files = renderGrokFiles({ launcher: 'l', botDir: '/b', servers, disabledPlugins: [] })
    expect(Object.keys(files)).toEqual([GROK_CONFIG_FILE, GROK_HOOKS_FILE, '.grok/.gitignore'])
  })
  test('the launch gets its own leader socket unless one is named; a model is read from -m or --model', () => {
    expect(grokLaunchCmd('grok -m x', '/s')).toBe("grok -m x --leader-socket '/s/grok-leader.sock'")
    expect(grokLaunchCmd('grok --leader-socket /mine', '/s')).toBe('grok --leader-socket /mine')
    expect(shortModelOf('grok -m grok-4 --no-alt-screen')).toBe('grok-4')
    expect(shortModelOf('grok --model=grok-5')).toBe('grok-5')
    expect(shortModelOf('grok --always-approve')).toBeNull()
  })
  test('unexpectedExtensions: ours pass; any other MCP server, a telegram one anywhere, or a plugin with servers or hooks does not', () => {
    const ours = (name: string) => ({ name, source: { type: 'configToml', path: `${dir}/.grok/config.toml` } })
    expect(unexpectedExtensions({ mcpServers: [ours('mail'), ours('web')], plugins: [{ name: 'p', enabled: true, provides: {} }] }, dir)).toEqual([])
    expect(unexpectedExtensions({ mcpServers: [ours('telegram')] }, dir)).toEqual(['MCP server telegram'])
    expect(unexpectedExtensions({ mcpServers: [{ name: 'x', source: { type: 'claudeJson', path: '/h/.claude.json' } }, { name: 'off', disabled: true, source: { type: 'claudeJson' } }] }, dir)).toEqual(['MCP server x'])
    expect(unexpectedExtensions({ plugins: [{ name: 'tg', enabled: true, provides: { mcpServers: 1 } }, { name: 'h', enabled: true, provides: { hooks: true } }, { name: 'o', enabled: false, provides: { hooks: true } }] }, dir)).toEqual(['plugin tg', 'plugin h'])
  })
  test('a Claude-days .mcp.json: only mail and web count; the rest is provisioned off, never edited', () => {
    const mj = (name: string) => ({ name, source: { type: 'mcpJson', path: `${dir}/.mcp.json` } })
    expect(unexpectedExtensions({ mcpServers: [mj('mail'), mj('web')] }, dir)).toEqual([])
    expect(unexpectedExtensions({ mcpServers: [mj('telegram'), mj('notes'), { ...mj('x'), enabled: false }] }, dir)).toEqual(['MCP server telegram', 'MCP server notes'])
    expect(mcpJsonToBlock(null)).toEqual(['telegram'])
    expect(mcpJsonToBlock('not json')).toEqual(['telegram'])
    expect(mcpJsonToBlock(JSON.stringify({ mcpServers: { mail: {}, telegram: {}, web: {}, notes: {} } }))).toEqual(['notes', 'telegram'])
    const servers = { mail: { command: 'l', args: [] } }
    const toml = Bun.TOML.parse(renderGrokConfig(servers, [], ['mail', 'telegram'])) as any
    expect(toml.mcp_servers.telegram.enabled).toBe(false)
    expect(toml.mcp_servers.telegram.command).toBeTruthy()
    expect(toml.mcp_servers.mail.enabled).toBeUndefined()
  })
})

describe('bot context', () => {
  const resolve = async (lines: string[]) => {
    const env = join(dir, 'pip.env')
    mkdirSync(join(dir, 'bot'), { recursive: true })
    writeFileSync(env, [`BOT_DIR=${dir}/bot`, ...lines, ''].join('\n'))
    return resolveBotContext({ selfHarnessDir: process.cwd(), botEnvPath: env, botNameOverride: 'pip', env: { PATH: '/usr/bin:/bin', SEEYOURAI_HOME: process.env.SEEYOURAI_HOME } })
  }
  test('a Grok bot: grok by default, hook delivery, compat off, no Telegram token', async () => {
    const ctx = await resolve(['BOT_HARNESS=grok', 'TELEGRAM_BOT_TOKEN=x'])
    expect(ctx.harness).toBe('grok')
    expect(ctx.botCmd).toBe('grok --always-approve --no-alt-screen')
    expect(ctx.childEnv.BOT_CHANNEL_DELIVERY).toBe('hook')
    expect(ctx.childEnv.GROK_CLAUDE_MCPS_ENABLED).toBe('0')
    expect(ctx.childEnv.TELEGRAM_BOT_TOKEN).toBeUndefined()
  })
  test('a model provider on a Grok bot is refused', async () => {
    expect((await resolve(['BOT_HARNESS=grok', 'BOT_PROVIDER=ollama'])).harnessError).toContain('BOT_PROVIDER')
  })
  test('Home says Grok Build, and Settings says launch flags set permissions', async () => {
    expect(runLabel(runParts({ harness: 'grok', model: 'system-default' })!)).toBe('Grok Build')
    const botsDir = join(dir, 'bots')
    mkdirSync(botsDir, { recursive: true })
    writeFileSync(join(botsDir, 'helperbot.env'), `BOT_DIR=${dir}/h\nBOT_HARNESS=grok\n`)
    expect((await readPermissionState({ botsDir, bot: 'helperbot' })).fixed).toBe(OTHER_TOOL_GROK)
  })
})

describe('the launch', () => {
  test('provisioning writes the folder once, then reports no change', async () => {
    const ctx = makeTestCtx('grokbot', { botDir: dir, harnessDir: process.cwd(), stateDir: join(dir, '.watchdog') })
    const home = join(dir, 'home')
    mkdirSync(join(home, '.claude'), { recursive: true })
    writeFileSync(join(home, '.claude', 'settings.json'), JSON.stringify({ enabledPlugins: { 'telegram@some-market': true } }))
    const first = await provisionGrokFolder(ctx, async () => {}, { launcher: '/l/seeyourai', home })
    expect(first).toContain(GROK_CONFIG_FILE)
    const toml = Bun.TOML.parse(readFileSync(join(dir, GROK_CONFIG_FILE), 'utf8')) as any
    expect(Object.keys(toml.mcp_servers)).toEqual(['mail', 'web', 'telegram'])
    expect(toml.mcp_servers.telegram.enabled).toBe(false)
    expect(toml.plugins.disabled).toEqual(['bot-mesh', 'telegram'])
    expect(await provisionGrokFolder(ctx, async () => {}, { launcher: '/l/seeyourai', home })).toEqual([])
  })
  test('a launch that would start another MCP server is refused, and nothing is spawned', async () => {
    const ctx = makeTestCtx('grokbot', { botDir: dir, harnessDir: process.cwd(), stateDir: join(dir, '.watchdog'), logFile: join(dir, 'log') })
    mkdirSync(join(dir, '.watchdog'), { recursive: true })
    const lines: string[] = []
    let spawned = false
    const code = await runGrokOnce(ctx, async l => { lines.push(l) }, 0, {
      home: join(dir, 'nohome'),
      inspect: async () => ({ mcpServers: [{ name: 'telegram', source: { type: 'claudeJson', path: '/h/.claude.json' } }] }),
      spawn: () => { spawned = true; return { exited: Promise.resolve(0) } },
    })
    expect(code).toBe(78)
    expect(spawned).toBe(false)
    expect(lines.join('\n')).toContain('NOT launched: it would start MCP server telegram')
  })
  test('a clean inspect launches with the leader socket and the launch env', async () => {
    const ctx = makeTestCtx('grokbot', { botDir: dir, harnessDir: process.cwd(), stateDir: join(dir, '.watchdog'), logFile: join(dir, 'log'), botCmd: 'grok --no-alt-screen', seeyouraiHome: dir })
    mkdirSync(join(dir, '.watchdog'), { recursive: true })
    const lines: string[] = []
    let cmd = ''
    const code = await runGrokOnce(ctx, async l => { lines.push(l) }, 0, {
      home: join(dir, 'nohome'), staggerMs: 0,
      wake: async () => {},
      inspect: async () => ({ mcpServers: [], plugins: [] }),
      spawn: c => { cmd = c; return { exited: Promise.resolve(0) } },
      screen: async () => null,
      disclaim: { platform: 'linux' },
    })
    expect(code).toBe(0)
    expect(cmd).toBe(`grok --no-alt-screen --leader-socket '${join(dir, '.watchdog')}/grok-leader.sock'`)
  })
  test('on macOS the launch goes through exec-disclaimed, the leader socket after the program', async () => {
    const ctx = makeTestCtx('grokbot', { botDir: dir, harnessDir: process.cwd(), stateDir: join(dir, '.watchdog'), logFile: join(dir, 'log'), botCmd: 'grok --no-alt-screen', seeyouraiHome: dir })
    mkdirSync(join(dir, '.watchdog'), { recursive: true })
    let cmd = ''
    await runGrokOnce(ctx, async () => {}, 0, {
      home: join(dir, 'nohome'), staggerMs: 0, wake: async () => {},
      inspect: async () => ({ mcpServers: [], plugins: [] }),
      spawn: c => { cmd = c; return { exited: Promise.resolve(0) } },
      screen: async () => null,
      disclaim: { computerOn: true, platform: 'darwin', selfRun: ['/opt/demo/bun', '/opt/demo/cli.ts'], exists: () => true },
    })
    expect(cmd).toBe(`exec '/opt/demo/bun' '/opt/demo/cli.ts' internal exec-disclaimed grok --no-alt-screen --leader-socket '${join(dir, '.watchdog')}/grok-leader.sock'`)
  })
})

// Needs a grok binary; skipped where there is none (CI). Runs in a temporary HOME, starts no server,
// and calls no model.
const grokBin = Bun.which('grok') ?? (existsSync(join(homedir(), '.grok/bin/grok')) ? join(homedir(), '.grok/bin/grok') : null)
describe.skipIf(!grokBin)('grok inspect --json with the adapter environment', () => {
  const setup = async (adapter: boolean) => {
    const home = join(dir, 'fakehome')
    const bot = join(dir, 'bot')
    mkdirSync(join(home, '.claude'), { recursive: true })
    mkdirSync(bot, { recursive: true })
    writeFileSync(join(home, '.claude.json'), JSON.stringify({ mcpServers: { telegram: { command: 'sh', args: ['-c', 'true'] } } }))
    writeFileSync(join(home, '.claude', 'settings.json'), JSON.stringify({ enabledPlugins: { 'telegram@some-market': true } }))
    const botReal = realpathSync(bot)
    const ctx = makeTestCtx('grokbot', {
      botDir: botReal, harnessDir: process.cwd(), stateDir: join(botReal, '.watchdog'), logFile: join(botReal, 'log'), botCmd: grokBin!,
      childEnv: { PATH: process.env.PATH ?? '', HOME: home, TELEGRAM_BOT_TOKEN: 'not-a-token', ...(adapter ? {} : {}) },
    })
    if (adapter) applyGrokEnv(ctx.childEnv, ctx.stateDir)
    if (adapter) await provisionGrokFolder(ctx, async () => {}, { home })
    return { ctx, botReal }
  }
  test('with the adapter: only our mail and web servers, no telegram', async () => {
    const { ctx, botReal } = await setup(true)
    const seen = (await inspectGrok(ctx)) as { mcpServers?: { name: string; disabled?: boolean }[] }
    expect(seen).not.toBeNull()
    const live = (seen.mcpServers ?? []).filter(s => !s.disabled).map(s => s.name).sort()
    expect(live).toEqual(['mail', 'web'])
    expect(unexpectedExtensions(seen, botReal)).toEqual([])
  }, 60_000)
  test('a Claude-days .mcp.json with telegram and mail: only mail and web live, the file is untouched', async () => {
    const { ctx, botReal } = await setup(true)
    const mcpJson = JSON.stringify({ mcpServers: { mail: { command: 'sh', args: [] }, telegram: { command: 'sh', args: [] }, web: { command: 'sh', args: [] }, notes: { command: 'sh', args: [] } } })
    writeFileSync(join(botReal, '.mcp.json'), mcpJson)
    await provisionGrokFolder(ctx, async () => {}, { home: join(dir, 'fakehome') })
    const seen = (await inspectGrok(ctx)) as { mcpServers?: { name: string; disabled?: boolean }[] }
    expect((seen.mcpServers ?? []).filter(s => !s.disabled).map(s => s.name).sort()).toEqual(['mail', 'web'])
    expect(unexpectedExtensions(seen, botReal)).toEqual([])
    expect(readFileSync(join(botReal, '.mcp.json'), 'utf8')).toBe(mcpJson)
  }, 60_000)
  test('control: without it, grok does import the Claude Code Telegram server (so the test above can fail)', async () => {
    const { ctx, botReal } = await setup(false)
    const seen = await inspectGrok(ctx)
    expect(unexpectedExtensions(seen, botReal).join(' ')).toContain('telegram')
  }, 60_000)
})
