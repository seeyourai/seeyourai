// A bot on OpenAI Codex CLI (BOT_HARNESS=codex): install detection, launch command,
// hooks & notify idle signal, message delivery, folder provisioning, and fake-codex execution.
// Uses injected clocks and a fake `codex` binary in a temp dir; never sleeps or calls a model.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { harnessOf } from '../src/lib/harness/harness.ts'
import {
  applyCodexEnv, CODEX_CONFIG_FILE, CODEX_HOOKS_FILE, CODEX_SKILLS_DIR, CODEX_STATE,
  codexModelOf, codexScreenOf, decideCodexHook, decideCodexNotify, renderCodexConfig, renderCodexFiles,
} from '../src/lib/harness/codex.ts'
import { readPending } from '../src/commands/agy-hook.ts'
import { runCodexHook, runCodexNotify } from '../src/commands/codex-hook.ts'
import { provisionCodexFolder, runCodexOnce } from '../src/commands/codex-watchdog.ts'
import { dropForAgent } from '../channels/agent-inbox.ts'
import { AGENT_INBOX, parseAgyState, WAKE_LINE } from '../src/lib/harness/antigravity.ts'
import { resolveBotContext } from '../src/lib/bot/config.ts'
import { runParts } from '../src/ui/run-label.ts'
import { OTHER_TOOL_CODEX, readPermissionState } from '../src/commands/bot-permissions.ts'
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
  test('hands a message over once via Stop and records idle via notify', () => {
    const inbox = join(dir, '.watchdog', AGENT_INBOX)
    dropForAgent(inbox, 'web', { content: 'ping', meta: { thread: 't' } })
    const out = JSON.parse(runCodexHook('Stop', dir, '{"model":"gpt-5.4"}', 100))
    expect(out.decision).toBe('block')
    expect(out.reason).toContain('ping')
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

  test('runCodexOnce launches fake codex, wakes on idle + inbox message, and exits cleanly', async () => {
    const botDir = join(dir, 'bot')
    const home = join(dir, 'home')
    const binDir = join(dir, 'bin')
    mkdirSync(botDir, { recursive: true })
    mkdirSync(home, { recursive: true })
    mkdirSync(binDir, { recursive: true })
    const argsLog = join(dir, 'codex-args.txt')
    writeFileSync(join(binDir, 'codex'), `#!/bin/sh\necho "$@" > "${argsLog}"\nexit 0\n`)
    chmodSync(join(binDir, 'codex'), 0o755)

    const ctx = await makeTestCtx('helperbot', {
      botDir,
      seeyouraiHome: home,
      harnessDir: process.cwd(),
      stateDir: join(botDir, '.watchdog'),
      logFile: join(botDir, '.watchdog', 'harness.log'),
      botName: 'helperbot',
      botCmd: `${join(binDir, 'codex')} --dangerously-bypass-approvals-and-sandbox --no-alt-screen -m gpt-5.4`,
    })
    const inbox = join(ctx.stateDir, AGENT_INBOX)
    dropForAgent(inbox, 'web', { content: 'hello codex', meta: {} })
    // Simulate notify having recorded idle right after launch.
    runCodexNotify(botDir, JSON.stringify({ type: 'agent-turn-complete', 'thread-id': 'th-1' }), Date.now() + 5000)

    const woken: string[] = []
    let release!: () => void
    const hold = new Promise<void>(r => (release = r))
    const logs: string[] = []
    const code = await runCodexOnce(ctx, async m => { logs.push(m) }, 0, {
      staggerMs: 0,
      pollMs: 1,
      sleep: () => new Promise(r => queueMicrotask(r)),
      wake: async line => {
        woken.push(line)
        release()
      },
      spawn: () => ({ exited: hold.then(() => 0) }),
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
