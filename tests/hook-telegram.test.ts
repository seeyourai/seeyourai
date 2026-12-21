// Telegram for an agent on Antigravity, Grok Build or Codex (src/harness/shared/hook-telegram.ts): the config
// renders our telegram server only for an agent with its own token, the token goes to the 0600 state file and
// never into the tool's config, a message from an allowed sender lands in the agent inbox (as mail and web do),
// a stranger's does not, and one poller per token holds. A FAKE Bot API; no real token, no network.
import { afterEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startTelegramChannel, type TelegramChannel } from '../channels/telegram/telegram.ts'
import type { Update } from '../channels/telegram/bot-api.ts'
import { tokenLockPath, tryTokenLock, type ProcessProbe } from '../channels/telegram/poller-lock.ts'
import { hookChannels, hookServerEntry, hookTelegramOn } from '../src/harness/shared/hook-telegram.ts'
import { provisionAgyFolder } from '../src/harness/antigravity/run.ts'
import { provisionCodexFolder } from '../src/harness/codex/run.ts'
import { provisionGrokFolder } from '../src/harness/grok/run.ts'
import { provisionTelegramEnv } from '../src/commands/bot-folder.ts'
import { unexpectedExtensions } from '../src/harness/grok/program.ts'
import { PLUGIN_DIR } from '../src/harness/antigravity/program.ts'
import { makeTestCtx } from './fixtures/test-ctx.ts'
import { mkdtempSync } from './tmp'

const TOKEN = '123456:TEST-not-a-real-token'
const ADMIN = '1001'
const STRANGER = '1003'
const ROOT = 'http://fake-bot-api.invalid'
const nobodyElse: ProcessProbe = { alive: () => false, command: () => '', kill: () => {} }

interface Call { method: string; params: Record<string, any> }

function fakeBotApi() {
  const calls: Call[] = []
  const watchers: (() => void)[] = []
  let queue: Update[] = []
  let wakePoll: (() => void) | null = null
  let updateId = 1
  const changed = () => watchers.splice(0).forEach(w => w())
  const ok = (result: unknown) => Response.json({ ok: true, result })
  const fetch = async (url: string, init?: RequestInit): Promise<Response> => {
    const method = new URL(url).pathname.split('/').pop()!
    const params = typeof init?.body === 'string' ? JSON.parse(init.body) : {}
    calls.push({ method, params })
    changed()
    if (method === 'getMe') return ok({ id: 1, is_bot: true, username: 'helper_bot' })
    if (method === 'getUpdates') {
      while (!queue.length) {
        await new Promise<void>((resolve, reject) => {
          wakePoll = resolve
          init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
        })
      }
      const out = queue
      queue = []
      return ok(out)
    }
    if (method === 'sendMessage') return ok({ message_id: 900, date: 0, chat: { id: Number(params.chat_id), type: 'private' } })
    return ok(true)
  }
  return {
    calls,
    fetch,
    push(u: Omit<Update, 'update_id'>) {
      queue.push({ update_id: updateId++, ...u })
      wakePoll?.()
    },
    named: (m: string) => calls.filter(c => c.method === m),
    async waitFor(pred: (c: Call) => boolean): Promise<Call> {
      for (;;) {
        const hit = calls.find(pred)
        if (hit) return hit
        await new Promise<void>(r => watchers.push(r))
      }
    },
  }
}

function fakeSession() {
  let onData: (chunk: string) => void = () => {}
  const sent: any[] = []
  return {
    sent,
    stdin: { on: (_e: 'data', fn: (c: Buffer | string) => void) => { onData = fn as (c: string) => void } },
    stdout: { write: (s: string) => { sent.push(JSON.parse(s)); return true }, once: () => {} },
    feed: (msg: object) => onData(JSON.stringify(msg) + '\n'),
  }
}

/** An injected clock: now() is set by the test, every sleep() waits until advance(). */
function fakeClock(start = 1_700_000_000_000) {
  let t = start
  const sleeping: { ms: number; wake: () => void }[] = []
  const watchers: (() => void)[] = []
  return {
    now: () => t,
    set: (ms: number) => { t = ms },
    sleep(ms: number) {
      return new Promise<void>(wake => {
        sleeping.push({ ms, wake })
        watchers.splice(0).forEach(w => w())
      })
    },
    async nextSleep(): Promise<number> {
      while (!sleeping.length) await new Promise<void>(r => watchers.push(r))
      return sleeping[0]!.ms
    },
    advance() {
      const s = sleeping.shift()
      if (s) { t += s.ms; s.wake() }
    },
  }
}

const dirs: string[] = []
const running: TelegramChannel[] = []
afterEach(async () => {
  for (const ch of running.splice(0)) await ch.stop()
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})


async function start(access: Record<string, unknown>) {
  const dir = mkdtempSync(join(tmpdir(), 'syai-tghook-'))
  dirs.push(dir)
  const stateDir = join(dir, 'state')
  mkdirSync(stateDir, { recursive: true })
  writeFileSync(join(stateDir, 'access.json'), JSON.stringify(access))
  const api = fakeBotApi()
  const session = fakeSession()
  const clock = fakeClock()
  const inbox = join(dir, 'agent-inbox')
  const ch = await startTelegramChannel({
    env: { PATH: process.env.PATH, TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_STATE_DIR: stateDir, TELEGRAM_LOCK_DIR: join(dir, 'locks'), TELEGRAM_CHAT_ID: ADMIN, BOT_NAME: 'helperbot', BOT_CHANNEL_DELIVERY: 'hook', BOT_AGENT_INBOX: inbox },
    fetch: api.fetch, apiRoot: ROOT, now: clock.now, sleep: ms => clock.sleep(ms), log: () => {}, stdin: session.stdin, stdout: session.stdout,
    pid: 4242, probe: nobodyElse, readySettleMs: 0, readyFallbackMs: 1_000_000_000,
  })
  running.push(ch)
  session.feed({ jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } } })
  session.feed({ jsonrpc: '2.0', method: 'notifications/initialized' })
  return { api, session, inbox }
}
const dm = (from: string, text: string, id = 77): Omit<Update, 'update_id'> => ({
  message: { message_id: id, date: 1_700_000_000, chat: { id: Number(from), type: 'private' }, from: { id: Number(from), username: `user${from}` }, text },
})
const waiting = (inbox: string) => (existsSync(inbox) ? readdirSync(inbox).filter(f => f.endsWith('.json')) : [])

describe('hook delivery', () => {
  test('a message from an allowed sender lands in the agent inbox, not as a channel notification', async () => {
    const { api, session, inbox } = await start({ dmPolicy: 'pairing', allowFrom: [ADMIN], groups: {}, pending: {} })
    api.push(dm(ADMIN, 'hello there'))
    for (let i = 0; i < 200 && !waiting(inbox).length; i++) await new Promise(r => setTimeout(r, 10))
    const files = waiting(inbox)
    expect(files).toHaveLength(1)
    const m = JSON.parse(readFileSync(join(inbox, files[0]!), 'utf8'))
    expect(m.source).toBe('telegram')
    expect(m.content).toBe('hello there')
    expect(m.meta.chat_id).toBe(ADMIN)
    expect(session.sent.filter(x => x.method === 'notifications/claude/channel')).toHaveLength(0)
  })
  test('a stranger is not let in: nothing in the inbox', async () => {
    const { api, inbox } = await start({ dmPolicy: 'allowlist', allowFrom: [ADMIN], groups: {}, pending: {} })
    api.push(dm(STRANGER, 'let me in'))
    await new Promise(r => setTimeout(r, 150))
    expect(waiting(inbox)).toEqual([])
  })
})

describe('the poller lock', () => {
  test('a live telegram server holding the token keeps a second one off it', () => {
    const dir = mkdtempSync(join(tmpdir(), 'syai-tglock-'))
    dirs.push(dir)
    const path = tokenLockPath(dir, TOKEN)
    expect(tryTokenLock(path, { pid: 111, bot: 'helperbot' } as any, nobodyElse)).toEqual({ ok: true })
    const alive: ProcessProbe = { alive: () => true, command: () => 'bun /opt/sya/channels/telegram/server.ts', kill: () => {} }
    const second = tryTokenLock(path, { pid: 222, bot: 'otherbot' } as any, alive)
    expect(second.ok).toBe(false)
  })
})

describe('the real provision path writes the token file', () => {
  test('antigravity, codex and grok each write 0600 .env with the token, and rewrite it when the token changes', async () => {
    for (const harness of ['antigravity', 'codex', 'grok'] as const) {
      const dir = mkdtempSync(join(tmpdir(), `syai-tgprov-${harness}-`))
      dirs.push(dir)
      const mk = (token: string) => makeTestCtx(`${harness}bot`, { botDir: dir, harnessDir: '/opt/sya', harness, botCmd: harness, raw: { TELEGRAM_BOT_TOKEN: token }, telegramStateDir: join(dir, 'tg') })
      const run = (c: ReturnType<typeof mk>) => harness === 'antigravity' ? provisionAgyFolder(c, async () => {}, '/opt/sya/bin/seeyourai') : harness === 'codex' ? provisionCodexFolder(c, async () => {}, { launcher: '/x' }) : provisionGrokFolder(c, async () => {}, { launcher: '/x', home: dir })
      await run(mk(TOKEN))
      const file = join(dir, 'tg', '.env')
      expect(readFileSync(file, 'utf8')).toContain(`TELEGRAM_BOT_TOKEN=${TOKEN}`)
      expect(statSync(file).mode & 0o777).toBe(0o600)
      await run(mk('999:NEW-not-real'))
      expect(readFileSync(file, 'utf8')).toContain('TELEGRAM_BOT_TOKEN=999:NEW-not-real')
    }
  })
})

describe('config', () => {
  const withToken = { TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_CHAT_ID: ADMIN }
  test('hookChannels adds telegram only for these tools with a token of their own', () => {
    expect(hookChannels(['mail', 'web'], { harness: 'antigravity', raw: withToken })).toEqual(['mail', 'web', 'telegram'])
    expect(hookChannels(['mail', 'web'], { harness: 'antigravity', raw: {} })).toEqual(['mail', 'web'])
    expect(hookChannels(['mail', 'web'], { harness: 'ollama', raw: withToken })).toEqual(['mail', 'web'])
    expect(hookTelegramOn({ harness: undefined, raw: withToken })).toBe(false)
    expect(hookServerEntry('web', { telegramStateDir: '/s' }, { command: 'x' } as { command: string; env?: Record<string, string> })).toEqual({ command: 'x' })
    expect(hookServerEntry('telegram', { telegramStateDir: '/s' }, { command: 'x' } as { command: string; env?: Record<string, string> })).toEqual({ command: 'x', env: { TELEGRAM_STATE_DIR: '/s' } })
  })
  test('antigravity: the plugin has the telegram server with the real state folder, and no token anywhere in it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'syai-tgagy-'))
    dirs.push(dir)
    const ctx = makeTestCtx('agybot', { botDir: dir, harnessDir: '/opt/sya', harness: 'antigravity', botCmd: 'agy', raw: withToken })
    await provisionAgyFolder(ctx, async () => {}, '/opt/sya/bin/seeyourai')
    const text = readFileSync(join(dir, PLUGIN_DIR, 'mcp_config.json'), 'utf8')
    const servers = JSON.parse(text).mcpServers
    expect(Object.keys(servers)).toEqual(['mail', 'web', 'telegram'])
    expect(servers.telegram.env.TELEGRAM_STATE_DIR).toBe(ctx.telegramStateDir)
    expect(servers.mail.env).toBeUndefined()
    expect(text).not.toContain(TOKEN)
  })
  test('antigravity without a token: no telegram server', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'syai-tgagy-'))
    dirs.push(dir)
    const ctx = makeTestCtx('agybot', { botDir: dir, harnessDir: '/opt/sya', harness: 'antigravity', botCmd: 'agy' })
    await provisionAgyFolder(ctx, async () => {}, '/opt/sya/bin/seeyourai')
    expect(Object.keys(JSON.parse(readFileSync(join(dir, PLUGIN_DIR, 'mcp_config.json'), 'utf8')).mcpServers)).toEqual(['mail', 'web'])
  })
  test('codex and grok: the same, in their own files', async () => {
    for (const harness of ['codex', 'grok'] as const) {
      const dir = mkdtempSync(join(tmpdir(), `syai-tg${harness}-`))
      dirs.push(dir)
      const ctx = makeTestCtx(`${harness}bot`, { botDir: dir, harnessDir: '/opt/sya', harness, botCmd: harness, raw: withToken })
      if (harness === 'codex') await provisionCodexFolder(ctx, async () => {}, { launcher: '/opt/sya/bin/seeyourai' })
      else await provisionGrokFolder(ctx, async () => {}, { launcher: '/opt/sya/bin/seeyourai', home: dir })
      const file = readFileSync(join(dir, harness === 'codex' ? '.codex/config.toml' : '.grok/config.toml'), 'utf8')
      expect(file).toContain('mcp_servers.telegram')
      expect(file).toContain(ctx.telegramStateDir)
      expect(file).not.toContain(TOKEN)
    }
  })
  test('grok: our telegram server from the project file passes the launch check only when the agent has a token', () => {
    const dir = '/srv/bots/helper'
    const seen = { mcpServers: [{ name: 'telegram', source: { type: 'configToml', path: `${dir}/.grok/config.toml` } }] }
    expect(unexpectedExtensions(seen, dir)).toEqual(['MCP server telegram'])
    expect(unexpectedExtensions({ mcpServers: [{ ...seen.mcpServers[0], args: ['/opt/sya/channels/telegram/server.ts'] }] }, dir, { telegram: true })).toEqual([])
    expect(unexpectedExtensions({ mcpServers: [{ name: 'telegram', args: ['x/telegram'], source: { type: 'configToml', path: `${dir}/sub/.grok/config.toml` } }] }, dir, { telegram: true })).toEqual(['MCP server telegram'])
    expect(unexpectedExtensions({ mcpServers: [{ name: 'telegram', source: { type: 'claudeJson', path: '/h/.claude.json' } }] }, dir, { telegram: true })).toEqual(['MCP server telegram'])
  })
  test('the token is written 0600 to the state folder for these tools only', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'syai-tgenv-'))
    dirs.push(dir)
    const ctx = makeTestCtx('agybot', { botDir: dir, harness: 'antigravity', botCmd: 'agy', raw: withToken })
    await provisionTelegramEnv(ctx)
    const file = join(ctx.telegramStateDir, '.env')
    expect(readFileSync(file, 'utf8')).toBe(`TELEGRAM_BOT_TOKEN=${TOKEN}\nTELEGRAM_CHAT_ID=${ADMIN}\n`)
    expect(statSync(file).mode & 0o777).toBe(0o600)
    const other = makeTestCtx('olbot', { botDir: dir, harness: 'ollama' as any, botCmd: 'claude', raw: withToken })
    await provisionTelegramEnv(other)
    expect(existsSync(join(other.telegramStateDir, '.env'))).toBe(false)
  })
})
