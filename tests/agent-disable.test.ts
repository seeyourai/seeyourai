// `seeyourai agent disable` / `enable`: declared and kept, never started. Temp folders and fakes only.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { botAdminRoutes, type BotAdminOpts } from '../src/commands/bot-admin-routes.ts'
import { bringUp, disableBot, enableBot, startBot, startDetached, startFleet, type LifecycleDeps } from '../src/session/lifecycle.ts'
import { declaredBot } from '../src/agents/declared.ts'
import { launchService } from '../src/session/launch.ts'
import { createInstanceService } from '../src/instances/instances.ts'
import { messageBot } from '../src/mail/store.ts'
import { formatFleetResults, restartFleet, restartService } from '../src/session/restart.ts'
import { tickOne } from '../src/commands/tick.ts'
import { configSet, listBots } from '../src/agents/declaration.ts'
import { assertNotDisabled, AgentDisabledError, DISABLED_KEY, disabledSays, isDisabled } from '../src/agents/disabled.ts'
import type { RouteCtx } from '../src/access/require.ts'
import { botMenuItems } from '../src/ui/bot-menu.ts'
import { statusOf } from '../src/ui/bot-status.ts'
import { mkdtempSync } from './tmp'

let root: string
let home: string
let botsDir: string
let botDir: string
let sessions: Set<string>
let calls: string[]

const DECLARATION = (extra = '') => `BOT_DIR=${botDir}\nBOT_CMD='claude'\nBOT_EMOJI=x\nSLEEP_AFTER_MINUTES=30\n${extra}`
const envFile = () => join(botsDir, 'helperbot.env')
const deps = (): LifecycleDeps & { watchdogCommand: string[] } => ({
  seeyouraiHome: home, botsDir, harnessDir: join(root, 'harness'), platform: 'linux', serviceDir: join(root, 'services'), home: root,
  exec: async cmd => { calls.push(cmd.join(' ')); return { code: 3, stdout: 'inactive', stderr: '' } },
  hasSession: async s => sessions.has(s),
  killSession: async s => { calls.push(`kill ${s}`); sessions.delete(s); return true },
  newSession: async s => { calls.push(`new ${s}`); sessions.add(s); return true },
  currentSession: async () => null, sessionHome: async () => null, tmuxAvailable: () => true, sleep: async () => {}, env: {},
  ready: { which: () => '/usr/bin/claude', path: async () => null },
  watchdogCommand: ['true'],
})

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'syai-disable-'))
  home = join(root, 'home')
  botsDir = join(home, 'bots')
  botDir = join(root, 'helperbot')
  mkdirSync(botsDir, { recursive: true })
  mkdirSync(botDir, { recursive: true })
  mkdirSync(join(root, 'services'))
  mkdirSync(join(root, 'harness'))
  writeFileSync(envFile(), DECLARATION())
  sessions = new Set()
  calls = []
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('the shared check', () => {
  test('only AGENT_DISABLED=1 (or true/yes/on) disables', () => {
    for (const v of ['1', 'true', 'YES', 'on']) expect(isDisabled({ [DISABLED_KEY]: v })).toBe(true)
    for (const v of ['', '0', 'no', undefined]) expect(isDisabled({ [DISABLED_KEY]: v })).toBe(false)
    expect(isDisabled(undefined)).toBe(false)
    expect(() => assertNotDisabled('helperbot', { [DISABLED_KEY]: '1' })).toThrow(AgentDisabledError)
    expect(disabledSays('helperbot')).toContain('seeyourai agent enable helperbot')
  })
})

describe('disable', () => {
  test('stops a running agent first, keeps every other setting, and says what it did', async () => {
    sessions.add('helperbot')
    const before = readFileSync(envFile(), 'utf8')
    const out = await disableBot('helperbot', deps())
    expect(calls).toContain('kill helperbot')
    expect(sessions.has('helperbot')).toBe(false)
    const after = readFileSync(envFile(), 'utf8')
    expect(after).toContain(`${DISABLED_KEY}=1`)
    expect(after.replace(/\n?AGENT_DISABLED=1\n?/, '\n').trim()).toBe(before.trim())
    expect(out.did.join(' ')).toContain('is disabled')
    expect(existsSync(botDir)).toBe(true)
  })
  test('is idempotent, and does not stop again', async () => {
    await disableBot('helperbot', deps())
    const text = readFileSync(envFile(), 'utf8')
    calls = []
    const again = await disableBot('helperbot', deps())
    expect(again.did[0]).toContain('already disabled')
    expect(readFileSync(envFile(), 'utf8')).toBe(text)
    expect(calls.filter(c => c.startsWith('kill'))).toEqual([])
  })
  test('an agent that cannot be stopped (this is its own session) is left unchanged', async () => {
    sessions.add('helperbot')
    await expect(disableBot('helperbot', { ...deps(), currentSession: async () => 'helperbot' })).rejects.toThrow('stop it from somewhere else')
    expect(isDisabled((await declaredBot(home, 'helperbot', botsDir))!.raw)).toBe(false)
  })
  test('an unknown agent', async () => {
    await expect(disableBot('nobot', deps())).rejects.toThrow('no such agent')
  })
})

describe('every path that can start it refuses', () => {
  beforeEach(async () => { await disableBot('helperbot', deps()); calls = [] })
  test('agent start and restart-by-start: refused, naming enable, nothing launched', async () => {
    await expect(startBot('helperbot', deps())).rejects.toThrow('seeyourai agent enable helperbot')
    expect(calls.filter(c => c.startsWith('new'))).toEqual([])
  })
  test('a new agent bring-up (bringUp / the maintainer) reports not started', async () => {
    const r = await bringUp('helperbot', false, deps())
    expect(r.notStarted).toContain('is disabled')
    expect(sessions.size).toBe(0)
  })
  test('agent start --all skips it and says so', async () => {
    const lines: string[] = []
    expect(await startFleet(deps(), l => lines.push(l))).toBe(0)
    expect(lines.join('\n')).toContain('helperbot: skipped — disabled')
    expect(sessions.size).toBe(0)
  })
  test('startDetached (agent run, the service launch, every new session)', async () => {
    const d = (await declaredBot(home, 'helperbot', botsDir))!
    const ctx = { tmuxSession: 'helperbot', botDir, seeyouraiHome: home, botName: 'helperbot', raw: d.raw }
    await expect(startDetached(ctx, ['true'], async () => { calls.push('new'); return true })).rejects.toThrow('is disabled')
    expect(calls).not.toContain('new')
  })
  test('the service entry point (login, KeepAlive) starts nothing and ends', async () => {
    const d = (await declaredBot(home, 'helperbot', botsDir))!
    const logs: string[] = []
    await launchService({ botName: 'helperbot', tmuxSession: 'helperbot-disabled-test', raw: d.raw } as never, ['true'], async m => void logs.push(m), { disabledWaitMs: 1 })
    expect(logs.join(' ')).toContain('is disabled')
  })
  test('restart and a fleet restart', async () => {
    const d = (await declaredBot(home, 'helperbot', botsDir))!
    const ctx = { botName: 'helperbot', tmuxSession: 'helperbot-disabled-test', seeyouraiHome: home, botDir, raw: d.raw } as never
    const logs: string[] = []
    await expect(restartService(ctx, {}, async m => void logs.push(m))).rejects.toThrow('is disabled')
    const results = await restartFleet([ctx], async m => void logs.push(m))
    expect(results).toEqual([{ name: 'helperbot', status: 'skipped-disabled' }])
    expect(formatFleetResults(results)).toContain('helperbot')
    expect(formatFleetResults(results)).not.toContain('FAILED')
  })
  test('the tick runs nothing for it: no autosync, no schedule, no update restart', async () => {
    const d = (await declaredBot(home, 'helperbot', botsDir))!
    let autosynced = 0
    const logs: string[] = []
    await tickOne({ botName: 'helperbot', botDir, raw: d.raw } as never, { autosync: async () => void autosynced++, log: async m => void logs.push(m) })
    // Its folder is still saved (what it wrote last is not lost); nothing after that runs.
    expect([autosynced, logs]).toEqual([1, []])
  })
})

test('no copy of a disabled agent starts either', async () => {
  await disableBot('helperbot', deps())
  const raw = (await declaredBot(home, 'helperbot', botsDir))!.raw
  let started = 0
  const svc = createInstanceService({
    home, claudeBin: 'claude', selfRun: ['seeyourai'], log: () => {}, mail: { send: async () => {}, replies: async () => [] },
    tmux: { has: async () => false, start: async () => { started++; return true }, kill: async () => true, type: async () => true },
    botInfo: async () => ({ dir: botDir, declared: raw as Record<string, string> }),
  })
  const r = await svc.start({ agent: 'helperbot', task: 'sort the notes' })
  expect(r).toMatchObject({ ok: false, error: expect.stringContaining('seeyourai agent enable helperbot') })
  expect(started).toBe(0)
})

describe('enable', () => {
  test('brings it back with its settings as they were, and does not start it', async () => {
    const before = readFileSync(envFile(), 'utf8')
    await disableBot('helperbot', deps())
    calls = []
    const out = await enableBot('helperbot', deps())
    expect(readFileSync(envFile(), 'utf8').trim()).toBe(before.trim())
    expect(sessions.size).toBe(0)
    expect(out.did.join(' ')).toContain('seeyourai agent start helperbot')
    expect(isDisabled((await declaredBot(home, 'helperbot', botsDir))!.raw)).toBe(false)
  })
  test('--start starts it', async () => {
    await disableBot('helperbot', deps())
    await enableBot('helperbot', deps(), { start: true })
    expect(calls.some(c => c.startsWith('new'))).toBe(true)
  })
  test('is idempotent', async () => {
    expect((await enableBot('helperbot', deps())).did[0]).toContain('not disabled')
  })
})

describe('the state is on disk, in the declaration', () => {
  test('it survives the daemon restarting and an update (a fresh read; other settings written around it)', async () => {
    await disableBot('helperbot', deps())
    await configSet(botsDir, 'helperbot', 'BOT_EMOJI', 'y') // what an update or the settings page does
    expect(isDisabled((await declaredBot(home, 'helperbot', botsDir))!.raw)).toBe(true)
  })
  test('agent list says disabled, a running-looking list entry too', async () => {
    await disableBot('helperbot', deps())
    expect((await listBots(botsDir, home, async () => true))[0]!.status).toBe('disabled')
  })
})

describe('mail', () => {
  test('is kept in its inbox, and the sender is told it is disabled', async () => {
    await disableBot('helperbot', deps())
    const r = await messageBot(home, botsDir, 'helperbot', 'hello', { from: 'cli' })
    expect(r.disabled).toBe(true)
    expect(readdirSync(join(home, 'mail', 'helperbot', 'inbox')).length).toBe(1)
  })
  test('an enabled agent is not flagged', async () => {
    expect((await messageBot(home, botsDir, 'helperbot', 'hello', { from: 'cli' })).disabled).toBeUndefined()
  })
})

describe('the dashboard route', () => {
  const HOST = 'demo-host:4300'
  const call = async (path: string, c: RouteCtx) => {
    const req = new Request(`http://${HOST}${path}`, { method: path.endsWith('state') ? 'GET' : 'POST', headers: { host: HOST, origin: `http://${HOST}`, 'content-type': 'application/json' }, ...(path.endsWith('state') ? {} : { body: '{}' }) })
    const o = { seeyouraiHome: home, harnessDir: home, botsDir, port: 4300, deps: { lifecycle: { ...deps(), harnessDir: home } } } as unknown as BotAdminOpts
    return (await botAdminRoutes(req, new URL(req.url), { peerIp: '100.64.0.9', proofAt: Date.now(), ...c }, o)) ?? new Response('not mine', { status: 599 })
  }
  const full: RouteCtx = { access: 'full', via: 'session', signIn: true }
  test('the same access as Stop: full access only', async () => {
    const limited: RouteCtx = { access: 'login', via: 'login', signIn: true }
    for (const what of ['disable', 'enable']) expect([what, (await call(`/api/bot/helperbot/${what}`, limited)).status]).toEqual([what, 403])
    expect(isDisabled((await declaredBot(home, 'helperbot', botsDir))!.raw)).toBe(false)
  })
  test('disable, then the state says disabled (stopped, with the flag), then enable', async () => {
    expect((await call('/api/bot/helperbot/disable', full)).status).toBe(200)
    const st = await (await call('/api/bot/helperbot/state', full)).json() as { state: string; disabled?: boolean }
    expect([st.state, st.disabled]).toEqual(['stopped', true])
    expect((await call('/api/bot/helperbot/enable', full)).status).toBe(200)
    expect(((await (await call('/api/bot/helperbot/state', full)).json()) as { disabled?: boolean }).disabled).toBeUndefined()
  })
})

describe('what the pages say', () => {
  test('Disabled in the list, wherever Stopped shows; the menu offers Enable', () => {
    expect(statusOf({ running: false, disabled: true })).toBe('disabled')
    expect(statusOf({ running: false }, { bot: 'helperbot', state: 'stopped', disabled: true, detail: '', channels: [] })).toBe('disabled')
    expect(statusOf({ running: false })).toBe('stopped')
    expect(botMenuItems({ remote: false, running: false, lead: false, canMove: false, disabled: true })[2]).toContain('enable')
  })
})
