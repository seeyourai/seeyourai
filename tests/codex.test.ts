// A bot on OpenAI Codex CLI (BOT_HARNESS=codex): install detection, launch command,
// hooks & notify idle signal, message delivery, folder provisioning, and fake-codex execution.
// Uses injected clocks and a fake `codex` binary in a temp dir; never sleeps or calls a model.
import { AGENT_INBOX, readPending } from '../src/harness/shared/agent-inbox.ts'
import { BUSY_BELIEVED_MS, parseTurnState } from '../src/harness/shared/turn-state.ts'
import { START_LINE, WAKE_LINE } from '../src/harness/shared/wake.ts'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { harnessOf } from '../src/harness/which.ts'
import { applyCodexEnv, CODEX_CONFIG_FILE, CODEX_HOOKS_FILE, CODEX_SCREEN_SAYS, CODEX_SKILLS_DIR, CODEX_STATE, codexInputBox, codexScreenOf, decideCodexHook, decideCodexNotify, renderCodexConfig, renderCodexFiles } from '../src/harness/codex/program.ts'
import { runCodexHook, runCodexNotify } from '../src/harness/codex/hook.ts'
import { provisionCodexFolder, runCodexOnce } from '../src/harness/codex/run.ts'
import { dropForAgent } from '../channels/agent-inbox.ts'
import { resolveBotContext } from '../src/agents/config.ts'
import { runParts } from '../src/ui/run-label.ts'
import { OTHER_TOOL_CODEX, readPermissionState } from '../src/agent-settings/permissions.ts'
import { insightRoutes } from '../src/commands/insight-routes.ts'
import { codexLimits, parseCodexLimits } from '../src/plan/codex-limits.ts'
import { codexEffortOf, createCodexModelCache, withCodexEffort } from '../src/harness/codex/models.ts'
import { CODEX_CATALOG, CODEX_STARTUP_SCREENS, CODEX_USAGE, writeFakeCodex } from './fake-codex.ts'
import { shellQuote } from '../src/lib/system/tmux-attach.ts'
import { readHarnessState } from '../src/agent-settings/runs-on.ts'
import { makeTestCtx } from './fixtures/test-ctx.ts'
import { mkdtempSync } from './tmp'
import { startChannelServer } from './channel-server.ts'
import { tryMachineLock } from '../src/lib/core/machine-lock.ts'
import { shortModelOf } from '../src/harness/shared/model-choices.ts'

let dir: string
beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'syai-codex-')))
})
afterEach(() => Bun.spawnSync(['rm', '-rf', dir]))

const msg = (name: string, content: string) => ({ name, source: 'web', content, meta: {} })
const servers = { mail: { command: 'bun', args: ['mail.ts'] }, web: { command: 'bun', args: ['web.ts'], env: { A: 'b' } } }
const idleComposer = '\x1b[1m›\x1b[0m \x1b[2mAsk Codex to do anything\x1b[0m\n\n  ? for shortcuts'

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

  test('tracks startup, prompt submission, completion, interruption and session end', () => {
    expect(decideCodexHook('Stop', {}, [], 1)).toEqual({ out: {}, state: { state: 'idle', at: 1 }, take: [] })
    expect(decideCodexHook('UserPromptSubmit', {}, [msg('1.json', 'x')], 2).take).toEqual([])
    expect(decideCodexHook('UserPromptSubmit', {}, [], 2).state?.state).toBe('busy')
    expect(decideCodexHook('SessionStart', {}, [], 3).state?.state).toBe('busy')
    expect(decideCodexHook('SessionStart', { source: 'compact' }, [], 3).state?.state).toBe('busy')
    expect(decideCodexHook('SessionEnd', {}, [], 4).state?.state).toBe('idle')
    expect(decideCodexHook('Interrupt', {}, [], 5).state?.state).toBe('idle')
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
    expect(parseTurnState(readFileSync(join(dir, '.watchdog', CODEX_STATE), 'utf8'))).toEqual({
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

  test('recognizes the empty composer, an operator draft, and busy or dialog screens', () => {
    expect(codexInputBox(idleComposer).state).toBe('ready')
    expect(codexInputBox(idleComposer.replace('\x1b[2mAsk Codex to do anything', 'My unsent draft')).state).toBe('draft')
    expect(codexInputBox(`• Working (4s • esc to interrupt)\n\n${idleComposer}`).state).toBe('absent')
    expect(codexInputBox(`${idleComposer}\n› 1. Yes\nEnter to confirm`).state).toBe('absent')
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
    expect(Object.keys(hooks.hooks)).toEqual(['SessionStart', 'UserPromptSubmit', 'Stop', 'Interrupt', 'SessionEnd'])
  })

  test('the brain is an MCP server of the agent itself, with the claims handed on; a locked-down agent gets none, and it goes when it is locked down later', async () => {
    const botDir = join(dir, 'bot'), home = join(dir, 'home')
    mkdirSync(botDir, { recursive: true })
    writeFileSync(join(botDir, 'AGENTS.md'), '# Helper\n')
    const brainOf = () => (Bun.TOML.parse(readFileSync(join(botDir, CODEX_CONFIG_FILE), 'utf8')) as any).mcp_servers['seeyourai-brain']
    const ctx = makeTestCtx('helperbot', { botDir, seeyouraiHome: home, harnessDir: process.cwd(), stateDir: join(botDir, '.watchdog') })
    await provisionCodexFolder(ctx, async () => {}, { launcher: '/bin/seeyourai' })
    expect(brainOf()).toEqual({
      command: '/bin/seeyourai', args: ['internal', 'brain-mcp'],
      env: { BOT_NAME: 'helperbot', SEEYOURAI_HOME: home, BOT_RESTRICTED: '0' }, env_vars: ['SEEYOURAI_JOB', 'SEEYOURAI_INSTANCE'],
    })
    await provisionCodexFolder({ ...ctx, restricted: true }, async () => {}, { launcher: '/bin/seeyourai' })
    expect(brainOf()).toBeUndefined()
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
    // The link is made, then replaced by a generated copy of CLAUDE.md with the managed rules block (lib/bot/managed-rules.ts).
    expect(lstatSync(join(botDir, 'AGENTS.md')).isSymbolicLink()).toBe(false)
    expect(readFileSync(join(botDir, 'AGENTS.md'), 'utf8')).toContain("Never change applications without the owner's yes")
    expect(readFileSync(join(botDir, 'CLAUDE.md'), 'utf8')).toBe('# Helper\n')
  })
})

describe('launch, delivery, and idle signal with fake codex', () => {
  test('generated servers drain the correct mailbox and web thread and route replies', async () => {
    const botDir = join(dir, 'agent')
    const home = join(dir, 'home')
    const mailDir = join(dir, 'mail')
    const stateDir = join(botDir, '.watchdog')
    const inbox = join(stateDir, AGENT_INBOX)
    mkdirSync(stateDir, { recursive: true })
    writeFileSync(inbox, '') // Simulate an unavailable handoff spool until both channels have tried.
    const ctx = makeTestCtx('helperbot', {
      botDir, stateDir, botMailDir: mailDir, seeyouraiHome: home, harnessDir: process.cwd(),
      childEnv: { SEEYOURAI_PORT: '4321', BOT_MAIL_HOST: 'demo-host', BOT_MAIL_PAIR_MAX: '1' },
    })
    await provisionCodexFolder(ctx, async () => {})
    const config = Bun.TOML.parse(readFileSync(join(botDir, CODEX_CONFIG_FILE), 'utf8')) as {
      mcp_servers: Record<string, { args: string[]; env: Record<string, string> }>
    }
    const start = (name: string) => {
      const spec = config.mcp_servers[name]!
      expect(spec.args).toEqual(['--no-env-file', `--config=${join(process.cwd(), 'bunfig.toml')}`, join(process.cwd(), 'channels', name, 'server.ts')])
      return startChannelServer(`channels/${name}/server.ts`, spec.env)
    }
    const mail = start('mail')
    const web = start('web')
    const peer = startChannelServer('channels/mail/server.ts', { BOT_NAME: 'gardenbot', BOT_MAIL_DIR: mailDir, SEEYOURAI_HOME: home })
    const call = (server: typeof mail, name: string, args: object) => server.call('tools/call', { name, arguments: args })
    try {
      expect(config.mcp_servers.mail!.env).toMatchObject({ SEEYOURAI_PORT: '4321', BOT_MAIL_HOST: 'demo-host' })
      await Promise.all([mail.initialize(), web.initialize(), peer.handshake()])
      await mail.logged('mail: up as "helperbot"')
      await web.logged('web channel: up as "helperbot"')
      const sent = await call(peer, 'send_mail', { to: 'helperbot', subject: 'Garden update', body: 'When do we water?', conversation_id: 'garden-thread' })
      expect(sent.content[0].text).toContain('delivered into a live session')
      const mailInbox = join(mailDir, 'helperbot', 'inbox')
      const queued = readdirSync(mailInbox)
      expect(queued).toHaveLength(1)
      const { id } = JSON.parse(readFileSync(join(mailInbox, queued[0]!), 'utf8'))
      const thread = join(home, 'channels', 'helperbot', 'web', 'threads', 'garden.jsonl')
      writeFileSync(thread, [
        { direction: 'out', id: 'greeting', ts: '2026-01-01T00:00:00Z', text: 'Hello!' },
        { direction: 'in', id: 'chat1', ts: '2026-01-01T00:00:01Z', text: 'Is it raining?' },
        { direction: 'in', id: 'chat2', ts: '2026-01-01T00:00:02Z', text: 'Is it windy?' },
      ].map(row => JSON.stringify(row)).join('\n') + '\n')
      mail.initialized()
      web.initialized()
      await Promise.all([mail.logged('could not hand'), web.logged('will retry')])
      await web.settled()
      const webState = join(home, 'channels', 'helperbot', 'web', '.server-state.json')
      expect(JSON.parse(readFileSync(webState, 'utf8')).processed.garden).toBe(1)
      const seen = join(mailDir, 'helperbot', 'seen', `${id}.json`)
      expect(existsSync(seen)).toBe(false)
      expect(readdirSync(mailInbox)).toEqual(queued)
      unlinkSync(inbox)
      await Promise.all([mail.logged('for its delivery hook'), web.logged('receipt reached chat2')])
      await web.settled()
      expect(JSON.parse(readFileSync(webState, 'utf8')).processed.garden).toBe(3)
      expect(existsSync(seen)).toBe(true)
      expect(readdirSync(mailInbox)).toEqual([])
      expect(readPending(inbox).map(item => item.meta.id).sort()).toEqual(['chat1', 'chat2', id].sort())
      const handoff = JSON.parse(runCodexHook('Stop', botDir, '{}', 200))
      expect(handoff.reason).toContain('When do we water?')
      expect(handoff.reason).toContain('conversation_id="garden-thread"')
      expect(handoff.reason).toContain('Is it raining?')
      expect(handoff.reason).toContain('thread="garden"')
      expect(mail.delivered()).toEqual([])
      expect(web.delivered()).toEqual([])

      const mailReply = await call(mail, 'send_mail', { to: 'gardenbot', subject: 'Garden update', body: 'Tomorrow.', conversation_id: 'garden-thread' })
      expect(mailReply.isError).toBeUndefined()
      const received = await peer.until(() => peer.delivered()[0], 'reply in the peer mailbox')
      expect(received.meta).toMatchObject({ from: 'helperbot', conversation_id: 'garden-thread' })
      const webReply = await call(web, 'reply', { thread: 'garden', reply_to: 'chat1', text: 'It is sunny.' })
      expect(webReply.isError).toBeUndefined()
      expect(readFileSync(thread, 'utf8').trimEnd().split('\n').map(line => JSON.parse(line)).at(-1)).toMatchObject({
        direction: 'out', replyTo: 'chat1', text: 'It is sunny.',
      })
    } finally {
      await Promise.all([mail.stop(), web.stop(), peer.stop()])
    }
  })

  test('two hook mail servers racing for a mailbox hand off the queued batch once', async () => {
    const mailDir = join(dir, 'mail')
    const mailbox = join(mailDir, 'helperbot')
    const spool = join(mailbox, 'inbox')
    const inbox = join(dir, AGENT_INBOX)
    mkdirSync(spool, { recursive: true })
    for (const [at, id] of [[1000, 'first'], [1001, 'second']] as const) {
      writeFileSync(join(spool, `${at}-${id}.json`), JSON.stringify({
        id, from: 'gardenbot', to: 'helperbot', subject: id, body: id, hops: 1,
      }))
    }
    const releaseDrain = tryMachineLock(join(mailbox, '.drain.lock'))!
    const env = { BOT_CHANNEL_DELIVERY: 'hook', BOT_AGENT_INBOX: inbox, BOT_NAME: 'helperbot', BOT_MAIL_DIR: mailDir, SEEYOURAI_HOME: dir }
    const servers = [startChannelServer('channels/mail/server.ts', env), startChannelServer('channels/mail/server.ts', env)]
    try {
      await Promise.all(servers.map(async server => {
        await server.handshake()
        await server.logged('mail: client ready')
        await server.settled()
      }))
      expect(readdirSync(spool).sort()).toEqual(['1000-first.json', '1001-second.json'])
      expect(readPending(inbox)).toEqual([])
      releaseDrain()
      const handoff = 'queued second for its delivery hook'
      await Promise.race(servers.map(server => server.logged(handoff)))
      await Promise.all(servers.map(server => server.settled()))
      expect(readPending(inbox).map(msg => msg.meta.id)).toEqual(['first', 'second'])
      expect(readdirSync(join(mailbox, 'seen')).sort()).toEqual(['first.json', 'second.json'])
      expect(readdirSync(spool)).toEqual([])
      const logs = servers.map(server => server.stderr()).join('\n')
      expect(logs.match(/for its delivery hook/g)).toHaveLength(2)
      expect(logs).not.toContain('could not hand')
      expect(readdirSync(join(mailbox, 'failed'))).toEqual([])
    } finally {
      releaseDrain()
      await Promise.all(servers.map(server => server.stop()))
    }
  })

  test('the generated Codex mail server honors declared guard settings and runs the operator notifier', async () => {
    const botDir = join(dir, 'bot')
    const home = join(dir, 'home')
    // The notifier writes into a FIFO the test reads: the write blocks until the reader has it, so
    // nothing here depends on a file-watch event that can be late (or lost) on a loaded machine.
    const notice = join(dir, 'notice.fifo')
    Bun.spawnSync(['mkfifo', notice])
    const notifier = join(dir, 'demo-notify')
    writeFileSync(notifier, `#!/bin/sh\nprintf '%s\\n' "$1" > ${shellQuote(notice)}\n`, { mode: 0o755 })
    const envPath = join(dir, 'helperbot.env')
    const adminId = String(10 ** 8 + 1)
    writeFileSync(envPath, [
      `BOT_DIR=${botDir}`, 'BOT_HARNESS=codex', `NOTIFY_CMD=${notifier}`,
      `TELEGRAM_ADMIN_CHAT_ID=${adminId}`, 'BOT_MAIL_MAX_HOPS=1', 'BOT_MAIL_PAIR_MAX=3',
    ].join('\n') + '\n')
    const ctx = await resolveBotContext({
      selfHarnessDir: process.cwd(), botEnvPath: envPath,
      env: { PATH: process.env.PATH, SEEYOURAI_HOME: home, BOT_MAIL_MAX_HOPS: '20' },
    })
    await provisionCodexFolder(ctx, async () => {})
    const config = Bun.TOML.parse(readFileSync(join(botDir, CODEX_CONFIG_FILE), 'utf8')) as {
      mcp_servers: { mail: { env: Record<string, string> } }
    }
    const env = config.mcp_servers.mail.env
    expect(env).toMatchObject({
      NOTIFY_CMD: notifier, TELEGRAM_ADMIN_CHAT_ID: adminId, BOT_MAIL_MAX_HOPS: '1', BOT_MAIL_PAIR_MAX: '3',
    })
    expect(env.TELEGRAM_BOT_TOKEN).toBeUndefined()
    const mailbox = join(ctx.botMailDir, ctx.botName)
    writeFileSync(join(mailbox, 'inbox', '1000-deep.json'), JSON.stringify({
      id: 'deep', from: 'gardenbot', to: 'helperbot', subject: 'Garden update', body: 'Nearly there', hops: 2,
    }))
    const mail = startChannelServer('channels/mail/server.ts', env)
    const reader = Bun.spawn(['cat', notice], { stdout: 'pipe', stderr: 'ignore' })
    try {
      await mail.handshake()
      await mail.logged('hops=2 exceeds ceiling 1')
      // `cat` ends when the notifier has written and closed; the bound only turns a notifier that
      // never runs into a failure that says so.
      const alert = (await Promise.race([
        new Response(reader.stdout).text(),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('the notifier never ran')), 20_000).unref()),
      ])).trim()
      expect(alert).toContain('DEAD-LETTERED mail (hop-limit) from gardenbot')
      expect(readdirSync(join(mailbox, 'failed'))).toEqual(['deep.json'])
      expect(readPending(join(ctx.stateDir, AGENT_INBOX))).toEqual([])
    } finally {
      reader.kill()
      await mail.stop()
    }
  })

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

  test('runCodexOnce starts through exec-disclaimed on macOS, with the prompt after the program', async () => {
    const stateDir = join(dir, '.watchdog')
    mkdirSync(stateDir, { recursive: true })
    const ctx = makeTestCtx('helperbot', { botDir: dir, stateDir, botCmd: 'codex --no-alt-screen', harnessDir: process.cwd(), logFile: join(stateDir, 'harness.log') })
    let cmd = ''
    await runCodexOnce(ctx, async () => {}, 0, {
      now: () => 1000, sleep: async () => {}, wake: async () => {}, paneNow: async () => '› Ask Codex anything', screen: async () => null,
      spawn: c => { cmd = c; return { exited: Promise.resolve(0) } },
      disclaim: { computerOn: true, platform: 'darwin', selfRun: ['/opt/demo/bun', '/opt/demo/cli.ts'], exists: () => true },
    })
    expect(cmd).toBe(`exec '/opt/demo/bun' '/opt/demo/cli.ts' internal exec-disclaimed codex --no-alt-screen ${shellQuote(START_LINE)}`)
  })

  test('runCodexOnce passes a single initial prompt and preserves flags and cwd', async () => {
    const botDir = join(dir, 'demo project')
    mkdirSync(botDir)
    const bin = writeFakeCodex(join(dir, 'demo bin'))
    const launchLog = join(dir, 'codex-launch.json')
    const botCmd = `${shellQuote(bin)} --no-alt-screen -m demo-model -c 'demo="with spaces"' --oss`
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
      args: ['--no-alt-screen', '-m', 'demo-model', '-c', 'demo="with spaces"', '--oss', START_LINE],
    })
    expect(ctx.botCmd).toBe(botCmd)
  })

  test('runCodexOnce wakes for pending mail and web only after Codex is idle at its composer', async () => {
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
    dropForAgent(inbox, 'web', { content: 'hello codex', meta: { thread: 'garden' } }, 1000)
    dropForAgent(inbox, 'mail', { content: 'mail for codex', meta: { conversation_id: 'garden-thread' } }, 1001)
    runCodexHook('UserPromptSubmit', botDir, '{}', 1000)

    const woken: Array<{ line: string; poll: number }> = []
    let firstHandoff = ''
    let pendingAfterInterrupt = 0
    let retried = ''
    let confirmed = ''
    let finish!: (code: number) => void
    const exited = new Promise<number>(resolve => { finish = resolve })
    let polls = 0
    let now = 1000
    let pane: string | null = idleComposer
    const stop = (turn: string, continued = false) => runCodexHook('Stop', botDir, JSON.stringify({
      session_id: 'session', turn_id: turn, stop_hook_active: continued,
    }), now)
    const logs: string[] = []
    const code = await runCodexOnce(ctx, async m => { logs.push(m) }, 0, {
      now: () => now,
      sleep: async ms => {
        now += ms
        ++polls
        if (polls === 2) {
          runCodexNotify(botDir, '{"type":"agent-turn-complete","thread-id":"session"}', now)
          pane = null
        }
        if (polls === 3) pane = 'Would you like to run this command?\n› 1. Yes\nEnter to confirm'
        if (polls === 4) pane = idleComposer.replace('\x1b[2mAsk Codex to do anything', 'My unsent draft')
        if (polls === 5) pane = idleComposer
        if (polls === 6) finish(0)
      },
      wake: async line => {
        woken.push({ line, poll: polls })
        // A crash before the continuation leaves both messages in the inbox.
        firstHandoff = stop('interrupted')
        pendingAfterInterrupt = readPending(inbox).length
        retried = stop('retry')
        confirmed = stop('retry', true)
      },
      spawn: () => ({ exited }),
      screen: async () => null,
      paneNow: async () => pane,
    })
    expect(code).toBe(0)
    expect(woken).toEqual([{ line: WAKE_LINE, poll: 5 }])
    expect(JSON.parse(firstHandoff).reason).toContain('mail for codex')
    expect(pendingAfterInterrupt).toBe(2)
    expect(JSON.parse(retried).reason).toContain('<channel source="web" thread="garden">')
    expect(JSON.parse(retried).reason).toContain('<channel source="mail" conversation_id="garden-thread">')
    expect(confirmed).toBe('{}')
    expect(readPending(inbox)).toHaveLength(0)
    expect(shortModelOf(ctx.botCmd)).toBe('gpt-5.4')
    expect(logs.some(l => l.includes('launching (Codex, experimental)'))).toBe(true)
  })

  test.each(['clear', 'resume', 'missing completion hook'])('wakes at the composer after %s', async source => {
    const botDir = join(dir, 'bot')
    const stateDir = join(botDir, '.watchdog')
    const ctx = makeTestCtx('helperbot', {
      botDir, stateDir, seeyouraiHome: dir, harnessDir: process.cwd(), logFile: join(stateDir, 'harness.log'),
    })
    dropForAgent(join(stateDir, AGENT_INBOX), 'web', { content: 'hello codex', meta: {} }, 1000)
    let now = 1000
    const missingCompletion = source === 'missing completion hook'
    runCodexHook(missingCompletion ? 'UserPromptSubmit' : 'SessionStart', botDir, JSON.stringify({ source }), now)
    const typed: Array<{ line: string; at: number }> = []
    const polls = missingCompletion ? [1000 + BUSY_BELIEVED_MS, 1001 + BUSY_BELIEVED_MS] : [1001]
    let finish!: (code: number) => void
    const exited = new Promise<number>(resolve => { finish = resolve })
    expect(await runCodexOnce(ctx, async () => {}, 0, {
      now: () => now,
      sleep: async () => {
        const next = polls.shift()
        if (next === undefined) finish(0)
        else now = next
      },
      wake: async line => { typed.push({ line, at: now }) },
      spawn: () => ({ exited }),
      screen: async () => null,
      paneNow: async () => idleComposer,
    })).toBe(0)
    expect(typed).toEqual([{ line: WAKE_LINE, at: missingCompletion ? 1001 + BUSY_BELIEVED_MS : 1001 }])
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
  const list = [{ id: 'demo-model', label: 'Demo Model', efforts: ['low', 'medium'] }]
  expect(await (await call('?choices=1')).json()).toMatchObject({ choices: { models: list }, effort: { level: 'high' } })
  expect(await (await call('?choices=1&harness=codex')).json()).toMatchObject({ choices: { models: list } })
  expect((await call('', { model: 'demo-model', effort: 'bad-value' })).status).toBe(400)
  expect((await call('', { model: 'demo-model', effort: 'low' })).status).toBe(200)
  expect(readFileSync(envFile, 'utf8')).toContain('codex -m demo-model -c unrelated=true -c model_reasoning_effort=low')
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
