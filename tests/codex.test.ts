// A bot on OpenAI Codex CLI (BOT_HARNESS=codex): install detection, launch command,
// hooks & notify idle signal, message delivery, folder provisioning, and fake-codex execution.
// Uses injected clocks and a fake `codex` binary in a temp dir; never sleeps or calls a model.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { harnessOf } from '../src/lib/harness/harness.ts'
import {
  applyCodexEnv, CODEX_CONFIG_FILE, CODEX_HOOKS_FILE, CODEX_SCREEN_SAYS, CODEX_SKILLS_DIR, CODEX_STATE,
  codexModelOf, codexScreenOf, decideCodexHook, decideCodexNotify, renderCodexConfig, renderCodexFiles,
} from '../src/lib/harness/codex.ts'
import { readPending } from '../src/commands/agy-hook.ts'
import { runCodexHook, runCodexNotify } from '../src/commands/codex-hook.ts'
import { provisionCodexFolder, runCodexOnce } from '../src/commands/codex-watchdog.ts'
import { dropForAgent } from '../channels/agent-inbox.ts'
import { AGENT_INBOX, parseAgyState, START_LINE, WAKE_LINE } from '../src/lib/harness/antigravity.ts'
import { resolveBotContext } from '../src/lib/bot/config.ts'
import { runParts } from '../src/ui/run-label.ts'
import { OTHER_TOOL_CODEX, readPermissionState } from '../src/commands/bot-permissions.ts'
import { insightRoutes } from '../src/commands/insight-routes.ts'
import { codexLimits, parseCodexLimits } from '../src/lib/harness/codex-limits.ts'
import { codexEffortOf, createCodexModelCache, withCodexEffort } from '../src/lib/harness/codex-models.ts'
import { CODEX_CATALOG, CODEX_STARTUP_SCREENS, CODEX_USAGE, writeFakeCodex } from './fake-codex.ts'
import { shellQuote } from '../src/lib/system/tmux-attach.ts'
import { readHarnessState } from '../src/commands/bot-harness.ts'
import { makeTestCtx } from './fixtures/test-ctx.ts'
import { mkdtempSync } from './tmp'

let dir: string
beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'syai-codex-')))
})
afterEach(() => Bun.spawnSync(['rm', '-rf', dir]))

const msg = (name: string, content: string) => ({ name, source: 'web', content, meta: {} })
const servers = { mail: { command: 'bun', args: ['mail.ts'] }, web: { command: 'bun', args: ['web.ts'], env: { A: 'b' } } }

describe('harnessOf', () => {
  test('codex and openai-codex pick Codex, with its default command', () => {
    expect(harnessOf({ BOT_HARNESS: 'codex' }).harness.kind).toBe('codex')
    expect(harnessOf({ BOT_HARNESS: ' OpenAI-Codex ' }).harness.defaultCmd).toBe('codex --dangerously-bypass-approvals-and-sandbox --no-alt-screen')
  })
})

describe('install detection', () => {
  test('detects fake codex on PATH and reports missing when absent', async () => {
    const binDir = join(dir, 'bin')
    mkdirSync(binDir, { recursive: true })
    const fakeCodex = join(binDir, 'codex')
    writeFileSync(fakeCodex, '#!/bin/sh\nexit 0\n')
    chmodSync(fakeCodex, 0o755)

    const found = await readHarnessState('', {
      which: b => Bun.which(b, { PATH: binDir }),
      ollama: async () => false,
    })
    expect(found.harnesses.find(h => h.id === 'codex')).toMatchObject({ id: 'codex', label: 'Codex', available: true })

    const missing = await readHarnessState('', {
      which: () => null,
      ollama: async () => false,
    })
    expect(missing.harnesses.find(h => h.id === 'codex')).toMatchObject({
      id: 'codex',
      available: false,
      reason: 'Codex is not installed on this computer.',
    })
  })
})

describe('decideCodexHook & decideCodexNotify', () => {
  test('Stop with a message waiting blocks the stop with it as reason, once, and says busy', () => {
    const a = decideCodexHook('Stop', { model: 'gpt-5.4', 'thread-id': 't1' }, [msg('1.json', 'hi')], 9)
    expect(a.out).toEqual({ decision: 'block', reason: '<channel source="web">\nhi\n</channel>' })
    expect(a.state).toEqual({ state: 'busy', at: 9, model: 'gpt-5.4', conversationId: 't1' })
    expect(a.take).toEqual(['1.json'])
  })

  test('Stop empty is idle; UserPromptSubmit is busy; SessionStart and SessionEnd are idle', () => {
    expect(decideCodexHook('Stop', {}, [], 1)).toEqual({ out: {}, state: { state: 'idle', at: 1 }, take: [] })
    expect(decideCodexHook('UserPromptSubmit', {}, [msg('1.json', 'x')], 2).take).toEqual([])
    expect(decideCodexHook('UserPromptSubmit', {}, [], 2).state?.state).toBe('busy')
    expect(decideCodexHook('SessionStart', {}, [], 3).state?.state).toBe('idle')
    expect(decideCodexHook('SessionEnd', {}, [], 4).state?.state).toBe('idle')
    expect(decideCodexHook('Other', {}, [], 5)).toEqual({ out: {}, take: [] })
  })

  test('notify records idle on agent-turn-complete and ignores other event types', () => {
    expect(decideCodexNotify({ type: 'agent-turn-complete', 'thread-id': 'th-1', model: 'gpt-5.4' }, 42)).toEqual({
      state: 'idle',
      at: 42,
      conversationId: 'th-1',
      model: 'gpt-5.4',
    })
    expect(decideCodexNotify({ type: 'other-event' }, 42)).toBeUndefined()
  })
})

describe('runCodexHook & runCodexNotify', () => {
  test('hands web chat and mail over once via Stop and records idle via notify', () => {
    const inbox = join(dir, '.watchdog', AGENT_INBOX)
    dropForAgent(inbox, 'web', { content: 'ping', meta: { thread: 't' } }, 10)
    dropForAgent(inbox, 'mail', { content: 'demo mail', meta: { from: 'gardenbot' } }, 11)
    const out = JSON.parse(runCodexHook('Stop', dir, '{"model":"gpt-5.4"}', 100))
    expect(out.decision).toBe('block')
    expect(out.reason).toContain('ping')
    expect(out.reason).toContain('demo mail')
    expect(readPending(inbox)).toEqual([])

    expect(runCodexNotify(dir, JSON.stringify({ type: 'agent-turn-complete', 'thread-id': 'th-9' }), 200)).toBe(true)
    expect(parseAgyState(readFileSync(join(dir, '.watchdog', CODEX_STATE), 'utf8'))).toEqual({
      state: 'idle',
      at: 200,
      conversationId: 'th-9',
    })

    expect(runCodexNotify(dir, 'not-json', 300)).toBe(false)
    expect(runCodexHook('Mystery', dir, '', 300)).toBe('{}')
  })
})

describe('its own screens', () => {
  test('trust and sign-in are seen; normal prompt is not', () => {
    expect(codexScreenOf('Do you trust the contents of this directory?\n 1. Yes')).toBe('trust')
    expect(codexScreenOf('Sign in with ChatGPT to continue')).toBe('login')
    expect(codexScreenOf('› Ask Codex anything')).toBeNull()
  })
})

describe('environment and config files', () => {
  test('applyCodexEnv sets hook delivery and strips Telegram', () => {
    const env: Record<string, string> = { TELEGRAM_BOT_TOKEN: 't', TELEGRAM_CHAT_ID: '1', TELEGRAM_STATE_DIR: '/real' }
    applyCodexEnv(env, '/s')
    expect(env.BOT_CHANNEL_DELIVERY).toBe('hook')
    expect(env.BOT_AGENT_INBOX).toBe('/s/agent-inbox')
    expect(env.TELEGRAM_BOT_TOKEN).toBeUndefined()
    expect(env.TELEGRAM_CHAT_ID).toBeUndefined()
    expect(env.TELEGRAM_STATE_DIR).toBe('/s/no-telegram')
  })

  test('renderCodexConfig writes notify and MCP servers in valid TOML', () => {
    const toml = Bun.TOML.parse(renderCodexConfig({ launcher: '/bin/seeyourai', botDir: '/bot', servers })) as any
    expect(toml.notify).toEqual(['/bin/seeyourai', 'internal', 'codex-notify', '/bot'])
    expect(toml.mcp_servers.mail.command).toBe('bun')
    expect(toml.mcp_servers.web.env).toEqual({ A: 'b' })
  })

  test('renderCodexFiles produces config.toml, hooks.json, and .gitignore', () => {
    const files = renderCodexFiles({ launcher: '/bin/seeyourai', botDir: '/bot', servers })
    expect(Object.keys(files).sort()).toEqual([`${CODEX_CONFIG_FILE}`, `${CODEX_HOOKS_FILE}`, '.codex/.gitignore'].sort())
    const hooks = JSON.parse(files[CODEX_HOOKS_FILE]!)
    expect(Object.keys(hooks.hooks)).toEqual(['SessionStart', 'UserPromptSubmit', 'Stop', 'SessionEnd'])
  })

  test('provisionCodexFolder writes .codex/, skills, and links AGENTS.md -> CLAUDE.md when needed', async () => {
    const botDir = join(dir, 'bot')
    const home = join(dir, 'home')
    mkdirSync(botDir, { recursive: true })
    mkdirSync(home, { recursive: true })
    writeFileSync(join(botDir, 'CLAUDE.md'), '# Helper\n')
    const ctx = await makeTestCtx('helperbot', { botDir, seeyouraiHome: home, harnessDir: process.cwd(), stateDir: join(botDir, '.watchdog'), logFile: join(botDir, '.watchdog', 'harness.log'), botName: 'helperbot' })
    const logs: string[] = []
    const changed = await provisionCodexFolder(ctx, async m => { logs.push(m) }, { launcher: '/bin/seeyourai' })
    expect(changed).toContain(CODEX_CONFIG_FILE)
    expect(changed).toContain(CODEX_HOOKS_FILE)
    expect(existsSync(join(botDir, CODEX_SKILLS_DIR, 'seeyourai', 'SKILL.md'))).toBe(true)
    expect(lstatSync(join(botDir, 'AGENTS.md')).isSymbolicLink()).toBe(true)
    expect(readlinkSync(join(botDir, 'AGENTS.md'))).toBe('CLAUDE.md')
  })
})

describe('launch, delivery, and idle signal with fake codex', () => {
  test('resolveBotContext sets Codex defaultCmd and hook delivery env', async () => {
    const botDir = join(dir, 'bot')
    const home = join(dir, 'home')
    mkdirSync(join(home, 'bots'), { recursive: true })
    mkdirSync(botDir, { recursive: true })
    const envPath = join(home, 'bots', 'helperbot.env')
    writeFileSync(envPath, `BOT_DIR=${botDir}\nBOT_HARNESS=codex\n`)
    const ctx = await resolveBotContext({
      selfHarnessDir: process.cwd(),
      botEnvPath: envPath,
      env: { ...process.env, SEEYOURAI_HOME: home },
    })
    expect(ctx.harness).toBe('codex')
    expect(ctx.botCmd).toBe('codex --dangerously-bypass-approvals-and-sandbox --no-alt-screen')
    expect(ctx.childEnv.BOT_CHANNEL_DELIVERY).toBe('hook')
  })

  test('runCodexOnce passes a single initial prompt and preserves flags and cwd', async () => {
    const botDir = join(dir, 'demo project')
    mkdirSync(botDir)
    const bin = writeFakeCodex(join(dir, 'demo bin'))
    const launchLog = join(dir, 'codex-launch.json')
    const botCmd = `${shellQuote(bin)} --no-alt-screen -m demo-mini -c 'demo="with spaces"' --oss`
    const stateDir = join(botDir, '.watchdog')
    const ctx = makeTestCtx('helperbot', {
      botDir, stateDir, botCmd, harnessDir: process.cwd(), logFile: join(stateDir, 'harness.log'),
      childEnv: { DEMO_CODEX_LAUNCH_LOG: launchLog },
    })
    const typed: string[] = []
    const code = await runCodexOnce(ctx, async () => {}, 0, {
      now: () => 1000,
      sleep: async () => {},
      wake: async line => { typed.push(line) },
      paneNow: async () => '› Ask Codex anything',
      screen: async () => null,
    })
    expect(code).toBe(0)
    expect(typed).toEqual([])
    expect(JSON.parse(readFileSync(launchLog, 'utf8'))).toEqual({
      cwd: botDir,
      args: ['--no-alt-screen', '-m', 'demo-mini', '-c', 'demo="with spaces"', '--oss', START_LINE],
    })
    expect(ctx.botCmd).toBe(botCmd)
  })

  test('runCodexOnce still wakes on idle + inbox message', async () => {
    const botDir = join(dir, 'bot')
    const home = join(dir, 'home')
    mkdirSync(botDir, { recursive: true })
    mkdirSync(home, { recursive: true })

    const ctx = await makeTestCtx('helperbot', {
      botDir,
      seeyouraiHome: home,
      harnessDir: process.cwd(),
      stateDir: join(botDir, '.watchdog'),
      logFile: join(botDir, '.watchdog', 'harness.log'),
      botName: 'helperbot',
      botCmd: 'codex --dangerously-bypass-approvals-and-sandbox --no-alt-screen -m gpt-5.4',
    })
    const inbox = join(ctx.stateDir, AGENT_INBOX)
    dropForAgent(inbox, 'web', { content: 'hello codex', meta: {} })
    // Simulate notify having recorded idle right after launch.
    runCodexNotify(botDir, JSON.stringify({ type: 'agent-turn-complete', 'thread-id': 'th-1' }), 1000)

    const woken: string[] = []
    let finish!: (code: number) => void
    const exited = new Promise<number>(resolve => { finish = resolve })
    let polls = 0
    const logs: string[] = []
    const code = await runCodexOnce(ctx, async m => { logs.push(m) }, 0, {
      now: () => 1000,
      sleep: async () => {
        if (++polls === 2) finish(0)
      },
      wake: async line => { woken.push(line) },
      spawn: () => ({ exited }),
      screen: async () => null,
      paneNow: async () => null,
    })
    expect(code).toBe(0)
    expect(woken).toEqual([WAKE_LINE])
    expect(codexModelOf(ctx.botCmd)).toBe('gpt-5.4')
    expect(logs.some(l => l.includes('launching (Codex, experimental)'))).toBe(true)
  })
})

describe('UI labels and permissions', () => {
  test('runParts formats Codex label and permissions reports OTHER_TOOL_CODEX', async () => {
    expect(runParts({ harness: 'codex', observedModel: 'gpt-5.4' })).toEqual({ provider: 'Codex', model: 'gpt-5.4', effort: '' })
    const botsDir = join(dir, 'bots')
    mkdirSync(botsDir, { recursive: true })
    writeFileSync(join(botsDir, 'helperbot.env'), 'BOT_HARNESS=codex\n')
    const p = await readPermissionState({ botsDir, bot: 'helperbot', home: dir })
    expect(p.fixed).toBe(OTHER_TOOL_CODEX)
  })
})

test.each([
  ['normal prompt', '› Ask Codex anything'],
  ...Object.entries(CODEX_STARTUP_SCREENS),
] as const)('never types into Codex at startup on %s', async (kind, pane) => {
  const ownScreen = kind === 'normal prompt' ? null : kind as keyof typeof CODEX_STARTUP_SCREENS
  expect(codexScreenOf(pane)).toBe(ownScreen)
  const botDir = join(dir, 'bot')
  const stateDir = join(botDir, '.watchdog')
  mkdirSync(stateDir, { recursive: true })
  const ctx = await makeTestCtx('helperbot', { botDir, stateDir, logFile: join(stateDir, 'watchdog.log'), seeyouraiHome: dir, harnessDir: process.cwd() })
  dropForAgent(join(stateDir, AGENT_INBOX), 'web', { content: 'hello codex', meta: {} })
  let now = 1000
  let polls = 0
  const typed: string[] = []
  let waitingBeforeHook = false
  let finish!: (code: number) => void
  const exited = new Promise<number>(resolve => { finish = resolve })
  await runCodexOnce(ctx, async () => {}, 0, {
    now: () => now,
    sleep: async ms => {
      now += ms
      if (++polls === 8 && ownScreen) {
        waitingBeforeHook = existsSync(ctx.logFile) && readFileSync(ctx.logFile, 'utf8').includes(CODEX_SCREEN_SAYS[ownScreen])
        // A pending message is eligible for a wake as soon as a hook reports idle.
        runCodexNotify(botDir, JSON.stringify({ type: 'agent-turn-complete' }), now)
      }
      if (polls === 10) finish(0)
    },
    spawn: () => ({ exited }),
    wake: async line => { typed.push(line) },
    paneNow: async () => pane,
    screen: async () => null,
  })
  expect(typed).toEqual([])
  if (ownScreen) {
    expect(waitingBeforeHook).toBe(true)
    const logs = readFileSync(ctx.logFile, 'utf8').split('\n')
    const waiting = logs.filter(line => line.includes(CODEX_SCREEN_SAYS[ownScreen]))
    expect(waiting).toHaveLength(1)
    expect(waiting[0]).toContain('until the owner does')
  }
})

test('Codex model route lists visible models and saves or clears their reasoning override', async () => {
  const botDir = join(dir, 'helperbot')
  const botsDir = join(dir, 'bots')
  const envFile = join(botsDir, 'helperbot.env')
  mkdirSync(botDir)
  mkdirSync(botsDir)
  writeFileSync(envFile, `BOT_DIR=${botDir}
BOT_HARNESS=codex
BOT_CMD=codex -c unrelated=true --config 'model_reasoning_effort="high"'
`)
  const codexModels = createCodexModelCache(async () => JSON.stringify(CODEX_CATALOG), () => 0)
  const call = async (query: string, body?: object) => {
    const url = new URL(`http://127.0.0.1/api/bot/helperbot/model${query}`)
    const req = new Request(url.href, body ? { method: 'POST', body: JSON.stringify(body) } : {})
    return (await insightRoutes(req, url, { access: 'full' }, {
      botsDir, seeyouraiHome: dir, hasSession: async () => false, remote: {} as never, codexModels,
    }))!
  }
  const list = [{ id: 'demo-mini', label: 'Demo Mini', efforts: ['low', 'medium'] }]
  expect(await (await call('?choices=1')).json()).toMatchObject({ choices: { models: list }, effort: { level: 'high' } })
  expect(await (await call('?choices=1&harness=codex')).json()).toMatchObject({ choices: { models: list } })
  expect((await call('', { model: 'demo-mini', effort: 'bad-value' })).status).toBe(400)
  expect((await call('', { model: 'demo-mini', effort: 'low' })).status).toBe(200)
  expect(readFileSync(envFile, 'utf8')).toContain('codex -m demo-mini -c unrelated=true -c model_reasoning_effort=low')
  expect((await call('', { model: '', effort: '' })).status).toBe(200)
  expect(readFileSync(envFile, 'utf8')).not.toContain('model_reasoning_effort')
  expect(readFileSync(envFile, 'utf8')).toContain('codex -c unrelated=true')
  expect(codexEffortOf(withCodexEffort('codex --config=model_reasoning_effort=high -c color=true', 'low'))).toBe('low')
})

test('Codex quota reads use the app-server handshake and cache for 60 seconds, with stale fallback', async () => {
  const bin = writeFakeCodex(join(dir, 'bin'))
  let now = 1_799_999_900_000
  const opts = { bin, home: dir, now: () => now, env: { PATH: '/bin:/usr/bin' } }
  expect(await codexLimits(opts)).toMatchObject({
    ok: true, source: 'live', limits: [
      { windowLabel: '5-hour', pct: 17, remainingPct: 83, resetsAt: new Date(1_800_000_000_000).toISOString() },
      { windowLabel: '7-day', pct: 41, remainingPct: 59 },
    ],
  })
  now += 59_000
  const signedOut = { ...opts, env: { ...opts.env, DEMO_CODEX_SIGNED_OUT: '1' } }
  expect(await codexLimits(signedOut)).toMatchObject({ ok: true, source: 'cache', stale: false, ageSeconds: 59 })
  now += 1000
  expect(await codexLimits(signedOut)).toMatchObject({ ok: true, source: 'cache', stale: true, ageSeconds: 60 })
  expect(await codexLimits({ ...signedOut, home: join(dir, 'empty') })).toMatchObject({ ok: false, installed: true, unavailable: true })
  expect(parseCodexLimits(JSON.stringify({
    rateLimitsByLimitId: { codex: { primary: CODEX_USAGE.rateLimits.secondary, secondary: null } },
  }))).toMatchObject({ ok: true, limits: [{ windowLabel: '7-day' }] })
})
