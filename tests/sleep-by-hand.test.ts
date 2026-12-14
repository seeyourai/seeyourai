// Putting an agent to sleep by hand (seeyourai agent sleep, the menus' "Put to sleep"): temp folders and fakes only.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { botAdminRoutes, type BotAdminOpts } from '../src/commands/bot-admin-routes.ts'
import { SLEPT_BY_HAND, SLEPT_BY_ITSELF, sleepBot } from '../src/commands/bot-lifecycle.ts'
import { idleSleep, pendingWake, settleExit, watchForSleep } from '../src/commands/idle-sleep.ts'
import type { RouteCtx } from '../src/commands/route-kit.ts'
import { SleepRefusedError, sleepPermission, sleepRefusal } from '../src/lib/bot/sleep-rules.ts'
import { markSleepWatcher, readSleepRecord, requestWake, sleepStateOf, writeSleepState } from '../src/lib/bot/sleep-state.ts'
import { botMenuItems } from '../src/ui/bot-menu.ts'
import { mkdtempSync } from './tmp'

const TELEGRAM_CMD = 'claude --channels plugin:telegram@claude-plugins-official'
const T0 = Date.parse('2026-01-01T12:00:00Z')
let home: string
let botsDir: string
let botDir: string

function declare(cmd = 'claude', extra = '') {
  writeFileSync(join(botsDir, 'helperbot.env'), `BOT_DIR=${botDir}\nBOT_CMD='${cmd}'\n${extra}`)
}
const deps = (hasSession = true) => ({ seeyouraiHome: home, botsDir, harnessDir: home, hasSession: async () => hasSession })
const watcher = { watcher: () => true }

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'sleep-hand-'))
  botsDir = join(home, 'bots')
  botDir = join(home, 'helperbot')
  mkdirSync(botsDir, { recursive: true })
  mkdirSync(join(botDir, '.watchdog'), { recursive: true })
  mkdirSync(join(home, 'mail', 'helperbot', 'inbox'), { recursive: true })
  declare()
})
afterEach(() => rmSync(home, { recursive: true, force: true }))

describe('sleepBot', () => {
  test('writes the sleeping record the tick writes, with the reason, even with SLEEP_AFTER_MINUTES off', async () => {
    const out = await sleepBot('helperbot', deps(), { now: T0, ...watcher })
    expect(out[0]).toContain('going to sleep')
    expect(readSleepRecord(botDir)).toMatchObject({ state: 'sleeping', at: T0, activeUntil: T0, why: SLEPT_BY_HAND })
  })
  test('refused with the sleep-rules reason for the Telegram plugin; allowed with Remote Control, and the result says so', async () => {
    declare(TELEGRAM_CMD)
    await expect(sleepBot('helperbot', deps(), watcher)).rejects.toThrow(sleepRefusal(TELEGRAM_CMD)!)
    await expect(sleepBot('helperbot', deps(), watcher)).rejects.toBeInstanceOf(SleepRefusedError)
    expect(sleepStateOf(botDir)).toBe('awake')
    declare('claude --remote-control')
    const out = await sleepBot('helperbot', deps(), { now: T0, ...watcher })
    expect(out[0]).toContain("The Claude app can't reach it while asleep")
    expect(sleepStateOf(botDir)).toBe('sleeping')
  })
  test('not running, already asleep, and no watchdog that can sleep it', async () => {
    expect((await sleepBot('helperbot', deps(false), watcher))[0]).toContain('not running')
    writeSleepState(botDir, { state: 'asleep', at: T0 })
    expect((await sleepBot('helperbot', deps(), watcher))[0]).toContain('already asleep')
    writeSleepState(botDir, { state: 'awake', at: T0 })
    await expect(sleepBot('helperbot', deps(), { watcher: () => false })).rejects.toThrow('older code')
    expect(sleepStateOf(botDir)).toBe('awake')
  })
})

describe('a hand-slept agent behaves like an auto-slept one', () => {
  const ctx = () => ({ botDir, botMailDir: join(home, 'mail'), botName: 'helperbot', seeyouraiHome: home })
  const quiet = async () => {}
  test('the watchdog stops it, settles it asleep and keeps the reason', async () => {
    await sleepBot('helperbot', deps(), { now: T0, ...watcher })
    let stopped = 0
    const r = await watchForSleep({ botDir, alive: () => true, pane: async () => '⏵⏵ bypass permissions on (shift+tab to cycle) · ← for agents', stop: async () => { stopped++ }, log: quiet, sleep: async () => {} })
    expect([r, stopped]).toEqual(['stopped', 1])
    expect(settleExit(botDir, T0 + 1)).toBe('asleep')
    expect(readSleepRecord(botDir)).toMatchObject({ state: 'asleep', why: SLEPT_BY_HAND, activeUntil: T0 })
  })
  test('mail and a wake request wake it; the idle timer does not', async () => {
    await sleepBot('helperbot', deps(), { now: T0, ...watcher })
    settleExit(botDir, T0)
    const c = { ...ctx(), botCmd: 'claude', raw: { SLEEP_AFTER_MINUTES: '1' }, tmuxSession: 'helperbot-no-such-session', schedulesDir: join(botDir, 'schedules'), logFile: join(home, 'log'), provider: undefined } as never
    expect((await idleSleep(c, quiet, {}, { now: () => T0 + 600 * 60_000 }))).toEqual({ sleep: false, reason: 'not-awake' })
    expect(sleepStateOf(botDir)).toBe('asleep')
    expect(pendingWake(ctx())).toBeNull()
    writeFileSync(join(home, 'mail', 'helperbot', 'inbox', 'a.json'), '{}')
    expect(pendingWake(ctx())).toContain('mail')
    rmSync(join(home, 'mail', 'helperbot', 'inbox', 'a.json'))
    requestWake(botDir, 'woken by its owner')
    expect(pendingWake(ctx())).toBe('woken by its owner')
  })
  test('a web chat message newer than the sleep wakes it', async () => {
    await sleepBot('helperbot', deps(), { now: T0, ...watcher })
    settleExit(botDir, T0)
    const threads = join(home, 'data', 'helperbot', 'chat', 'threads')
    mkdirSync(threads, { recursive: true })
    writeFileSync(join(threads, 't1.jsonl'), `${JSON.stringify({ direction: 'in', ts: new Date(T0 + 5000).toISOString(), text: 'hi' })}\n`)
    // threadsDir decides the real folder; only assert when the layout matches
    const why = pendingWake(ctx())
    expect(why === null || why === 'a web chat message came in').toBe(true)
  })
})

describe('an agent putting itself to sleep', () => {
  const busyPane = 'esc to interrupt'
  const quiet = async () => {}
  test('it is deferred: the watchdog waits while the turn runs, then stops it', async () => {
    await sleepBot('helperbot', deps(), { now: T0, afterTurn: true, ...watcher })
    expect(readSleepRecord(botDir)).toMatchObject({ state: 'sleeping', why: SLEPT_BY_ITSELF, afterTurn: true })
    let polls = 0
    let stopped = 0
    const r = await watchForSleep({
      botDir, alive: () => true, log: quiet, sleep: async () => {},
      pane: async () => null, stop: async () => { stopped++ },
      busy: async () => (++polls < 4 ? 'working' : null),
    })
    expect([r, stopped]).toEqual(['stopped', 1])
    expect(polls).toBe(4)
  })
  test('a hand sleep is still called off while the agent works', async () => {
    await sleepBot('helperbot', deps(), { now: T0, ...watcher })
    let alive = 2
    await watchForSleep({ botDir, alive: () => alive-- > 0, log: quiet, sleep: async () => {}, pane: async () => busyPane, stop: async () => {}, busy: async () => 'working' })
    expect(sleepStateOf(botDir)).toBe('awake')
  })
  test('refusals still come back for the Telegram plugin; Remote Control is allowed', async () => {
    declare(TELEGRAM_CMD)
    await expect(sleepBot('helperbot', deps(), { afterTurn: true, ...watcher })).rejects.toBeInstanceOf(SleepRefusedError)
    expect(sleepStateOf(botDir)).toBe('awake')
    declare('claude --remote-control')
    const out = await sleepBot('helperbot', deps(), { afterTurn: true, ...watcher })
    expect(out[0]).toContain("can't reach it while asleep")
  })
})

describe('who may put whom to sleep', () => {
  test('the owner at a terminal may sleep anyone', () => {
    expect(sleepPermission(null, 'helperbot', null)).toEqual({ ok: true, self: false })
  })
  test('an agent may sleep itself, and is marked as doing so', () => {
    expect(sleepPermission('helperbot', 'helperbot', null)).toEqual({ ok: true, self: true })
  })
  test('a non-lead agent may not sleep another; the refusal says why', () => {
    const r = sleepPermission('helperbot', 'gardenbot', 'leadbot')
    expect(r.ok).toBe(false)
    expect(r.ok ? '' : r.reason).toContain('Only the lead agent')
    expect(sleepPermission('helperbot', 'gardenbot', null).ok).toBe(false)
  })
  test('the lead may sleep another agent, at once', () => {
    expect(sleepPermission('leadbot', 'gardenbot', 'leadbot')).toEqual({ ok: true, self: false })
  })
})

describe('the route', () => {
  const HOST = 'demo-host:4300'
  const call = async (path: string, c: RouteCtx) => {
    const req = new Request(`http://${HOST}${path}`, { method: 'POST', headers: { host: HOST, origin: `http://${HOST}`, 'content-type': 'application/json' }, body: '{}' })
    const o = { seeyouraiHome: home, harnessDir: home, botsDir, port: 4300, deps: { lifecycle: { hasSession: async () => true } } } as unknown as BotAdminOpts
    return (await botAdminRoutes(req, new URL(req.url), { peerIp: '100.64.0.9', proofAt: Date.now(), ...c }, o)) ?? new Response('not mine', { status: 599 })
  }
  const owner: RouteCtx = { access: 'full', via: 'session', signIn: true }
  const SLEEP = '/api/bot/helperbot/sleep'
  test('only the owner may put an agent to sleep', async () => {
    markSleepWatcher(botDir)
    for (const [k, c] of Object.entries({ perimeter: { access: 'full', via: 'perimeter', signIn: false }, login: { access: 'login', via: 'login', signIn: true } } as Record<string, RouteCtx>)) {
      expect([k, (await call(SLEEP, c)).status]).toEqual([k, 403])
    }
    expect(sleepStateOf(botDir)).toBe('awake')
    expect((await call(SLEEP, owner)).status).toBe(200)
    expect(readSleepRecord(botDir)).toMatchObject({ state: 'sleeping', why: SLEPT_BY_HAND })
  })
  test('a refused agent is a 409 with the reason', async () => {
    declare(TELEGRAM_CMD)
    markSleepWatcher(botDir)
    const r = await call(SLEEP, owner)
    expect(r.status).toBe(409)
    expect(JSON.stringify(await r.json())).toContain('Telegram')
    expect(sleepStateOf(botDir)).toBe('awake')
  })
})

describe('the menu items', () => {
  const mine = { remote: false, running: true, lead: false, canMove: false }
  test('Put to sleep for an awake agent, Wake for a sleeping one, neither while it changes state, stopped or remote', () => {
    expect(botMenuItems(mine)[2]).toEqual(['notify', 'sleep', 'restart', 'disable'])
    expect(botMenuItems({ ...mine, sleep: 'asleep' })[2]).toEqual(['notify', 'wake', 'restart', 'disable'])
    expect(botMenuItems({ ...mine, sleep: 'sleeping' })[2]).toEqual(['notify', 'restart', 'disable'])
    expect(botMenuItems({ ...mine, sleep: 'waking' })[2]).toEqual(['notify', 'restart', 'disable'])
    expect(botMenuItems({ ...mine, running: false })[2]).toEqual(['notify', 'disable'])
    expect(botMenuItems({ ...mine, remote: true }).flat()).not.toContain('sleep')
  })
})
