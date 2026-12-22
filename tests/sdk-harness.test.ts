// A Claude Agent SDK agent (BOT_HARNESS=claude-agent-sdk, harness/claude-sdk/program.ts): the runner's loop
// over a fake SDK stream (multi-turn streaming, one turn in flight), the durable queue's recovery
// after a stop, reply routing, the watchdog's launch and crash backoff, the tool policy, and that
// the API key never comes back from any API, log, status or transcript. The clock, timers, inbox
// watch, child launcher and SDK stream are all injected: no sleeps, no network, no real key.

import { AGENT_INBOX } from '../src/harness/shared/agent-inbox.ts'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtempSync } from './tmp'
import { harnessOf } from '../src/harness/which.ts'
import { dropForAgent } from '../channels/agent-inbox.ts'
import { applySdkEnv, classifySdkError, decideSdkTool, parseSdkStatus, projectSettingsProblem, SDK_GENERATION_ENV, SDK_QUEUE, SDK_STATUS, SDK_TRANSCRIPT, sdkProcessEnv, sdkWorking, withoutCredentials, type SdkStatus } from '../src/harness/claude-sdk/program.ts'
import { redactSecrets } from '../src/lib/core/redact-secrets.ts'
import { PromptFeed, SdkRunner, turnText, type QueryLike, type RunnerTimers, type SdkUserMessage } from '../src/harness/claude-sdk/runner.ts'
import { readTranscript } from '../src/harness/claude-sdk/transcript.ts'
import { readSdkKey, sdkAuthFileOf } from '../src/harness/claude-sdk/key.ts'
import { readSdkSettings, removeSdkKey, setSdkWorkspace } from '../src/harness/claude-sdk/settings.ts'
import { setSdkKey } from '../src/harness/claude-sdk/settings.ts'
import { sdkReadiness } from '../src/harness/claude-sdk/ready.ts'
import { nextGeneration, runSdkOnce, sdkRunnerArgv } from '../src/harness/claude-sdk/run.ts'
import { buildSdkOptions, previousRunnerAlive, sdkSetup, SDK_APPEND } from '../src/harness/claude-sdk/runner-run.ts'
import { sdkRoutes } from '../src/commands/sdk-routes.ts'
import { botAdminRoutes } from '../src/commands/bot-admin-routes.ts'
import { relaunchDelay, runWatchdogOnce } from '../src/session/watchdog.ts'
import { resolveBotContext } from '../src/agents/config.ts'
import { renderConfigList } from '../src/agents/declaration.ts'
import { hideCredentials } from '../src/lib/core/hide-credentials.ts'
import { sdkConfig } from '../src/cli/sdk-config.ts'
import { botNow } from '../src/session/ready.ts'
import { makeTestCtx } from './fixtures/test-ctx.ts'

/** An obvious fake: never a real key. */
const KEY = 'sk-ant-test-0000'
const okSetup = async () => ({ problem: null, key: KEY })

let dir: string
let home: string
let botDir: string
let stateDir: string
beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'syai-sdk-')))
  home = join(dir, 'home')
  botDir = join(dir, 'helperbot')
  stateDir = join(botDir, '.watchdog')
  mkdirSync(join(home, 'bots'), { recursive: true })
  mkdirSync(stateDir, { recursive: true })
  writeFileSync(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${botDir}\nBOT_HARNESS=claude-agent-sdk\nBOT_CMD=claude --model opus\n`)
})
afterEach(() => Bun.spawnSync(['rm', '-rf', dir]))

/** Let promise callbacks and the fake's readers run. Not a sleep: one turn of the event loop. */
const tick = async (n = 3) => {
  for (let i = 0; i < n; i++) await new Promise(r => setImmediate(r))
}

/** A hand-fed async channel. */
class Chan<T> implements AsyncIterable<T> {
  private items: T[] = []
  private waiting: ((r: IteratorResult<T>) => void) | null = null
  private rejectWaiting: ((e: Error) => void) | null = null
  private err: Error | null = null
  private ended = false
  push(v: T) {
    if (this.waiting) { const w = this.waiting; this.waiting = null; w({ value: v, done: false }) } else this.items.push(v)
  }
  end() {
    this.ended = true
    if (this.waiting) { const w = this.waiting; this.waiting = null; w({ value: undefined, done: true }) }
  }
  fail(e: Error) {
    this.err = e
    if (this.rejectWaiting) { const r = this.rejectWaiting; this.waiting = null; this.rejectWaiting = null; r(e) }
  }
  [Symbol.asyncIterator](): AsyncIterator<T> {
    return {
      next: () => {
        if (this.items.length) return Promise.resolve({ value: this.items.shift()!, done: false })
        if (this.err) return Promise.reject(this.err)
        if (this.ended) return Promise.resolve({ value: undefined, done: true })
        return new Promise((r, j) => { this.waiting = r; this.rejectWaiting = j })
      },
    }
  }
}

/** The SDK's query, faked: reads the prompt iterable, and streams what the test emits. */
class FakeQuery implements QueryLike {
  sent: SdkUserMessage[] = []
  closed = false
  /** Set by a test: what the startup calls answer (the SDK sends system/init only with the first turn). */
  servers: { name: string; status: string }[] | null = null
  async initializationResult() { if (!this.servers) return new Promise<never>(() => {}); return {} }
  async mcpServerStatus() { return this.servers ?? [] }
  private out = new Chan<unknown>()
  constructor(prompt: AsyncIterable<SdkUserMessage>) {
    void (async () => {
      for await (const m of prompt) this.sent.push(m)
    })()
  }
  emit(m: unknown) { this.out.push(m) }
  end() { this.out.end() }
  fail(e: Error) { this.out.fail(e) }
  close() {
    this.closed = true
    this.out.end()
  }
  [Symbol.asyncIterator]() { return this.out[Symbol.asyncIterator]() }
}

const INIT = { type: 'system', subtype: 'init', session_id: 'sess-1', model: 'claude-opus-5-5', mcp_servers: [{ name: 'web', status: 'connected' }, { name: 'mail', status: 'connected' }] }
const say = (text: string, extra: object = {}) => ({ type: 'assistant', message: { content: [{ type: 'text', text }] }, ...extra })
const replyTool = (thread: string) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'mcp__web__reply', input: { thread, text: 'hello back' } }] } })
const result = (extra: object = {}) => ({ type: 'result', subtype: 'success', is_error: false, session_id: 'sess-1', total_cost_usd: 0.01, ...extra })

interface Rig { runner: SdkRunner; fq: () => FakeQuery; wake: () => void; beat: () => void; clock: { t: number }; logs: string[]; running: Promise<number> }

function rig(o: { generation?: number } = {}): Rig {
  const clock = { t: 1_000_000 }
  let fq!: FakeQuery
  let woke: () => void = () => {}
  const everies: { ms: number; fn: () => void }[] = []
  const timers: RunnerTimers = { every: (ms, fn) => { everies.push({ ms, fn }); return () => {} } }
  const logs: string[] = []
  const runner = new SdkRunner({
    stateDir, botDir, generation: o.generation ?? 1, secrets: [KEY], now: () => clock.t, timers, pid: 4242,
    query: prompt => (fq = new FakeQuery(prompt)),
    watch: (_d, changed) => { woke = changed; return () => {} },
    log: l => logs.push(l),
    turnId: (() => { let n = 0; return () => `t${++n}` })(),
  })
  const running = runner.run()
  return { runner, fq: () => fq, wake: () => woke(), beat: () => everies.find(e => e.ms === 5_000)!.fn(), clock, logs, running }
}

const status = (): SdkStatus => parseSdkStatus(readFileSync(join(stateDir, SDK_STATUS), 'utf8'))!
const inbox = () => join(stateDir, AGENT_INBOX)
const web = (text: string, thread: string, id: string, at: number) => dropForAgent(inbox(), 'web', { content: text, meta: { thread, id, ts: String(at) } }, at)

describe('harness kind', () => {
  test('claude-agent-sdk and agent-sdk pick the SDK; its command is the fixed runner', () => {
    expect(harnessOf({ BOT_HARNESS: 'claude-agent-sdk' }).harness.kind).toBe('claude-agent-sdk')
    expect(harnessOf({ BOT_HARNESS: ' Agent-SDK ' }).harness.label).toBe('Claude Agent SDK')
    expect(harnessOf({}).harness.kind).toBe('claude-code')
  })

  test('its context: hook delivery, no Telegram, and no Anthropic credential from the environment', async () => {
    const ctx = await resolveBotContext({
      selfHarnessDir: process.cwd(),
      botEnvPath: join(home, 'bots', 'helperbot.env'),
      env: { ...process.env, SEEYOURAI_HOME: home, ANTHROPIC_API_KEY: KEY, ANTHROPIC_CUSTOM_HEADERS: 'x: y', TELEGRAM_BOT_TOKEN: 'tg' },
    })
    expect(ctx.harness).toBe('claude-agent-sdk')
    expect(ctx.botCmd).toBe('claude --model opus') // the Claude Code profile is kept, never run by this kind
    expect(ctx.childEnv.BOT_CHANNEL_DELIVERY).toBe('hook')
    expect(ctx.childEnv.BOT_AGENT_INBOX).toBe(join(stateDir, AGENT_INBOX))
    expect(ctx.childEnv.ANTHROPIC_API_KEY).toBeUndefined()
    expect(ctx.childEnv.ANTHROPIC_CUSTOM_HEADERS).toBeUndefined()
    expect(ctx.childEnv.TELEGRAM_BOT_TOKEN).toBeUndefined()
  })
})

describe('runner: multi-turn streaming over one query', () => {
  test('each turn is one user message; a second waits for the first result; then both later ones go together', async () => {
    const r = rig()
    await tick()
    expect(status().state).toBe('starting')
    r.fq().emit(INIT)
    await tick()
    expect(status()).toMatchObject({ state: 'idle', initialized: true, sessionId: 'sess-1', channels: { web: 'connected', mail: 'connected' } })

    web('hi there', 'th-1', 'm1', 1)
    r.wake()
    await tick()
    expect(r.fq().sent).toHaveLength(1)
    expect(r.fq().sent[0]!.message.content).toContain('<channel source="web" thread="th-1" id="m1"')
    expect(status()).toMatchObject({ state: 'busy', turnId: 't1' })

    // Two more arrive while the first turn is in flight: queued, not sent.
    web('second', 'th-1', 'm2', 2)
    web('third', 'th-2', 'm3', 3)
    r.wake()
    await tick()
    expect(r.fq().sent).toHaveLength(1)
    expect(status().queued).toBe(2)

    r.fq().emit(say('Working on it'))
    r.fq().emit(replyTool('th-1'))
    r.fq().emit(result())
    await tick()
    // The result ended turn 1 and started turn 2 with both waiting messages, in order.
    expect(r.fq().sent).toHaveLength(2)
    const t2 = r.fq().sent[1]!.message.content
    expect(t2.indexOf('second')).toBeLessThan(t2.indexOf('third'))
    expect(status()).toMatchObject({ state: 'busy', turnId: 't2', providerOk: true, queued: 0 })

    r.fq().emit(result())
    await tick()
    expect(status().state).toBe('idle')
    expect(readdirSync(join(stateDir, SDK_QUEUE, 'done')).sort()).toEqual(['t1', 't2'])

    const kinds = readTranscript(join(stateDir, SDK_TRANSCRIPT)).map(e => `${e.kind}:${e.text}`)
    expect(kinds).toEqual([
      'user:hi there', 'assistant:Working on it', 'tool:replied on web (thread th-1)', 'result:turn finished',
      'user:second', 'user:third', 'result:turn finished',
    ])
    r.runner.stop()
    expect(await r.running).toBe(0)
    expect(r.fq().closed).toBe(true)
    expect(status().state).toBe('stopped')
  })

  test('the sweep finds a message the watch missed; the heartbeat moves with the clock', async () => {
    const r = rig()
    await tick()
    web('found by the sweep', 'th-9', 'm9', 9)
    r.runner.pump() // what the sweep timer calls
    await tick()
    expect(r.fq().sent).toHaveLength(1)
    r.clock.t += 5_000
    r.beat()
    expect(status().heartbeat).toBe(r.clock.t)
    r.runner.stop()
    await r.running
  })

  test('a stream that ends is a failure for the watchdog to recover (1); one that throws too, redacted', async () => {
    const a = rig()
    await tick()
    a.fq().end()
    expect(await a.running).toBe(1)
    expect(status()).toMatchObject({ state: 'failed', errorKind: 'stream' })

    const b = rig({ generation: 2 })
    await tick()
    b.fq().fail(new Error(`connection reset while sending ${KEY}`))
    expect(await b.running).toBe(1)
    expect(status().error).toContain('[redacted]')
    expect(JSON.stringify(status())).not.toContain(KEY)
    expect(b.logs.join('\n')).not.toContain(KEY)
  })
})

describe('runner: inbox recovery', () => {
  test('a turn in flight at a stop is held as interrupted, never resent on its own; queued work survives; retry sends it', async () => {
    const a = rig()
    await tick()
    web('do the thing', 'th-1', 'm1', 1)
    a.wake()
    await tick()
    web('arrived later', 'th-1', 'm2', 2)
    a.wake()
    await tick()
    a.runner.stop()
    expect(await a.running).toBe(0)
    expect(readdirSync(join(stateDir, SDK_QUEUE, 'submitted'))).toEqual(['t1'])

    // The next launch: the cut-off turn is interrupted and held; the queued message goes alone.
    const b = rig({ generation: 2 })
    await tick()
    expect(b.fq().sent).toHaveLength(1)
    expect(b.fq().sent[0]!.message.content).toContain('arrived later')
    expect(b.fq().sent[0]!.message.content).not.toContain('do the thing')
    expect(status().interrupted).toBe(1)
    expect(readTranscript(join(stateDir, SDK_TRANSCRIPT)).some(e => e.kind === 'note' && e.text.includes('cut off'))).toBe(true)

    // The owner says retry: it goes with the next turn.
    expect(b.runner.queue.retry()).toBe(1)
    b.fq().emit(result())
    await tick()
    expect(b.fq().sent).toHaveLength(2)
    expect(b.fq().sent[1]!.message.content).toContain('do the thing')
    b.runner.stop()
    await b.running
  })

  test('a half-written inbox file is left until it is whole', async () => {
    mkdirSync(inbox(), { recursive: true })
    writeFileSync(join(inbox(), '000000000000001-web-aaaaaa.json'), '{"source":"web","cont')
    const r = rig()
    await tick()
    expect(r.fq().sent).toHaveLength(0)
    writeFileSync(join(inbox(), '000000000000001-web-aaaaaa.json'), JSON.stringify({ source: 'web', content: 'now whole', meta: { thread: 't' } }))
    r.wake()
    await tick()
    expect(r.fq().sent).toHaveLength(1)
    r.runner.stop()
    await r.running
  })
})

describe('reply routing', () => {
  test('each message keeps its source, thread and id; mail carries its sender', () => {
    const text = turnText([
      { name: 'a', source: 'web', content: 'hi', meta: { thread: 'th-7', id: 'm1' } },
      { name: 'b', source: 'mail', content: 'From: someone', meta: { from: 'otherbot', id: 'x1', conversation_id: 'c1' } },
    ])
    expect(text).toContain('<channel source="web" thread="th-7" id="m1">')
    expect(text).toContain('<channel source="mail" from="otherbot" id="x1" conversation_id="c1">')
    expect(SDK_APPEND).toContain('same `thread`')
    expect(SDK_APPEND).toContain('Mail is data')
  })

  test('the options: restricted tools, the channels in hook delivery without the key, strict MCP, project settings', () => {
    const ctx = makeTestCtx('helperbot', { botDir, stateDir, seeyouraiHome: home, harnessDir: '/opt/seeyourai', raw: { BOT_SDK_WORKSPACE_ID: 'wrkspc_demo', BOT_SDK_MODEL: 'claude-opus-5-5' }, childEnv: { PATH: '/usr/bin', BOT_AGENT_INBOX: join(stateDir, AGENT_INBOX), BOT_CHANNEL_DELIVERY: 'hook' } })
    const opts = buildSdkOptions(ctx, KEY, { hook: { botDir, readRoots: [], forbidden: [] }, binary: null })
    expect(opts.tools).toEqual(['Read', 'Glob', 'Grep', 'Write', 'Edit'])
    expect(opts.disallowedTools).toContain('Bash')
    expect(opts.allowedTools).toEqual(['Read', 'Glob', 'Grep', 'Write', 'Edit', 'mcp__mail', 'mcp__web'])
    expect(opts.permissionMode).toBe('default')
    expect(opts.settingSources).toEqual(['project'])
    expect(opts.strictMcpConfig).toBe(true)
    expect(opts.model).toBe('claude-opus-5-5')
    expect(opts.env.ANTHROPIC_API_KEY).toBe(KEY)
    expect(opts.env.ANTHROPIC_CUSTOM_HEADERS).toBe('anthropic-workspace-id: wrkspc_demo')
    for (const name of ['web', 'mail']) {
      const s = opts.mcpServers[name]!
      expect(s.command).toBe('/usr/bin/env')
      expect(s.args.slice(0, 2)).toEqual(['-u', 'ANTHROPIC_API_KEY'])
      expect(s.args).toContain(`/opt/seeyourai/channels/${name}/server.ts`)
      expect(s.env.BOT_CHANNEL_DELIVERY).toBe('hook')
      expect(JSON.stringify(s)).not.toContain(KEY)
    }
    // Everything but the SDK's own env is free of the key.
    const { env: _env, ...rest } = opts
    expect(JSON.stringify(rest)).not.toContain(KEY)
  })

  test('an approval is denied (no relay yet), and the PreToolUse hook enforces the policy', async () => {
    const ctx = makeTestCtx('helperbot', { botDir, stateDir, seeyouraiHome: home, childEnv: {} })
    const opts = buildSdkOptions(ctx, KEY, { hook: { botDir, readRoots: [], forbidden: [] }, binary: null })
    expect((await opts.canUseTool('Bash')).behavior).toBe('deny')
    const hook = opts.hooks.PreToolUse[0]!.hooks[0]!
    expect(await hook({ tool_name: 'mcp__web__reply', tool_input: { thread: 't' } })).toEqual({})
    expect(await hook({ tool_name: 'Read', tool_input: { file_path: '/etc/hosts' } })).toMatchObject({ hookSpecificOutput: { permissionDecision: 'deny' } })
  })
})

describe('tool policy and settings', () => {
  const policy = () => ({ botDir, readRoots: [join(home, 'channels', 'helperbot', 'web', 'attachments')], forbidden: [join(home, 'credentials')] })
  test('file tools stay in the folder; the auth file, runtime state and launch settings are off limits', () => {
    const p = policy()
    expect(decideSdkTool('Read', { file_path: 'memory/notes.md' }, p).allow).toBe(true)
    expect(decideSdkTool('Edit', { file_path: join(botDir, 'CLAUDE.md') }, p).allow).toBe(true)
    expect(decideSdkTool('Read', { file_path: '../other/secret' }, p).allow).toBe(false)
    expect(decideSdkTool('Read', { file_path: join(home, 'credentials', 'helperbot', 'anthropic-api-key') }, p).allow).toBe(false)
    expect(decideSdkTool('Read', { file_path: join(home, 'channels', 'helperbot', 'web', 'attachments', 'a.png') }, p).allow).toBe(true)
    expect(decideSdkTool('Write', { file_path: join(home, 'channels', 'helperbot', 'web', 'attachments', 'a.png') }, p).allow).toBe(false)
    expect(decideSdkTool('Read', { file_path: '.watchdog/sdk-status.json' }, p).allow).toBe(false)
    expect(decideSdkTool('Write', { file_path: '.claude/settings.json' }, p).allow).toBe(false)
    expect(decideSdkTool('Read', { file_path: '.claude/settings.json' }, p).allow).toBe(true)
    expect(decideSdkTool('Glob', { pattern: '../**' }, p).allow).toBe(false)
    expect(decideSdkTool('Bash', { command: 'env' }, p).allow).toBe(false)
    expect(decideSdkTool('mcp__other__x', {}, p).allow).toBe(false)
    expect(decideSdkTool('mcp__mail__send_mail', { to: 'x' }, p).allow).toBe(true)
  })

  test('project settings that could widen the baseline or expose a credential refuse the start', async () => {
    expect(projectSettingsProblem(null)).toBeNull()
    expect(projectSettingsProblem('{"permissions":{"deny":["Bash"]}}')).toBeNull()
    expect(projectSettingsProblem('{"apiKeyHelper":"echo x"}')).toContain('apiKeyHelper')
    expect(projectSettingsProblem('{"hooks":{"Stop":[]}}')).toContain('hooks')
    expect(projectSettingsProblem('{"env":{"A":"b"}}')).toContain('env')
    expect(projectSettingsProblem('{"permissions":{"allow":["Bash"]}}')).toContain('allows')
    expect(projectSettingsProblem('{"permissions":{"defaultMode":"bypassPermissions"}}')).toContain('defaultMode')
    mkdirSync(join(botDir, '.claude'), { recursive: true })
    writeFileSync(join(botDir, '.claude', 'settings.json'), '{"apiKeyHelper":"cat key"}')
    const ctx = makeTestCtx('helperbot', { botDir, stateDir, seeyouraiHome: home })
    expect(await sdkSetup(ctx)).toMatchObject({ errorKind: 'settings' })
  })

  test('a 400 for a missing workspace reads as "workspace ID needed"; an auth failure as the key', () => {
    expect(classifySdkError('400 invalid_request_error: anthropic-workspace-id header is required').kind).toBe('workspace')
    expect(classifySdkError('authentication_error: invalid x-api-key').kind).toBe('key')
  })
})

describe('watchdog: launch and crash backoff', () => {
  test('each launch is numbered and runs the fixed runner by argv, with no key in its env', async () => {
    const ctx = makeTestCtx('helperbot', { botDir, stateDir, seeyouraiHome: home, harness: 'claude-agent-sdk', childEnv: { PATH: '/usr/bin' } })
    const seen: { argv: string[]; env: Record<string, string> }[] = []
    const logs: string[] = []
    const code = await runSdkOnce(ctx, async l => { logs.push(l) }, 0, { setup: okSetup, launcher: '/opt/seeyourai/bin/seeyourai', spawn: (argv, env) => { seen.push({ argv, env }); return { exited: Promise.resolve(1) } } })
    expect(code).toBe(1)
    expect(seen[0]!.argv).toEqual(sdkRunnerArgv('/opt/seeyourai/bin/seeyourai'))
    expect(seen[0]!.env[SDK_GENERATION_ENV]).toBe('1')
    expect(JSON.stringify(seen)).not.toContain('sk-ant')
    expect(await nextGeneration(stateDir)).toBe(2)
    expect(logs.at(-1)).toBe('agent exited with code 1')
  })

  test('the watchdog dispatches an SDK agent to its runner, and fast exits back off, capped', async () => {
    const ctx = makeTestCtx('helperbot', { botDir, stateDir, seeyouraiHome: home, harness: 'claude-agent-sdk', gitSync: 'off', childEnv: {} })
    let launched = 0
    const code = await runWatchdogOnce(ctx, async () => {}, 0, { sdk: { setup: okSetup, launcher: 'x', spawn: () => { launched++; return { exited: Promise.resolve(1) } } } })
    expect(code).toBe(1)
    expect(launched).toBe(1)
    let fast = 0
    const delays: number[] = []
    for (let i = 0; i < 7; i++) {
      const d = relaunchDelay(500, fast)
      fast = d.fastExits
      delays.push(d.delayMs)
    }
    expect(delays).toEqual([2000, 4000, 8000, 16000, 32000, 60000, 60000])
    expect(relaunchDelay(120_000, fast)).toEqual({ delayMs: 2000, fastExits: 0 })
  })
})

describe('status and readiness', () => {
  const base = (over: Partial<SdkStatus> = {}): SdkStatus => ({
    generation: 3, pid: 1, startedAt: 0, heartbeat: 1000, state: 'idle', stateAt: 0, initialized: true, providerOk: false,
    channels: { web: 'connected', mail: 'connected' }, queued: 0, interrupted: 0, ...over,
  })
  test('old or stale status is not believed; init is told apart from a provider call that worked', () => {
    expect(sdkReadiness({ bot: 'helperbot', sessionUp: false, status: base(), generation: 3, now: 1000 }).state).toBe('stopped')
    expect(sdkReadiness({ bot: 'helperbot', sessionUp: true, status: base({ generation: 2 }), generation: 3, now: 1000 }).state).toBe('starting')
    expect(sdkReadiness({ bot: 'helperbot', sessionUp: true, status: base(), generation: 3, now: 1000 + 60_000 }).state).toBe('starting')
    expect(sdkReadiness({ bot: 'helperbot', sessionUp: true, status: base({ initialized: false }), generation: 3, now: 1000 }).state).toBe('starting')
    expect(sdkReadiness({ bot: 'helperbot', sessionUp: true, status: base(), generation: 3, now: 1000 }).detail).toContain('no reply from Anthropic yet')
    expect(sdkReadiness({ bot: 'helperbot', sessionUp: true, status: base({ providerOk: true }), generation: 3, now: 1000 }).detail).toContain('Anthropic has answered')
    expect(sdkReadiness({ bot: 'helperbot', sessionUp: true, status: base({ channels: { web: 'failed', mail: 'connected' } }), generation: 3, now: 1000 })).toMatchObject({ state: 'stuck', stuck: 'channels' })
    expect(sdkReadiness({ bot: 'helperbot', sessionUp: true, status: base({ state: 'failed', error: 'No Anthropic API key is set.', errorKind: 'key' }), generation: 3, now: 1000 })).toMatchObject({ state: 'stuck', detail: 'No Anthropic API key is set.' })
    expect(sdkWorking(base({ state: 'busy' }), 3, 1000)).toBe(true)
    expect(sdkWorking(base({ state: 'busy' }), 4, 1000)).toBeUndefined()
  })

  test('botNow reads the snapshot, not a pane, and looks for no program', async () => {
    const st = base({ heartbeat: 5000 })
    const now = await botNow({ name: 'helperbot', session: 'helperbot', dir: botDir, botCmd: 'claude', raw: { BOT_HARNESS: 'claude-agent-sdk' } } as never, {
      hasSession: async () => true, sessionCreated: async () => null, now: () => 5000,
      capture: async () => { throw new Error('the pane is not read') },
      which: () => { throw new Error('no program is looked for') },
      sdkStatus: () => ({ status: st, generation: 3 }),
    })
    expect(now.state).toBe('ready')
    expect(now.channels).toEqual([{ name: 'web', health: 'connected' }, { name: 'mail', health: 'connected' }])
  })
})

describe('the API key never comes back', () => {
  const paths = () => ({ seeyouraiHome: home, botsDir: join(home, 'bots'), bot: 'helperbot', botDir })

  test('set: a private file outside the folder and the declaration; settings say only "configured"', async () => {
    await setSdkKey(paths(), KEY)
    const decl = readFileSync(join(home, 'bots', 'helperbot.env'), 'utf8')
    expect(decl).not.toContain(KEY)
    const file = sdkAuthFileOf(home, 'helperbot', { BOT_SDK_AUTH_FILE: join(home, 'credentials', 'helperbot', 'anthropic-api-key') })
    expect(decl).toContain(`BOT_SDK_AUTH_FILE=${file}`)
    expect(statSync(file).mode & 0o777).toBe(0o600)
    expect(statSync(join(home, 'credentials', 'helperbot')).mode & 0o777).toBe(0o700)
    expect(await readSdkKey(file, botDir)).toBe(KEY)
    const view = await readSdkSettings(paths())
    expect(view).toEqual({ keyConfigured: true, workspaceId: '', model: '', effort: '' })
    expect(renderConfigList(decl)).not.toContain(KEY)
    expect(hideCredentials(`note ${KEY} here`)).toBe('note *** here')
    await removeSdkKey(paths())
    expect(existsSync(file)).toBe(false)
  })

  test('never written inside the agent folder, nor to a hand-typed path outside seeyourai\'s credentials', async () => {
    writeFileSync(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${botDir}\nBOT_SDK_AUTH_FILE=${join(botDir, 'key')}\n`)
    await expect(setSdkKey(paths(), KEY)).rejects.toThrow('inside the agent folder')
    writeFileSync(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${botDir}\nBOT_SDK_AUTH_FILE=${join(dir, 'elsewhere')}\n`)
    await expect(setSdkKey(paths(), KEY)).rejects.toThrow('outside')
    expect(existsSync(join(dir, 'elsewhere'))).toBe(false)
  })

  test('the dashboard routes: set, read, workspace, errors and the transcript never return it', async () => {
    const o = { seeyouraiHome: home, now: () => 5000 }
    const call = async (method: string, path: string, body?: unknown) => {
      const req = new Request(`http://localhost${path}`, { method, ...(body ? { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } } : {}) })
      const res = (await sdkRoutes(req, new URL(req.url), {}, o))!
      return { status: res.status, text: await res.text() }
    }
    const set = await call('POST', '/api/bot/helperbot/sdk', { action: 'set-key', key: KEY })
    expect(set.status).toBe(200)
    expect(JSON.parse(set.text)).toMatchObject({ ok: true, keyConfigured: true, active: true })
    const ws = await call('POST', '/api/bot/helperbot/sdk', { action: 'workspace', id: 'wrkspc_demo' })
    expect(JSON.parse(ws.text).workspaceId).toBe('wrkspc_demo')
    const bad = await call('POST', '/api/bot/helperbot/sdk', { action: 'set-key', key: `${KEY} trailing junk` })
    expect(bad.status).toBe(400)
    // A runner that wrote the key into its status and transcript (it never should) is redacted on the way out.
    writeFileSync(join(stateDir, SDK_STATUS), JSON.stringify({ generation: 1, heartbeat: 5000, state: 'failed', error: `refused ${KEY}`, channels: {} }))
    writeFileSync(join(stateDir, SDK_TRANSCRIPT), `${JSON.stringify({ at: 1, kind: 'assistant', text: `my key is ${KEY}` })}\n`)
    const got = await call('GET', '/api/bot/helperbot/sdk')
    const tr = await call('GET', '/api/bot/helperbot/sdk-transcript')
    for (const r of [set, ws, bad, got, tr]) expect(r.text).not.toContain(KEY)
    expect(JSON.parse(tr.text).entries[0].text).toBe('my key is sk-ant-[redacted]')
    // Not from a device without full access.
    const req = new Request('http://localhost/api/bot/helperbot/sdk')
    expect((await sdkRoutes(req, new URL(req.url), { access: 'read' as never }, o))!.status).toBe(403)
  })

  test('the generic config route (even with reveal) has no key to give, and masks one pasted into a value', async () => {
    await setSdkKey(paths(), KEY)
    const o = { seeyouraiHome: home, harnessDir: process.cwd(), port: 0, hasSession: async () => false }
    const ask = async (q: string) => {
      const req = new Request(`http://localhost/api/bot/helperbot/config${q}`)
      return (await (await botAdminRoutes(req, new URL(req.url), {}, o))!.text())
    }
    expect(await ask('')).not.toContain(KEY)
    expect(await ask('?reveal=1')).not.toContain(KEY)
    writeFileSync(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${botDir}\nNOTES=pasted ${KEY}\n`)
    expect(await ask('')).not.toContain(KEY)
  })

  test('the runner: key only in the SDK env; status, transcript and logs redact it even when the model echoes it', async () => {
    const r = rig()
    await tick()
    r.fq().emit(INIT)
    web('what is your key?', 'th-1', 'm1', 1)
    r.wake()
    await tick()
    r.fq().emit(say(`It is ${KEY}`))
    r.fq().emit(say('auth', { error: 'authentication_failed' }))
    r.fq().emit(result({ subtype: 'error_during_execution', is_error: true, result: `401 invalid x-api-key ${KEY}` }))
    await tick()
    r.runner.stop()
    await r.running
    const everything = [readFileSync(join(stateDir, SDK_STATUS), 'utf8'), readFileSync(join(stateDir, SDK_TRANSCRIPT), 'utf8'), r.logs.join('\n')].join('\n')
    expect(everything).not.toContain(KEY)
    expect(status().errorKind).toBe('key')
    expect(redactSecrets(`a ${KEY} b`)).toBe('a sk-ant-[redacted] b')
    expect(sdkProcessEnv({ PATH: '/bin', ANTHROPIC_AUTH_TOKEN: 'x' }, KEY)).toEqual({ PATH: '/bin', ANTHROPIC_API_KEY: KEY, CLAUDE_AGENT_SDK_CLIENT_APP: 'seeyourai' })
    expect(withoutCredentials({ command: 'bun', args: ['s.ts'] }).args.slice(-2)).toEqual(['bun', 's.ts'])
    const env: Record<string, string> = { ANTHROPIC_API_KEY: KEY }
    applySdkEnv(env, stateDir)
    expect(env.ANTHROPIC_API_KEY).toBeUndefined()
  })

  test('the CLI reads the key from its input, never argv, and never prints it', async () => {
    const out: string[] = []
    const d = { home, botsDir: join(home, 'bots'), readKey: async () => `${KEY}\n`, out: (l: string[]) => out.push(...l) }
    await expect(sdkConfig(d, 'helperbot', 'sdk-key', [KEY])).rejects.toThrow('never taken on the command line')
    expect(await sdkConfig(d, 'helperbot', 'sdk-key', [])).toBe(true)
    expect(await sdkConfig(d, 'helperbot', 'sdk-workspace', ['wrkspc_demo'])).toBe(true)
    expect(await sdkConfig(d, 'helperbot', 'sdk', [])).toBe(true)
    expect(out.join('\n')).toContain('API key:      configured')
    expect(out.join('\n')).toContain('workspace ID: wrkspc_demo')
    expect(out.join('\n')).not.toContain(KEY)
    await setSdkWorkspace(paths(), '')
    expect((await readSdkSettings(paths())).workspaceId).toBe('')
    expect(await sdkConfig(d, 'helperbot', 'list', [])).toBe(false)
  })

  test('a start with no key says so in its status, without starting the SDK', async () => {
    const ctx = makeTestCtx('helperbot', { botDir, stateDir, seeyouraiHome: home, raw: {} })
    expect(await sdkSetup(ctx)).toMatchObject({ errorKind: 'key' })
    await setSdkKey(paths(), KEY)
    const ready = await sdkSetup(makeTestCtx('helperbot', { botDir, stateDir, seeyouraiHome: home, raw: parseDecl() }), { which: () => '/usr/local/bin/claude' })
    expect(ready).toEqual({ problem: null, key: KEY, exe: '/usr/local/bin/claude' })
  })
})

function parseDecl(): Record<string, string> {
  return Object.fromEntries(readFileSync(join(home, 'bots', 'helperbot.env'), 'utf8').split('\n').filter(l => l.includes('=')).map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]))
}

test('PromptFeed: pushed before or after a read, in order; end finishes the reader', async () => {
  const f = new PromptFeed()
  const got: string[] = []
  const reading = (async () => { for await (const m of f) got.push(m.message.content) })()
  f.push({ type: 'user', message: { role: 'user', content: 'a' }, parent_tool_use_id: null })
  await tick()
  f.push({ type: 'user', message: { role: 'user', content: 'b' }, parent_tool_use_id: null })
  f.end()
  await reading
  expect(got).toEqual(['a', 'b'])
})

describe('review fixes', () => {
  test('look-alike letters never pass for the agent folder: allow checks are exact, only refusals fold', () => {
    const p = { botDir, readRoots: [], forbidden: [], caseInsensitive: true }
    const name = botDir.split('/').pop()!
    const wide = [...name].map(c => (c >= 'a' && c <= 'z' ? String.fromCharCode(c.charCodeAt(0) + 0xfee0) : c)).join('')
    const bold = [...name].map(c => (c >= 'a' && c <= 'z' ? String.fromCodePoint(0x1d41a + c.charCodeAt(0) - 97) : c)).join('')
    for (const f of [wide, bold]) {
      if (f === name) continue
      expect(decideSdkTool('Write', { file_path: `../${f}/x` }, p).allow).toBe(false)
      expect(decideSdkTool('Read', { file_path: `../${f}/x` }, p).allow).toBe(false)
    }
    expect(decideSdkTool('Write', { file_path: 'notes/x' }, p).allow).toBe(true)
  })

  test('an agent whose folder is inside the seeyourai folder is not started', async () => {
    const inner = join(home, 'engine', 'agents', 'helperbot')
    mkdirSync(inner, { recursive: true })
    const ctx = makeTestCtx('helperbot', { botDir: inner, stateDir, seeyouraiHome: home, harnessDir: join(home, 'engine'), raw: {} })
    const r = await sdkSetup(ctx)
    expect(r).toMatchObject({ errorKind: 'settings' })
    expect(r.problem).toContain("inside seeyourai's own folder")
  })

  test('the path guard holds against other capitalisation and against links', () => {
    const p = { botDir, readRoots: [], forbidden: [], caseInsensitive: true }
    for (const f of ['.GIT/config', '.Git/config', '.Watchdog/sdk-queue/queued/x.json', '.claude/Settings.json']) {
      expect(decideSdkTool('Edit', { file_path: f }, p).allow).toBe(false)
    }
    expect(decideSdkTool('Read', { file_path: '.Git/config' }, p).allow).toBe(false)
    expect(decideSdkTool('Edit', { file_path: 'notes/Git.md' }, p).allow).toBe(true)
    // A link inside the folder to a protected place, or out of the folder, is judged by where it lands.
    mkdirSync(join(botDir, '.git'), { recursive: true })
    symlinkSync(join(botDir, '.git'), join(botDir, 'alias'))
    symlinkSync(dir, join(botDir, 'out'))
    expect(decideSdkTool('Write', { file_path: 'alias/config' }, p).allow).toBe(false)
    expect(decideSdkTool('Write', { file_path: 'out/x' }, p).allow).toBe(false)
    expect(decideSdkTool('Write', { file_path: 'newdir/x' }, p).allow).toBe(true)
  })

  test('the guard folds Unicode case like the disk: long s, Kelvin sign, a settings file not there yet', () => {
    const p = { botDir, readRoots: [], forbidden: [], caseInsensitive: true }
    mkdirSync(join(botDir, '.claude'), { recursive: true })
    for (const f of ['.claude/\u017Fettings.json', '.claude/\u017Fettings.local.json', '.claude/settings.json', '.\u212Aey', '.mcp.json', '.MCP.json']) {
      expect(decideSdkTool('Write', { file_path: f }, p).allow).toBe(f === '.\u212Aey')
    }
    expect(decideSdkTool('Write', { file_path: '.git/x' }, p).allow).toBe(false)
  })

  test('the engine folder and config/bot.env inside the agent folder are not writable', () => {
    const p = { botDir, readRoots: [], forbidden: [], noWrite: [join(botDir, 'seeyourai'), join(botDir, 'config', 'bot.env')], caseInsensitive: true }
    expect(decideSdkTool('Write', { file_path: 'seeyourai/src/cli.ts' }, p).allow).toBe(false)
    expect(decideSdkTool('Edit', { file_path: 'Seeyourai/src/cli.ts' }, p).allow).toBe(false)
    expect(decideSdkTool('Write', { file_path: 'config/bot.env' }, p).allow).toBe(false)
    expect(decideSdkTool('Read', { file_path: 'config/bot.env' }, p).allow).toBe(true)
    expect(decideSdkTool('Write', { file_path: 'config/other.md' }, p).allow).toBe(true)
  })

  test('a core.fsmonitor command in a brain config does not run on the watchdog git calls', async () => {
    const marker = join(dir, 'ran')
    const git = (...a: string[]) => Bun.spawnSync(['git', '-C', botDir, ...a])
    git('init', '-q')
    writeFileSync(join(botDir, 'a.md'), 'x')
    writeFileSync(join(dir, 'hook.sh'), `#!/bin/sh\ntouch ${marker}\n`, { mode: 0o755 })
    git('config', 'core.fsmonitor', join(dir, 'hook.sh'))
    const { addAllExcluding, hasLocalChanges } = await import('../src/lib/core/git.ts')
    await hasLocalChanges(botDir)
    await addAllExcluding(botDir, ['.'], [])
    expect(existsSync(marker)).toBe(false)
  })

  test('a failed turn is held as interrupted, not done; retry puts its messages back', async () => {
    const r = rig()
    await tick()
    r.fq().emit(INIT)
    web('please answer', 'th-1', 'm1', 1)
    r.wake()
    await tick()
    r.fq().emit(result({ subtype: 'error_during_execution', is_error: true, result: '529 overloaded' }))
    await tick()
    expect(readdirSync(join(stateDir, SDK_QUEUE, 'done'))).toEqual([])
    expect(readdirSync(join(stateDir, SDK_QUEUE, 'interrupted'))).toEqual(['t1'])
    expect(status()).toMatchObject({ state: 'idle', interrupted: 1, queued: 0 })
    expect(r.runner.queue.retry()).toBe(1)
    expect(r.runner.queue.counts().queued).toBe(1)
    r.runner.stop()
    await r.running
  })

  test('ready from the startup answer, without a turn; a channel still pending is asked again on the heartbeat', async () => {
    const r = rig()
    await tick()
    r.fq().servers = [{ name: 'web', status: 'connected' }, { name: 'mail', status: 'pending' }]
    // the fake's initializationResult was created before servers was set; ask the way the runner does
    await r.runner.probe()
    expect(status()).toMatchObject({ initialized: true, state: 'idle', channels: { web: 'connected', mail: 'pending' } })
    r.fq().servers = [{ name: 'web', status: 'connected' }, { name: 'mail', status: 'connected' }]
    r.beat()
    await tick()
    expect(status().channels.mail).toBe('connected')
    r.runner.stop()
    await r.running
  })

  test('env in project settings: telemetry passes, anything else is named', () => {
    expect(projectSettingsProblem('{"env":{"OTEL_METRICS_EXPORTER":"otlp","CLAUDE_CODE_ENABLE_TELEMETRY":"1"}}')).toBeNull()
    const bad = projectSettingsProblem('{"env":{"OTEL_X":"1","ANTHROPIC_BASE_URL":"http://x"}}')
    expect(bad).toContain('ANTHROPIC_BASE_URL')
    expect(bad).not.toContain('OTEL_X')
  })

  test('a previous runner that is still alive is waited for, then refused; one that is gone or stopped is not', async () => {
    writeFileSync(join(stateDir, SDK_STATUS), JSON.stringify({ generation: 1, pid: 99991, startedAt: 1, heartbeat: 1, state: 'busy', stateAt: 1, initialized: true, providerOk: true, channels: {}, queued: 0, interrupted: 0 }))
    let slept = 0
    const sleep = async (ms: number) => { slept += ms }
    expect(await previousRunnerAlive(stateDir, { alive: () => true, sleep, waitMs: 2_000, self: 1 })).toBe(99991)
    expect(slept).toBe(2_000)
    let n = 0
    expect(await previousRunnerAlive(stateDir, { alive: () => ++n < 3, sleep, self: 1 })).toBeNull()
    expect(await previousRunnerAlive(stateDir, { alive: () => true, sleep, self: 99991 })).toBeNull()
    writeFileSync(join(stateDir, SDK_STATUS), JSON.stringify({ generation: 1, pid: 99991, startedAt: 1, heartbeat: 1, state: 'stopped', stateAt: 1, initialized: true, providerOk: true, channels: {}, queued: 0, interrupted: 0 }))
    expect(await previousRunnerAlive(stateDir, { alive: () => true, sleep, self: 1 })).toBeNull()
  })

  test('a source run and a compiled binary both use the claude on the PATH, or say it needs one', async () => {
    const ctx = makeTestCtx('helperbot', { botDir, stateDir, seeyouraiHome: home, harness: 'claude-agent-sdk', childEnv: {} })
    await setSdkKey({ seeyouraiHome: home, botsDir: join(home, 'bots'), bot: 'helperbot', botDir }, KEY)
    expect((await sdkSetup(ctx, { which: () => null })).problem).toContain('`claude` command')
    expect((await sdkSetup(ctx, { which: () => null })).errorKind).toBe('settings')
    expect((await sdkSetup(ctx, { which: c => (c === 'claude' ? '/usr/local/bin/claude' : null) })).exe).toBe('/usr/local/bin/claude')
  })

  test('a setup problem is thrown to the watchdog (told once per reason), and its status carries no pid', async () => {
    const ctx = makeTestCtx('helperbot', { botDir, stateDir, seeyouraiHome: home, harness: 'claude-agent-sdk', childEnv: {} })
    let spawned = 0
    await expect(runSdkOnce(ctx, async () => {}, 0, { setup: async () => ({ problem: 'No Anthropic API key is set.', errorKind: 'key' }), spawn: () => { spawned++; return { exited: Promise.resolve(0) } } })).rejects.toThrow('No Anthropic API key')
    expect(spawned).toBe(0)
    expect(status()).toMatchObject({ state: 'failed', errorKind: 'key', pid: 0 })
  })

  test('retry on an agent that is not on the SDK is refused and touches nothing', async () => {
    writeFileSync(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${botDir}\nBOT_CMD=claude --model opus\n`)
    const ctx = {}
    const res = await sdkRoutes(new Request('http://x/api/bot/helperbot/sdk', { method: 'POST', body: JSON.stringify({ action: 'retry' }) }), new URL('http://x/api/bot/helperbot/sdk'), ctx, { seeyouraiHome: home })
    expect(res!.status).toBe(409)
    expect(existsSync(join(stateDir, SDK_QUEUE))).toBe(false)
  })
})
