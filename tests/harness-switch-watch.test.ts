// After "Switch & restart": the agent must come up and answer a hidden test message within 5 minutes, or it is
// switched back and the owner is told. Real .env files and the real web route; the clock, the screen and the
// test message are fakes.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { webRoute } from '../src/commands/web-routes.ts'
import { createSwitchWatch, readSwitchRecord, realSwitchWatchDeps, switchStatusOf, SWITCH_DEADLINE_MS, SWITCH_HARD_CAP_MS, ownLines, type SwitchWatchDeps } from '../src/commands/harness-switch-watch.ts'
import { appendMessage, appendThreadLine, listThreads, SWITCH_CHECK_THREAD } from '../src/commands/chat.ts'
import { feedItemOf } from '../src/commands/chat-feed.ts'
import type { BotNow } from '../src/commands/bot-ready.ts'
import type { HarnessProbe } from '../src/commands/bot-harness.ts'
import { parseEnvFile } from '../src/lib/bot/env-file.ts'
import { providerStateDir } from '../src/lib/bot/provider.ts'
import { hasTrustGrant, writeTrustGrant } from '../src/lib/harness/trust-grant.ts'
import { mkdtempSync } from './tmp'

const CLAUDE_CMD = 'claude --model opus --strict-mcp-config --mcp-config .mcp.json'
const probe: HarnessProbe = { which: bin => `/usr/bin/${bin}`, ollama: async () => false }
let home: string
let clock: number
let restarts: string[]
let route: ReturnType<typeof webRoute>
let state: string

let T0 = 0
const up = (over: Partial<BotNow> = {}): BotNow => ({ state: 'ready', detail: 'Ready.', session: 'helperbot', ageSec: 5, channels: [], ...over })

beforeEach(async () => {
  home = mkdtempSync(join(tmpdir(), 'syai-switch-'))
  mkdirSync(join(home, 'bots'), { recursive: true })
  mkdirSync(join(home, 'bot'), { recursive: true })
  writeFileSync(join(home, 'bot', '.mcp.json'), '{"mcpServers":{"web":{"command":"bun"}}}')
  writeFileSync(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${home}/bot\nBOT_CMD='${CLAUDE_CMD}'\n`)
  restarts = []
  route = webRoute({
    port: 0, botsDir: join(home, 'bots'), seeyouraiHome: home, harnessDir: '/opt/bh', hasSession: async () => false,
    botAdmin: { harnessProbe: probe, userHome: home, restartAgent: async b => { restarts.push(b); return { ok: true } } },
  })
  state = providerStateDir(home, 'helperbot')
  await route(new Request('http://localhost/api/bot/helperbot/harness', { method: 'POST', body: JSON.stringify({ harness: 'grok', restart: true }) }))
  T0 = readSwitchRecord(state)!.at // the route stamps it with the real clock
  clock = T0
})
afterEach(() => rmSync(home, { recursive: true, force: true }))

const envVars = () => parseEnvFile(readFileSync(join(home, 'bots', 'helperbot.env'), 'utf8'))
const status = async (ctx?: Parameters<typeof route>[1]) => {
  const r = (await route(new Request('http://localhost/api/bot/helperbot/harness/switch'), ctx))!
  return { code: r.status, body: (await r.json()) as Record<string, any> }
}

interface Fake { deps: SwitchWatchDeps; told: string[]; sent: string[]; answered: Set<string>; now: BotNow | null; usage: string | null }
function fake(): Fake {
  const f: Fake = { told: [], sent: [], answered: new Set(), now: up(), usage: null, deps: undefined as never }
  f.deps = {
    home, botsDir: join(home, 'bots'), harnessDir: '/opt/bh', now: () => clock, probe,
    ready: async () => f.now,
    readAiSetup: async () => ({ computer: 'demo-host', readAt: new Date(clock).toISOString(), tools: f.usage ? [{ id: 'grok', installed: { version: null }, signedIn: { account: null, plan: null }, models: [], usage: [{ windowLabel: 'weekly', remainingPct: 0, resetsAt: null } as never] }] : [] }),
    restart: async b => { restarts.push(`back:${b}`); return { ok: true } },
    notify: async (_b, text) => { f.told.push(text) },
    sendCanary: async () => { f.sent.push('c1'); return 'c1' },
    canaryAnswered: async (_b, id) => f.answered.has(id),
    log: () => {},
  }
  return f
}

describe('a switch leaves a record', () => {
  test('from, model, to and a five minute deadline, outside the agent folder', () => {
    expect(restarts).toEqual(['helperbot'])
    expect(readSwitchRecord(state)).toEqual({ from: 'claude-code', fromModel: 'opus', to: 'grok', model: null, at: T0, deadline: T0 + SWITCH_HARD_CAP_MS })
    expect(state.startsWith(join(home, 'bot'))).toBe(false)
  })
  test('the page reads it: starting, then working once the test message is out', async () => {
    expect((await status()).body).toMatchObject({ status: 'starting', to: 'grok' })
    const f = fake()
    await createSwitchWatch(f.deps).tick()
    expect((await status()).body).toMatchObject({ status: 'working' })
  })
  test('same gate as the other harness routes', async () => {
    expect((await status({ access: 'login' })).code).toBe(403)
  })
})

describe('the watcher', () => {
  test('ready and the test message answered: success, the record is gone, nobody is told', async () => {
    const f = fake()
    const w = createSwitchWatch(f.deps)
    clock += 20_000
    await w.tick()
    expect(f.sent).toEqual(['c1'])
    await w.tick()
    expect(readSwitchRecord(state)).not.toBeNull() // no answer yet
    f.answered.add('c1')
    await w.tick()
    expect(readSwitchRecord(state)).toBeNull()
    expect(f.told).toEqual([])
    expect(envVars().BOT_CMD).toContain('grok')
    expect((await status()).body).toEqual({ bot: 'helperbot', status: 'none' })
  })

  test('the old tool\'s session, not yet restarted, is not counted as the switch working', async () => {
    const f = fake()
    f.now = up({ ageSec: 3600 })
    clock += 20_000
    await createSwitchWatch(f.deps).tick()
    expect(f.sent).toEqual([])
  })

  test('no answer by the deadline: switched back, restarted, the owner told why, the record deleted', async () => {
    const f = fake()
    const w = createSwitchWatch(f.deps)
    await w.tick() // asks
    for (let i = 0; i < 5; i++) { clock += 60_000; await w.tick() } // five minutes after the test message went out
    expect(envVars().BOT_CMD).toContain('claude')
    expect(envVars().BOT_CMD).toContain('--model opus')
    expect(restarts).toEqual(['helperbot', 'back:helperbot'])
    expect(f.told).toEqual(['Switched helperbot back to Claude: Grok Build did not answer within 5 minutes.'])
    expect(readSwitchRecord(state)).toBeNull()
    expect((await status()).body).toMatchObject({ status: 'switched-back', reason: 'Grok Build did not answer within 5 minutes' })
  })

  test('stuck on its sign-in: switched back at once, long before the deadline', async () => {
    const f = fake()
    f.now = up({ state: 'stuck', stuck: 'login', detail: 'Sign in.' })
    await createSwitchWatch(f.deps).tick()
    expect(f.told).toEqual(['Switched helperbot back to Claude: Grok Build is stuck on its sign-in.'])
    expect(restarts).toContain('back:helperbot')
  })

  test('its plan is used up: switched back with that reason', async () => {
    const f = fake()
    f.usage = 'spent'
    await createSwitchWatch(f.deps).tick()
    expect(f.told[0]).toMatch(/^Switched helperbot back to Claude: Grok Build plan used up/)
  })

  test('exited: a session that is gone after the grace time is a failure, not before', async () => {
    const f = fake()
    f.now = up({ state: 'stopped', detail: 'Not running.', ageSec: null })
    const w = createSwitchWatch(f.deps)
    clock += 30_000
    await w.tick()
    expect(f.told).toEqual([])
    clock += 120_000
    await w.tick()
    expect(f.told).toEqual(['Switched helperbot back to Claude: Grok Build is not running.'])
  })

  test('answered just before the timer runs out: success', async () => {
    const f = fake()
    const w = createSwitchWatch(f.deps)
    await w.tick()
    for (let i = 0; i < 4; i++) { clock += 60_000; await w.tick() }
    clock += 59_000
    f.answered.add('c1')
    await w.tick()
    expect(f.told).toEqual([])
    expect(readSwitchRecord(state)).toBeNull()
  })

  test('a long gap between ticks (the computer slept) past the deadline with the answer there: success, not a rollback', async () => {
    const f = fake()
    const w = createSwitchWatch(f.deps)
    await w.tick()
    clock += SWITCH_DEADLINE_MS + 60 * 60_000
    f.answered.add('c1')
    f.now = null
    await w.tick()
    expect(f.told).toEqual([])
    expect(readSwitchRecord(state)).toBeNull()
  })

  test('a long gap with no answer: the answer timer starts over once, then it rolls back', async () => {
    const f = fake()
    const w = createSwitchWatch(f.deps)
    await w.tick()
    clock += 6 * 60_000 // asleep; still inside the hard cap
    await w.tick()
    expect(f.told).toEqual([])
    for (let i = 0; i < 5; i++) { clock += 60_000; await w.tick() }
    expect(f.told).toHaveLength(1)
  })

  test('a test message that can never be sent ends at the hard cap', async () => {
    const f = fake()
    f.now = up({ state: 'starting', detail: 'Starting.' })
    const w = createSwitchWatch(f.deps)
    for (let i = 0; i < 14; i++) { clock += 60_000; await w.tick() }
    expect(f.told).toEqual([])
    clock += 60_000
    await w.tick()
    expect(f.told).toEqual(['Switched helperbot back to Claude: Grok Build did not come up within 15 minutes.'])
  })

  test('ready but its start time unknown: no test message, and the cap says why', async () => {
    const f = fake()
    f.now = up({ ageSec: null })
    const w = createSwitchWatch(f.deps)
    for (let i = 0; i < 15; i++) { clock += 60_000; await w.tick() }
    expect(f.sent).toEqual([])
    expect(f.told[0]).toContain('when its session started is unknown')
  })

  test('if the record changed meanwhile (a newer switch), this tick leaves it alone', async () => {
    const f = fake()
    f.deps.sendCanary = async () => { writeFileSync(join(state, 'harness-switch.json'), JSON.stringify({ ...readSwitchRecord(state)!, at: T0 + 1000, deadline: T0 + 1000 + SWITCH_HARD_CAP_MS })); return 'c1' }
    await createSwitchWatch(f.deps).tick()
    expect(readSwitchRecord(state)!.at).toBe(T0 + 1000)
    expect(readSwitchRecord(state)!.canary).toBeUndefined()
  })

  test('a daemon restart midway: a new watcher picks the record up, and rolls back when the time is already up', async () => {
    const f = fake()
    await createSwitchWatch(f.deps).tick() // the first daemon asks, then is gone
    expect(readSwitchRecord(state)!.canary).toEqual({ id: 'c1', at: clock })
    clock += SWITCH_DEADLINE_MS + 1000
    const g = fake()
    await createSwitchWatch(g.deps).tick()
    expect(g.told).toHaveLength(1)
    expect(g.sent).toEqual([]) // no second test message
    expect(readSwitchRecord(state)).toBeNull()
    expect(envVars().BOT_CMD).toContain('claude')
  })

  test('a daemon restart midway, in time: the new watcher goes on and succeeds', async () => {
    const f = fake()
    await createSwitchWatch(f.deps).tick()
    clock += 60_000
    const g = fake()
    g.answered.add('c1')
    await createSwitchWatch(g.deps).tick()
    expect(g.told).toEqual([])
    expect(readSwitchRecord(state)).toBeNull()
  })
})

describe('a second switch while one is pending', () => {
  const post = (b: unknown) => route(new Request('http://localhost/api/bot/helperbot/harness', { method: 'POST', body: JSON.stringify(b) }))
  test('keeps the original way back', async () => {
    await post({ harness: 'codex', restart: true })
    expect(readSwitchRecord(state)).toMatchObject({ from: 'claude-code', fromModel: 'opus', to: 'codex' })
  })
  test('a change with no restart ends the check', async () => {
    await post({ harness: 'codex', restart: false })
    expect(readSwitchRecord(state)).toBeNull()
  })
  test('so does a model change with no restart', async () => {
    await route(new Request('http://localhost/api/bot/helperbot/model', { method: 'POST', body: JSON.stringify({ model: 'grok-9.0' }) }))
    expect(readSwitchRecord(state)).toBeNull()
  })
})

describe('the hidden test message', () => {
  test('notices the web server wrote are not an answer (real replyAfter)', async () => {
    const d = realSwitchWatchDeps({ home, botsDir: join(home, 'bots'), harnessDir: '/opt/bh', restart: async () => ({ ok: true }) })
    const id = await d.sendCanary('helperbot')
    const line = (extra: object) => appendThreadLine(home, 'helperbot', SWITCH_CHECK_THREAD, { direction: 'out', text: 'No answer yet.', ts: new Date().toISOString(), id: Math.random().toString(16).slice(2, 10), ...extra })
    await line({ undelivered: true })
    await line({ unmatched: [id] })
    await line({ unsure: [id] })
    expect(await d.canaryAnswered('helperbot', id)).toBe(false)
    await line({ fallback_for: [id], text: 'OK' }) // the agent forgot the reply tool: still its answer
    expect(await d.canaryAnswered('helperbot', id)).toBe(true)
  })
  test('a plain reply counts too', async () => {
    const d = realSwitchWatchDeps({ home, botsDir: join(home, 'bots'), harnessDir: '/opt/bh', restart: async () => ({ ok: true }) })
    const id = await d.sendCanary('helperbot')
    await appendThreadLine(home, 'helperbot', SWITCH_CHECK_THREAD, { direction: 'out', text: 'OK', ts: new Date().toISOString(), id: 'abcd1111' })
    expect(await d.canaryAnswered('helperbot', id)).toBe(true)
    expect(ownLines([{ direction: 'out', text: 'x', undelivered: true } as never])).toEqual([])
  })
  test('is sent and read on its own thread, which is in no thread list and no phone feed', async () => {
    const d = realSwitchWatchDeps({ home, botsDir: join(home, 'bots'), harnessDir: '/opt/bh', restart: async () => ({ ok: true }) })
    await appendMessage(home, 'helperbot', 'main', 'in', 'hello')
    const id = await d.sendCanary('helperbot')
    expect(await d.canaryAnswered('helperbot', id)).toBe(false)
    const reply = await appendThreadLine(home, 'helperbot', SWITCH_CHECK_THREAD, { direction: 'out', text: 'OK', ts: new Date().toISOString(), id: 'abcd1234' })
    expect(await d.canaryAnswered('helperbot', id)).toBe(true)
    expect((await listThreads(home, 'helperbot')).map(t => t.id)).toEqual(['main'])
    expect(feedItemOf('helperbot', SWITCH_CHECK_THREAD, reply)).toBeNull()
    expect(feedItemOf('helperbot', 'main', reply)).not.toBeNull()
  })
})

describe('a trust grant is never kept inside the agent folder', () => {
  test('refused to write, and not honoured if one is there', () => {
    const botDir = join(home, 'bot')
    const inside = join(botDir, 'state')
    expect(() => writeTrustGrant(inside, botDir, 'grok', 1000)).toThrow('inside the agent folder')
    mkdirSync(inside, { recursive: true })
    writeFileSync(join(inside, 'trust-grant.json'), JSON.stringify({ harness: 'grok', dir: botDir, at: 1000 }))
    expect(hasTrustGrant(inside, botDir, 'grok', 1000)).toBe(false)
    // A link into the folder is the same place.
    symlinkSync(botDir, join(home, 'alias'))
    expect(() => writeTrustGrant(join(home, 'alias', 'more'), botDir, 'grok', 1000)).toThrow('inside the agent folder')
    // Outside, it works.
    expect(() => writeTrustGrant(join(home, 'outside'), botDir, 'grok', 1000)).not.toThrow()
  })
})

test('switchStatusOf with nothing says none', () => {
  expect(switchStatusOf(join(home, 'nowhere'))).toEqual({ status: 'none' })
})
