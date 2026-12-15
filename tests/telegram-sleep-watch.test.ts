// Telegram for a sleeping agent on the built-in channel: the daemon's watch, against a FAKE Bot API.
// No network and no real token.
import { describe, expect, test } from 'bun:test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { mkdtempSync } from './tmp.ts'
import { createTelegramSleepWatch, mayWake, type AccessView, type WatchAgent } from '../src/lib/channels/telegram-sleep-watch.ts'
import { telegramSleepAgents } from '../src/commands/telegram-sleep-service.ts'
import { useOwnTelegramChannel, usesOwnTelegram, usesStockTelegram } from '../src/lib/bot/channel-flags.ts'
import { sleepRefusal } from '../src/lib/bot/sleep-rules.ts'
import { hasWakeRequest, requestWake, writeSleepState, sleepStateOf } from '../src/lib/bot/sleep-state.ts'
import { useBuiltInTelegram } from '../src/commands/bot-telegram.ts'
import { readFileSync } from 'node:fs'

const TOKEN = '123456:TEST-not-a-real-token'
const OWNER = 1001
const STRANGER = 1003
const STOCK = 'claude --channels plugin:telegram@claude-plugins-official server:mail'
const OWN = 'claude --dangerously-load-development-channels server:mail server:telegram'

const dm = (id: number, from: number, text = 'hi') => ({ update_id: id, message: { from: { id: from }, chat: { id: from, type: 'private' }, text } })

function fakeApi(updates: any[]) {
  const calls: string[] = []
  let pending = [...updates]
  let conflict = false
  const fetch = async (url: string): Promise<Response> => {
    const u = new URL(url)
    expect(u.pathname.startsWith(`/bot${TOKEN}/`) || u.host === 'api.telegram.org').toBe(true)
    const method = u.pathname.split('/').pop()!
    calls.push(method === 'getUpdates' ? `getUpdates?${u.search.slice(1)}` : method)
    if (method === 'getMe') return Response.json({ ok: true, result: { username: 'helper_bot' } })
    if (conflict) return Response.json({ ok: false, error_code: 409, description: 'Conflict' }, { status: 409 })
    const off = Number(u.searchParams.get('offset') ?? 0)
    if (off) pending = pending.filter(p => p.update_id >= off)
    return Response.json({ ok: true, result: u.searchParams.has('offset') ? [] : pending })
  }
  return { fetch, calls, pendingIds: () => pending.map(p => p.update_id), push: (u: any) => pending.push(u), setConflict: (c: boolean) => { conflict = c } }
}

function setup(o: { updates: any[]; allow?: number[]; state?: 'asleep' | 'awake' | 'waking'; agents?: number }) {
  const root = mkdtempSync(join(require('node:os').tmpdir(), 'tgwatch-'))
  const api = fakeApi(o.updates)
  const logs: string[] = []
  const agents: WatchAgent[] = []
  for (let i = 0; i < (o.agents ?? 1); i++) {
    const botDir = join(root, `bot${i}`)
    mkdirSync(join(botDir, '.watchdog'), { recursive: true })
    writeSleepState(botDir, { state: o.state ?? 'asleep', at: 1, activeUntil: 1 })
    agents.push({ name: `helperbot${i}`, botDir, token: TOKEN, stateDir: join(root, `state${i}`) })
  }
  const access: AccessView = { dmPolicy: 'pairing', allowFrom: (o.allow ?? [OWNER]).map(String), groups: {} }
  const watch = createTelegramSleepWatch({
    agents: async () => agents,
    sleepState: dir => sleepStateOf(dir),
    hasWakeRequest,
    requestWake,
    readAccess: async () => access,
    fetch: api.fetch as any,
    lockDir: join(root, 'locks'),
    pid: process.pid,
    probe: { alive: () => false, command: () => '', kill: () => {} },
    log: l => logs.push(l),
  })
  return { watch, api, agents, logs, root }
}

describe('the switch to the built-in channel', () => {
  test('swaps the stock plugin for server:telegram and changes nothing else', () => {
    expect(usesStockTelegram(STOCK)).toBe(true)
    const next = useOwnTelegramChannel(STOCK)
    expect(usesStockTelegram(next)).toBe(false)
    expect(usesOwnTelegram(next)).toBe(true)
    expect(next).toContain('server:mail')
    expect(useOwnTelegramChannel(next)).toBe(next)
    expect(useOwnTelegramChannel('claude')).toBe('claude')
  })
  test('the config write picks it for a Claude Code agent (BOT_CMD in its .env)', async () => {
    const home = mkdtempSync(join(require('node:os').tmpdir(), 'tgswitch-'))
    const botsDir = join(home, 'bots')
    mkdirSync(botsDir, { recursive: true })
    writeFileSync(join(botsDir, 'helperbot.env'), `BOT_CMD="${STOCK}"\nTELEGRAM_BOT_TOKEN=${TOKEN}\n`)
    expect(await useBuiltInTelegram({ seeyouraiHome: home, botsDir, bot: 'helperbot' })).toEqual({ changed: true })
    expect(readFileSync(join(botsDir, 'helperbot.env'), 'utf8')).toContain('server:telegram')
    expect(await useBuiltInTelegram({ seeyouraiHome: home, botsDir, bot: 'helperbot' })).toEqual({ changed: false })
    const agents = await telegramSleepAgents(home, botsDir)
    expect(agents.map(a => a.name)).toEqual(['helperbot'])
  })
  test('the stock plugin is not watched', async () => {
    const home = mkdtempSync(join(require('node:os').tmpdir(), 'tgswitch-'))
    const botsDir = join(home, 'bots')
    mkdirSync(botsDir, { recursive: true })
    writeFileSync(join(botsDir, 'helperbot.env'), `BOT_CMD="${STOCK}"\nTELEGRAM_BOT_TOKEN=${TOKEN}\n`)
    expect(await telegramSleepAgents(home, botsDir)).toEqual([])
  })
})

describe('sleep rules', () => {
  test('refused for the stock plugin, with how to switch; allowed for the built-in channel', () => {
    expect(sleepRefusal(STOCK)).toContain('built-in Telegram channel')
    expect(sleepRefusal(OWN)).toBeNull()
    expect(sleepRefusal('claude')).toBeNull()
  })
})

describe('mayWake', () => {
  const access: AccessView = { dmPolicy: 'pairing', allowFrom: [String(OWNER)], groups: { '-2001': { requireMention: true, allowFrom: [String(OWNER)] } } }
  test('direct messages: only an allowed sender', () => {
    expect(mayWake(access, dm(1, OWNER), 'helper_bot')).toBe(true)
    expect(mayWake(access, dm(1, STRANGER), 'helper_bot')).toBe(false)
    expect(mayWake({ ...access, dmPolicy: 'disabled' }, dm(1, OWNER), 'helper_bot')).toBe(false)
  })
  test('groups: a known group, an allowed sender, and a mention', () => {
    const g = (from: number, text: string, entities: any[] = []) => ({ update_id: 1, message: { from: { id: from }, chat: { id: -2001, type: 'supergroup' }, text, entities } })
    expect(mayWake(access, g(OWNER, '@helper_bot hi', [{ type: 'mention', offset: 0, length: 11 }]), 'helper_bot')).toBe(true)
    expect(mayWake(access, g(OWNER, 'hi all'), 'helper_bot')).toBe(false)
    expect(mayWake(access, g(STRANGER, '@helper_bot hi', [{ type: 'mention', offset: 0, length: 11 }]), 'helper_bot')).toBe(false)
  })
})

describe('the watch', () => {
  test('an allowed message wakes the agent once, and stays at Telegram, unconfirmed, for the session to read in order', async () => {
    const t = setup({ updates: [dm(10, OWNER, 'one'), dm(11, OWNER, 'two')] })
    const first = await t.watch.tick()
    expect(first[0]).toMatchObject({ kind: 'woke', agents: ['helperbot0'] })
    expect(hasWakeRequest(t.agents[0]!.botDir)).toBe(true)
    // Nothing was confirmed: both messages are still there, in order.
    expect(t.api.pendingIds()).toEqual([10, 11])
    // Still asleep, wake not yet taken: a second look does not ask again.
    const second = await t.watch.tick()
    expect(second[0]).toMatchObject({ kind: 'held' })
  })
  test('a disallowed sender is dropped and never wakes it; an allowed one after it still does', async () => {
    const t = setup({ updates: [dm(10, STRANGER), dm(11, STRANGER)] })
    expect((await t.watch.tick())[0]).toMatchObject({ kind: 'idle', dropped: 2 })
    expect(hasWakeRequest(t.agents[0]!.botDir)).toBe(false)
    expect(t.api.pendingIds()).toEqual([])
    const t2 = setup({ updates: [dm(10, STRANGER), dm(11, OWNER), dm(12, STRANGER)] })
    expect((await t2.watch.tick())[0]).toMatchObject({ kind: 'woke', dropped: 1 })
    expect(t2.api.pendingIds()).toEqual([11, 12])
  })
  test('an awake or waking agent is not polled (its own channel does it)', async () => {
    for (const state of ['awake', 'waking'] as const) {
      const t = setup({ updates: [dm(10, OWNER)], state })
      expect((await t.watch.tick())[0]).toMatchObject({ kind: 'skipped', why: 'awake' })
      expect(t.api.calls).toEqual([])
    }
  })
  test('one poller per token: two agents sharing it are polled once, together, and only while both sleep', async () => {
    const t = setup({ updates: [dm(10, OWNER)], agents: 2 })
    const out = await t.watch.tick()
    expect(out).toHaveLength(1)
    expect(t.api.calls.filter(c => c.startsWith('getUpdates')).length).toBe(1)
    expect(out[0]).toMatchObject({ kind: 'woke', agents: ['helperbot0', 'helperbot1'] })
    writeSleepState(t.agents[1]!.botDir, { state: 'awake', at: 2 })
    expect((await t.watch.tick())[0]).toMatchObject({ kind: 'skipped', why: 'awake' })
  })
  test('two ticks at once never poll one token twice', async () => {
    const t = setup({ updates: [] })
    const [a, b] = await Promise.all([t.watch.tick(), t.watch.tick()])
    expect([...a, ...b].map(o => o.kind).sort()).toEqual(['idle', 'skipped'])
  })
  test('a live holder of the token lock is not polled over', async () => {
    const t = setup({ updates: [dm(10, OWNER)] })
    mkdirSync(join(t.root, 'locks'), { recursive: true })
    const { tokenLockPath } = await import('../channels/telegram/poller-lock.ts')
    writeFileSync(tokenLockPath(join(t.root, 'locks'), TOKEN), JSON.stringify({ pid: 4242 }))
    const watch = createTelegramSleepWatch({
      agents: async () => t.agents, sleepState: sleepStateOf, hasWakeRequest, requestWake, readAccess: async () => ({ dmPolicy: 'pairing', allowFrom: [String(OWNER)], groups: {} }),
      fetch: t.api.fetch as any, lockDir: join(t.root, 'locks'), pid: process.pid,
      probe: { alive: () => true, command: () => 'bun /x/channels/telegram/server.ts', kill: () => {} },
    })
    expect((await watch.tick())[0]).toMatchObject({ kind: 'skipped', why: 'locked' })
    expect(t.api.calls).toEqual([])
  })
  test('409 Conflict is reported once per streak, without the token, then clears', async () => {
    const t = setup({ updates: [] })
    t.api.setConflict(true)
    expect((await t.watch.tick())[0]).toMatchObject({ kind: 'conflict', first: true })
    expect((await t.watch.tick())[0]).toMatchObject({ kind: 'conflict', first: false })
    expect(t.logs).toHaveLength(1)
    expect(t.logs.join('\n')).not.toContain(TOKEN)
    t.api.setConflict(false)
    expect((await t.watch.tick())[0]).toMatchObject({ kind: 'idle' })
    expect(t.logs.join('\n')).toContain('is gone')
  })
})

describe('the long poll', () => {
  // A getUpdates that stays open until its signal aborts (or `release` answers it).
  function hanging(t: ReturnType<typeof setup>, agents: WatchAgent[], checkMs = 5) {
    const calls: string[] = []
    let signal: AbortSignal | undefined
    const fetch = async (url: string, init?: RequestInit): Promise<Response> => {
      const u = new URL(url)
      const method = u.pathname.split('/').pop()!
      calls.push(method === 'getUpdates' ? `getUpdates?${u.search.slice(1)}` : method)
      if (method === 'getMe') return Response.json({ ok: true, result: { username: 'helper_bot' } })
      signal = init?.signal ?? undefined
      return await new Promise<Response>((_, reject) => {
        signal?.addEventListener('abort', () => reject(new Error('aborted')))
      })
    }
    const watch = createTelegramSleepWatch({
      agents: async () => agents, sleepState: sleepStateOf, hasWakeRequest, requestWake,
      readAccess: async () => ({ dmPolicy: 'pairing', allowFrom: [String(OWNER)], groups: {} }),
      fetch: fetch as any, lockDir: join(t.root, 'locks'), pid: process.pid,
      probe: { alive: () => false, command: () => '', kill: () => {} }, checkMs,
    })
    return { watch, calls }
  }
  const lockFiles = (t: ReturnType<typeof setup>) => require('node:fs').existsSync(join(t.root, 'locks')) ? require('node:fs').readdirSync(join(t.root, 'locks')) : []

  test('the main poll is a long poll (timeout=25, limit=100); the confirming call stays short', async () => {
    const t = setup({ updates: [dm(10, STRANGER)] })
    await t.watch.tick()
    expect(t.api.calls.filter(c => c.startsWith('getUpdates'))).toEqual(['getUpdates?timeout=25&limit=100', 'getUpdates?offset=11&limit=1&timeout=0'])
  })
  test('leaving asleep mid-poll aborts it, releases the lock, confirms nothing', async () => {
    const t = setup({ updates: [] })
    const h = hanging(t, t.agents)
    const tick = h.watch.tick()
    await new Promise(r => setTimeout(r, 20))
    expect(lockFiles(t).length).toBe(1)
    writeSleepState(t.agents[0]!.botDir, { state: 'waking', at: 2 })
    expect((await tick)[0]).toMatchObject({ kind: 'skipped', why: 'awake' })
    expect(lockFiles(t).length).toBe(0)
    expect(h.calls.filter(c => c.startsWith('getUpdates'))).toEqual(['getUpdates?timeout=25&limit=100'])
  })
  test('a wake request mid-poll aborts it too', async () => {
    const t = setup({ updates: [] })
    const h = hanging(t, t.agents)
    const tick = h.watch.tick()
    await new Promise(r => setTimeout(r, 20))
    requestWake(t.agents[0]!.botDir, 'someone asked')
    expect((await tick)[0]).toMatchObject({ kind: 'skipped', why: 'awake' })
    expect(lockFiles(t).length).toBe(0)
  })
  test('stop() aborts an open poll', async () => {
    const t = setup({ updates: [] })
    const h = hanging(t, t.agents, 60_000)
    const tick = h.watch.tick()
    await new Promise(r => setTimeout(r, 20))
    h.watch.stop()
    expect((await tick)[0]).toMatchObject({ kind: 'skipped', why: 'awake' })
    expect(lockFiles(t).length).toBe(0)
  })
  test('while a poll is open, another tick sees it busy', async () => {
    const t = setup({ updates: [] })
    const h = hanging(t, t.agents, 60_000)
    const first = h.watch.tick()
    await new Promise(r => setTimeout(r, 20))
    expect((await h.watch.tick())[0]).toMatchObject({ kind: 'skipped', why: 'busy' })
    h.watch.stop()
    await first
  })
})

