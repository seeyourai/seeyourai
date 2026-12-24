// Auth-health watch: detect a logged-out / rate-limited Claude from the
// transcript (structurally) and alert the operator once per outage.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdir, writeFile, rm, utimes, readFile, chmod } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BotContext } from '../src/agents/config.ts'
import { escapeCwd } from '../src/lib/core/transcript.ts'
import { decide as decideWith, outageMessage as outageMessageWith, statusFromTurn, type AuthState } from '../src/ai-setup/answering.ts'
import { newestAssistantTurn } from '../src/lib/claude/assistant-turn.ts'
import { alertClock, formatLocal, isQuietHours } from '../src/lib/core/alert-clock.ts'
import { authHealthCheck, deliverAuthAlert, statePath } from '../src/ai-setup/answering-check.ts'
import { findNewestAssistantTurn } from '../src/lib/claude/newest-turn.ts'
import { botNow, type ReadyDeps } from '../src/session/ready.ts'
import { readThread, threadPath } from '../src/chat/store.ts'
import { normalizeUsage } from '../src/plan/limits.ts'
import { mkdtemp } from './tmp'

// ---- fixtures --------------------------------------------------------------

const errTurn = (ts: string, uuid = `e-${ts}`, error = 'authentication_failed', text = 'Login expired · Please run /login') =>
  JSON.stringify({
    parentUuid: 'p',
    isSidechain: false,
    type: 'assistant',
    uuid,
    timestamp: ts,
    message: { model: '<synthetic>', role: 'assistant', type: 'message', content: [{ type: 'text', text }] },
    error,
    isApiErrorMessage: true,
  })

const okTurn = (ts: string, text = 'All good.') =>
  JSON.stringify({
    type: 'assistant',
    uuid: `ok-${ts}`,
    timestamp: ts,
    message: { model: 'claude-opus-5', role: 'assistant', content: [{ type: 'text', text }] },
  })

const userTurn = (ts: string, text: string) =>
  JSON.stringify({ type: 'user', uuid: `u-${ts}`, timestamp: ts, message: { role: 'user', content: text } })

// January => MST (UTC-7). Denver wall clock -> Date.
const mt = (day: number, h: number, m = 0) => new Date(Date.UTC(2026, 0, day, h + 7, m))
const mtIso = (day: number, h: number, m = 0) => mt(day, h, m).toISOString()

const who = { botName: 'testbot', tmuxSession: 'testbot' }

// Pinned: the default clock is the host's zone, and a test must not depend on it.
const MT = alertClock({ ALERT_TIMEZONE: 'America/Denver' })
const decide = (s: Parameters<typeof decideWith>[0], st: Parameters<typeof decideWith>[1], now: Date, w: typeof who) =>
  decideWith(s, st, now, w, MT)
const outageMessage = (w: typeof who, o: Parameters<typeof outageMessageWith>[1]) => outageMessageWith(w, o, MT)

let tmp: string
let root: string
let botDir: string
let projDir: string
let logLines: string[]
const log = async (m: string) => {
  logLines.push(m)
}

function makeCtx(over: Partial<BotContext> = {}): BotContext {
  return {
    seeyouraiHome: tmp,
    botDir,
    harnessDir: tmp,
    botName: 'testbot',
    tmuxSession: 'testbot',
    branch: 'main',
    botCmd: 'claude',
    schedulesDir: join(botDir, 'schedules'),
    memoryDir: join(botDir, 'memory'),
    stateDir: join(botDir, '.watchdog'),
    logFile: join(botDir, '.watchdog', 'harness.log'),
    telegramStateDir: join(tmp, 'tg'),
    botMailDir: join(tmp, 'mail'),
    gitSync: 'off',
    harnessAutoUpdate: 'off',
    notifyCmd: '/usr/bin/true', // an 'external' channel, so injected send() is used
    restricted: false,
    raw: { ALERT_TIMEZONE: 'America/Denver' },
    childEnv: {},
    ...over,
  }
}

let fileSeq = 0
async function session(lines: string[], mtimeSec?: number): Promise<string> {
  const p = join(projDir, `s${String(fileSeq++).padStart(3, '0')}.jsonl`)
  await writeFile(p, lines.join('\n') + '\n')
  const t = mtimeSec ?? Date.now() / 1000 + fileSeq // later files are newer by default
  await utimes(p, t, t)
  return p
}

beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'auth-health-'))
  root = join(tmp, 'projects')
  botDir = join(tmp, 'testbot')
  projDir = join(root, escapeCwd(botDir))
  await mkdir(projDir, { recursive: true })
  await mkdir(join(botDir, '.watchdog'), { recursive: true })
  logLines = []
  fileSeq = 0
})

afterEach(async () => {
  await rm(tmp, { recursive: true, force: true })
})

function recorder() {
  const sent: { bot: string; msg: string }[] = []
  return { sent, send: async (c: BotContext, msg: string) => (sent.push({ bot: c.botName, msg }), true) }
}

const stopped = (ts: string, o: { uuid?: string; marker?: boolean } = {}) => {
  const r = JSON.parse(errTurn(ts, o.uuid ?? `f-${ts}`, 'invalid_request', 'API Error: stopped'))
  if (o.marker !== false) Object.assign(r.message, { stop_reason: 'refusal', stop_details: { type: 'refusal', category: 'cyber', explanation: 'x' } })
  return JSON.stringify(r)
}
const finished = (ts: string, stop = 'end_turn', text = 'All good.') => {
  const r = JSON.parse(okTurn(ts, text))
  r.message.stop_reason = stop
  return JSON.stringify(r)
}

// ---- detection -------------------------------------------------------------

describe('detection (structural)', () => {
  test('an error turn is detected', () => {
    const s = statusFromTurn(newestAssistantTurn([okTurn('2026-01-11T12:00:00Z'), errTurn('2026-01-11T15:10:00Z')].join('\n'), false))
    expect(s.kind).toBe('broken')
    if (s.kind === 'broken') {
      expect(s.errorKind).toBe('authentication_failed')
      expect(s.ts).toBe('2026-01-11T15:10:00Z')
      expect(s.text).toContain('Login expired')
    }
  })

  test('isApiErrorMessage without an error field is still an error', () => {
    const line = JSON.stringify({ type: 'assistant', timestamp: '2026-01-11T15:10:00Z', isApiErrorMessage: true, message: { content: [] } })
    const s = statusFromTurn(newestAssistantTurn(line, false))
    expect(s.kind === 'broken' && s.errorKind).toBe('api_error')
  })

  test('a successful newest turn is healthy', () => {
    const s = statusFromTurn(newestAssistantTurn([errTurn('2026-01-11T15:10:00Z'), okTurn('2026-01-12T16:05:00Z')].join('\n'), false))
    expect(s).toEqual({ kind: 'ok', ts: '2026-01-12T16:05:00Z' })
  })

  test('the literal strings inside normal assistant/user text are NOT flagged', () => {
    const chunk = [
      userTurn('2026-01-12T20:00:00Z', 'grep the transcript for "authentication_failed" and "Login expired · Please run /login"'),
      okTurn('2026-01-12T20:01:00Z', 'Found error:"authentication_failed" 3 times; isApiErrorMessage:true. Login expired · Please run /login'),
      userTurn('2026-01-12T20:02:00Z', '{"error":"authentication_failed","isApiErrorMessage":true}'),
    ].join('\n')
    expect(statusFromTurn(newestAssistantTurn(chunk, false)).kind).toBe('ok')
  })

  test('a truncated chunk drops its leading fragment', () => {
    const chunk = errTurn('2026-01-11T15:10:00Z').slice(40) + '\n' + userTurn('2026-01-11T15:11:00Z', 'hi')
    expect(newestAssistantTurn(chunk, true)).toBeNull()
  })

  test('lookback skips empty newest sessions (idle-clear leaves them behind)', async () => {
    const base = Date.now() / 1000
    await session([okTurn('2026-01-11T12:00:00Z'), errTurn('2026-01-11T15:10:00Z')], base - 300)
    await session([userTurn('2026-01-11T16:00:00Z', '/clear')], base - 200)
    await session([], base - 100) // zero-byte
    await session([JSON.stringify({ type: 'summary', summary: 'x' })], base)
    const t = findNewestAssistantTurn(botDir, root)
    expect(t?.error).toBe('authentication_failed')
  })

  test('sub-agent transcripts in subdirectories are ignored', async () => {
    await session([okTurn('2026-01-11T12:00:00Z')], Date.now() / 1000 - 100)
    const sub = join(projDir, 'sess', 'subagents')
    await mkdir(sub, { recursive: true })
    await writeFile(join(sub, 'agent-1.jsonl'), errTurn('2026-01-11T15:10:00Z') + '\n')
    expect(findNewestAssistantTurn(botDir, root)?.error).toBeNull()
  })

  test('no project dir -> unknown, never throws', () => {
    expect(findNewestAssistantTurn(join(tmp, 'nobot'), root)).toBeNull()
  })
})

// ---- pure policy -----------------------------------------------------------

describe('decide (pure)', () => {
  const broken = (ts: string, kind = 'authentication_failed') =>
    statusFromTurn({ ts, uuid: `e-${ts}`, error: kind, text: 'Login expired · Please run /login' })
  const ok = (ts: string) => statusFromTurn({ ts, error: null, text: '' })
  const empty: AuthState = { v: 1, outage: null, pendingRecovery: null }

  test('quiet hours default to 22:00-07:00 on the alert clock', () => {
    expect(isQuietHours(mt(11, 21, 59), MT)).toBe(false)
    expect(isQuietHours(mt(11, 22, 0), MT)).toBe(true)
    expect(isQuietHours(mt(12, 3, 0), MT)).toBe(true)
    expect(isQuietHours(mt(12, 6, 59), MT)).toBe(true)
    expect(isQuietHours(mt(12, 7, 0), MT)).toBe(false)
  })

  test('quiet hours follow the wall clock across daylight saving', () => {
    // The same UTC instant of day is 06:30 in winter (MST) and 07:30 in summer (MDT).
    expect(isQuietHours(new Date('2026-01-11T13:30:00Z'), MT)).toBe(true)
    expect(isQuietHours(new Date('2026-07-12T13:30:00Z'), MT)).toBe(false)
    // The night the clocks go forward (2026-03-08, 02:00 -> 03:00) is an hour shorter.
    expect(formatLocal('2026-03-08T08:59:00Z', MT)).toBe('Sun 3/8 1:59am MT')
    expect(formatLocal('2026-03-08T09:00:00Z', MT)).toBe('Sun 3/8 3:00am MT')
    expect(isQuietHours(new Date('2026-03-08T12:59:00Z'), MT)).toBe(true)
    expect(isQuietHours(new Date('2026-03-08T13:00:00Z'), MT)).toBe(false)
  })

  test('one alert per outage, even as new error turns keep arriving', () => {
    const a = decide(empty, broken(mtIso(11, 10, 20)), mt(11, 10, 21), who)
    expect(a.reason).toBe('alert')
    expect(a.message).toContain('LOGIN EXPIRED since Sun 1/11 10:20am MT')
    const b = decide(a.next, broken(mtIso(11, 11, 0)), mt(11, 11, 1), who)
    expect(b.message).toBeNull()
    expect(b.reason).toBe('already-alerted')
    expect(b.next.outage?.start).toBe(mtIso(11, 10, 20)) // outage start is kept
  })

  test('an undelivered alert stays unsent so the next tick retries', () => {
    const a = decide(empty, broken(mtIso(11, 10, 20)), mt(11, 10, 21), who)
    expect(a.ifUnsent.outage?.alerted).toBe(false)
    const b = decide(a.ifUnsent, broken(mtIso(11, 10, 21)), mt(11, 10, 22), who)
    expect(b.reason).toBe('alert')
    expect(b.message).toContain('since Sun 1/11 10:20am MT')
  })

  test('a different error kind is a new outage and is announced', () => {
    const a = decide(empty, broken(mtIso(11, 10, 20), 'rate_limit'), mt(11, 10, 21), who)
    const b = decide(a.next, broken(mtIso(11, 11, 0)), mt(11, 11, 1), who)
    expect(b.reason).toBe('alert')
    expect(b.message).toContain('LOGIN EXPIRED')
  })

  test('the 19:00-overnight case: held through quiet hours, delivered at 07:00', () => {
    // Error turn at 19:00; the first tick to see it is in quiet hours (22:15).
    let s: AuthState = empty
    const err = broken(mtIso(11, 19, 0))
    let d = decide(s, err, mt(11, 22, 15), who)
    expect(d.reason).toBe('hold-alert')
    expect(d.message).toBeNull()
    s = d.next
    d = decide(s, err, mt(12, 3, 0), who)
    expect(d.message).toBeNull()
    s = d.next
    d = decide(s, err, mt(12, 6, 59), who)
    expect(d.message).toBeNull()
    s = d.next
    // 07:00 is 12h after the error turn — no age cutoff may drop it.
    d = decide(s, err, mt(12, 7, 0), who)
    expect(d.reason).toBe('alert')
    expect(d.message).toContain('since Sun 1/11 7:00pm MT')
  })

  test('an outage that recovers before its held alert is sent is dropped silently', () => {
    const a = decide(empty, broken(mtIso(11, 22, 0)), mt(11, 22, 1), who)
    expect(a.reason).toBe('hold-alert')
    const b = decide(a.next, ok(mtIso(11, 23, 0)), mt(11, 23, 1), who)
    expect(b.reason).toBe('recovered-unannounced')
    expect(b.message).toBeNull()
    expect(b.next).toEqual(empty)
  })

  test('recovery during quiet hours is held, then sent after 07:00', () => {
    const a = decide(empty, broken(mtIso(11, 20, 0)), mt(11, 20, 1), who)
    expect(a.reason).toBe('alert')
    const b = decide(a.next, ok(mtIso(11, 23, 0)), mt(11, 23, 1), who)
    expect(b.reason).toBe('hold-recovery')
    expect(b.message).toBeNull()
    const c = decide(b.next, ok(mtIso(12, 2, 0)), mt(12, 2, 1), who)
    expect(c.message).toBeNull()
    const d = decide(c.next, ok(mtIso(12, 6, 30)), mt(12, 7, 1), who)
    expect(d.reason).toBe('recover')
    expect(d.message).toContain('testbot is answering again (first good turn Sun 1/11 11:00pm MT')
    expect(d.next).toEqual(empty)
  })

  test('a relapse (same kind) before a held recovery drops the recovery and continues the outage', () => {
    const a = decide(empty, broken(mtIso(11, 20, 0)), mt(11, 20, 1), who)
    const b = decide(a.next, ok(mtIso(11, 23, 0)), mt(11, 23, 1), who)
    const c = decide(b.next, broken(mtIso(12, 1, 0)), mt(12, 1, 1), who)
    expect(c.reason).toBe('relapse')
    const d = decide(c.next, broken(mtIso(12, 8, 0)), mt(12, 8, 1), who)
    expect(d.message).toBeNull() // already announced; no second alert, no recovery
    expect(d.next.outage?.start).toBe(mtIso(11, 20, 0))
  })

  test('rate_limit wording differs from login expired', () => {
    const rl = outageMessage(who, { kind: 'rate_limit', start: mtIso(11, 11, 0), text: "You've hit your limit · resets 2pm" })
    expect(rl).toContain('plan/usage limit')
    expect(rl).toContain('no /login needed')
    expect(rl).not.toContain('LOGIN EXPIRED')
    const auth = outageMessage(who, { kind: 'authentication_failed', start: mtIso(11, 11, 0), text: 'Login expired' })
    expect(auth).toContain('claude auth login') // the one sign-in instruction (ai-setup/sign-in.ts)
    expect(auth).toContain('seeyourai agent restart testbot')
    expect(auth).toContain('others are probably down too')
    const other = outageMessage(who, { kind: 'overloaded', start: mtIso(11, 11, 0), text: 'x'.repeat(200) })
    expect(other).toContain('API error (overloaded)')
    expect(other).toContain(`"${'x'.repeat(80)}…"`)
  })

  test('first run seeds silently; a seeded outage never alerts or pings recovery', () => {
    const a = decide(null, broken(mtIso(11, 10, 20)), mt(11, 11, 0), who)
    expect(a.reason).toBe('seed-broken')
    expect(a.message).toBeNull()
    const b = decide(a.next, broken(mtIso(11, 11, 30)), mt(11, 11, 31), who)
    expect(b.message).toBeNull()
    const c = decide(b.next, ok(mtIso(11, 12, 0)), mt(11, 12, 1), who)
    expect(c.message).toBeNull()
    // The next outage after seeding IS announced.
    const d = decide(c.next, broken(mtIso(11, 13, 0)), mt(11, 13, 1), who)
    expect(d.reason).toBe('alert')
  })
})

describe('alertClock', () => {
  const hostZone = Intl.DateTimeFormat().resolvedOptions().timeZone
  const dflt = { timeZone: hostZone, quietStartMin: 1320, quietEndMin: 420 }

  test('default is the host zone and 22:00-07:00; bad values fall back', () => {
    expect(alertClock({})).toEqual(dflt)
    expect(alertClock({ ALERT_TIMEZONE: 'Not/AZone', ALERT_QUIET_HOURS: '25:00-7' })).toEqual(dflt)
  })

  test('zone and quiet hours can be overridden', () => {
    const c = alertClock({ ALERT_TIMEZONE: 'Asia/Tokyo', ALERT_QUIET_HOURS: '23:00-06:00' })
    expect(c).toEqual({ timeZone: 'Asia/Tokyo', quietStartMin: 1380, quietEndMin: 360 })
    expect(isQuietHours(mt(12, 6, 59), c)).toBe(false) // 22:59 in Tokyo
    expect(isQuietHours(mt(12, 7, 0), c)).toBe(true) // 23:00 in Tokyo
    expect(isQuietHours(mt(12, 14, 0), c)).toBe(false) // 06:00 in Tokyo
    expect(formatLocal(mtIso(11, 10, 20), c)).toBe('Mon 1/12 2:20am Japan Time')
    expect(formatLocal(mtIso(11, 10, 20), MT)).toBe('Sun 1/11 10:20am MT')
  })

  test('a same-day range does not wrap, and "off" is never quiet', () => {
    const day = alertClock({ ALERT_TIMEZONE: 'America/Denver', ALERT_QUIET_HOURS: '13:00-14:00' })
    expect(isQuietHours(mt(11, 13, 30), day)).toBe(true)
    expect(isQuietHours(mt(11, 23, 0), day)).toBe(false)
    const off = alertClock({ ALERT_QUIET_HOURS: 'off' })
    expect(isQuietHours(mt(12, 3, 0), off)).toBe(false)
  })

  test('decide uses the clock it is given', () => {
    const err = statusFromTurn({ ts: mtIso(11, 22, 0), uuid: 'e', error: 'rate_limit', text: 'x' })
    const empty: AuthState = { v: 1, outage: null, pendingRecovery: null }
    expect(decideWith(empty, err, mt(11, 22, 1), who, MT).reason).toBe('hold-alert')
    expect(decideWith(empty, err, mt(11, 22, 1), who, { ...MT, quietStartMin: 0, quietEndMin: 0 }).reason).toBe('alert')
  })
})

// ---- end to end (temp transcripts + state file) ---------------------------

describe('authHealthCheck', () => {
  test('first run seeds, then alerts once per outage, then pings recovery', async () => {
    const ctx = makeCtx()
    const r = recorder()
    const file = await session([okTurn(mtIso(11, 10, 0))])

    expect(await authHealthCheck(ctx, log, { now: mt(11, 10, 1), projectsRoot: root, send: r.send })).toBe('seed')
    expect(existsSync(statePath(ctx))).toBe(true)
    expect(r.sent).toHaveLength(0)

    await writeFile(file, [okTurn(mtIso(11, 10, 0)), errTurn(mtIso(11, 10, 20))].join('\n') + '\n')
    expect(await authHealthCheck(ctx, log, { now: mt(11, 10, 21), projectsRoot: root, send: r.send })).toBe('alert')
    expect(r.sent).toHaveLength(1)
    expect(r.sent[0]!.msg).toContain('🔴 testbot: Claude LOGIN EXPIRED since Sun 1/11 10:20am MT')

    await writeFile(file, [errTurn(mtIso(11, 10, 20)), errTurn(mtIso(11, 10, 30))].join('\n') + '\n')
    await authHealthCheck(ctx, log, { now: mt(11, 10, 31), projectsRoot: root, send: r.send })
    expect(r.sent).toHaveLength(1) // no repeat on the next tick

    await writeFile(file, [errTurn(mtIso(11, 10, 30)), okTurn(mtIso(13, 14, 5))].join('\n') + '\n')
    expect(await authHealthCheck(ctx, log, { now: mt(13, 14, 6), projectsRoot: root, send: r.send })).toBe('recover')
    expect(r.sent).toHaveLength(2)
    expect(r.sent[1]!.msg).toStartWith('✅ testbot is answering again')
    const st = JSON.parse(await readFile(statePath(ctx), 'utf8'))
    expect(st.outage).toBeNull()
    expect(st.pendingRecovery).toBeNull()
  })

  test('first run against an in-progress outage seeds silently', async () => {
    const ctx = makeCtx()
    const r = recorder()
    await session([errTurn(mtIso(11, 10, 20))])
    expect(await authHealthCheck(ctx, log, { now: mt(11, 14, 0), projectsRoot: root, send: r.send })).toBe('seed-broken')
    await authHealthCheck(ctx, log, { now: mt(11, 14, 1), projectsRoot: root, send: r.send })
    expect(r.sent).toHaveLength(0)
  })

  test('a failed delivery is retried on the next tick', async () => {
    const ctx = makeCtx()
    await writeFile(statePath(ctx), JSON.stringify({ v: 1, outage: null, pendingRecovery: null }))
    await session([errTurn(mtIso(11, 10, 20))])
    let calls = 0
    const flaky = async () => ++calls > 1
    await authHealthCheck(ctx, log, { now: mt(11, 10, 21), projectsRoot: root, send: flaky })
    expect(JSON.parse(await readFile(statePath(ctx), 'utf8')).outage.alerted).toBe(false)
    await authHealthCheck(ctx, log, { now: mt(11, 10, 22), projectsRoot: root, send: flaky })
    expect(calls).toBe(2)
    expect(JSON.parse(await readFile(statePath(ctx), 'utf8')).outage.alerted).toBe(true)
  })

  test('AUTH_WATCH=off disables it entirely', async () => {
    const ctx = makeCtx({ raw: { AUTH_WATCH: 'off' } })
    const r = recorder()
    await session([errTurn(mtIso(11, 10, 20))])
    expect(await authHealthCheck(ctx, log, { now: mt(11, 10, 21), projectsRoot: root, send: r.send })).toBe('disabled')
    expect(existsSync(statePath(ctx))).toBe(false)
    expect(r.sent).toHaveLength(0)
  })
})

describe('Claude plan limit readiness and notices', () => {
  const capped = (resetsAt: string) => async () => ({
    ok: true as const,
    ...normalizeUsage({ five_hour: { utilization: 100, resets_at: resetsAt } }, null),
  })
  const rateLimit = (ts: string) => errTurn(ts, `limit-${ts}`, 'rate_limit', 'Plan limit reached')
  const readiness = (ctx: BotContext, now: Date) => {
    const rule = '─'.repeat(60)
    const deps: ReadyDeps = {
      now: () => now.getTime(), path: async () => '', which: bin => bin,
      hasSession: async () => true, sessionCreated: async () => mtIso(11, 8),
      capture: async () => `${rule}\n❯ \n${rule}\n  ? for shortcuts`, channels: async () => [],
    }
    return botNow({ name: ctx.botName, dir: ctx.botDir, session: ctx.tmuxSession, botCmd: ctx.botCmd,
      raw: { ALERT_TIMEZONE: 'America/Denver' }, envPath: '', provisioned: false }, deps)
  }

  test('shows the reset and clears at its boundary without a successful turn', async () => {
    const ctx = makeCtx({ botName: 'helperbot' })
    const { send, sent } = recorder()
    let limits = capped(mtIso(11, 15))
    const tick = (now: Date) => authHealthCheck(ctx, log, { projectsRoot: root, now, limits, send })
    const chat = () => readThread(tmp, ctx.botName, 'main')

    await session([rateLimit(mtIso(11, 10))])
    await Promise.all([tick(mt(11, 10, 1)), tick(mt(11, 10, 1))])
    const first = await readiness(ctx, mt(11, 10, 1))
    expect(first).toMatchObject({ state: 'stuck', stuck: 'usage-limit', fix: { text: 'This clears on its own. See Usage for plan limits.' } })
    expect(first.detail).toContain('3:00pm MT')
    expect(await chat()).toMatchObject([{ direction: 'out', text: expect.stringContaining(first.detail) }])
    expect(sent).toHaveLength(1)

    const reset = mt(11, 15)
    expect((await readiness(ctx, reset)).state).toBe('ready')
    await tick(reset)
    await tick(mt(11, 15, 1))
    expect(await chat()).toHaveLength(1)

    limits = capped(mtIso(11, 20))
    await session([rateLimit(mtIso(11, 15, 2))])
    await tick(mt(11, 15, 3))
    expect(await chat()).toHaveLength(2)
    expect(sent).toHaveLength(2)
    expect((await readiness(ctx, mt(11, 15, 3))).detail).toContain('8:00pm MT')
  })

  test('posts during quiet hours, retries external delivery, and clears on a successful turn', async () => {
    const ctx = makeCtx({ botName: 'helperbot' })
    let attempts = 0
    const send = async () => ++attempts > 1
    const tick = (now: Date) => authHealthCheck(ctx, log, { projectsRoot: root, now, limits: capped(mtIso(12, 15)), send })
    const chat = () => readThread(tmp, ctx.botName, 'main')

    await session([rateLimit(mtIso(11, 22))])
    await tick(mt(11, 22, 1))
    expect(await chat()).toHaveLength(1)
    expect(attempts).toBe(0)
    await tick(mt(12, 7))
    await tick(mt(12, 7, 1))
    expect(attempts).toBe(2)
    expect(await chat()).toHaveLength(1)

    await session([okTurn(mtIso(12, 9))])
    expect(await tick(mt(12, 9, 1))).toBe('recover')
    expect((await readiness(ctx, mt(12, 9, 1))).state).toBe('ready')
    await session([rateLimit(mtIso(12, 10))])
    await tick(mt(12, 10, 1))
    expect((await readiness(ctx, mt(12, 10, 1))).stuck).toBe('usage-limit')
    expect(await chat()).toHaveLength(1)
    expect(attempts).toBe(3) // two limit attempts and the recovery
  })

  test('posts once without a reset time or an external notify channel', async () => {
    const ctx = makeCtx({ botName: 'helperbot', notifyCmd: undefined })
    const tick = (now: Date) => authHealthCheck(ctx, log, {
      projectsRoot: root, now, limits: async () => ({ ok: false, error: 'Usage unavailable' }), resolveFallback: async () => null,
    })
    await session([rateLimit(mtIso(11, 10))])
    await tick(mt(11, 10, 1))
    await session([rateLimit(mtIso(11, 10, 2))])
    await tick(mt(11, 10, 3))
    expect((await readiness(ctx, mt(11, 10, 3))).detail).toContain('until the limit resets')
    expect(await readThread(tmp, ctx.botName, 'main')).toMatchObject([{ text: expect.stringContaining('until the limit resets') }])
  })

  test('retries dashboard delivery while preserving a pre-upgrade external alert', async () => {
    const ctx = makeCtx({ botName: 'helperbot' })
    const start = mtIso(11, 10)
    await writeFile(statePath(ctx), JSON.stringify({
      v: 1, outage: { key: `limit-${start}`, kind: 'rate_limit', start, text: 'Plan limit reached', alerted: true }, pendingRecovery: null,
    }))
    await session([rateLimit(start)])
    const { send, sent } = recorder()
    const tick = (now: Date) => authHealthCheck(ctx, log, { projectsRoot: root, now, limits: capped(mtIso(11, 15)), send })
    const chatFile = threadPath(tmp, ctx.botName, 'main')
    await mkdir(chatFile, { recursive: true }) // a directory where the chat file should go
    await tick(mt(11, 10, 1))
    expect(logLines).toContainEqual(expect.stringContaining('dashboard notice failed'))
    expect((await readiness(ctx, mt(11, 10, 1))).stuck).toBe('usage-limit')

    await rm(chatFile, { recursive: true })
    await tick(mt(11, 10, 2))
    expect(await readThread(tmp, ctx.botName, 'main')).toHaveLength(1)
    expect(sent).toHaveLength(0)
  })
})

// ---- delivery fallback -----------------------------------------------------

describe('deliverAuthAlert fallback', () => {
  // A bot with no TELEGRAM_BOT_TOKEN and no admin id: resolveNotify -> 'none'.
  const tokenless = () => makeCtx({ botName: 'deltabot', tmuxSession: 'deltabot', notifyCmd: undefined, telegramBotToken: undefined, operatorChatId: undefined })

  test('own channel is used when the bot has one', async () => {
    const r = recorder()
    expect(await deliverAuthAlert(makeCtx(), 'hello', log, { send: r.send, resolveFallback: async () => null })).toBe(true)
    expect(r.sent).toEqual([{ bot: 'testbot', msg: 'hello' }])
  })

  test("a bot whose target is 'none' falls back to the machine channel, prefixed with its name", async () => {
    const r = recorder()
    const alt = makeCtx({ botName: 'alphabot' })
    expect(await deliverAuthAlert(tokenless(), '🔴 deltabot: LOGIN EXPIRED', log, { send: r.send, resolveFallback: async () => alt })).toBe(true)
    expect(r.sent).toEqual([{ bot: 'alphabot', msg: '[deltabot] 🔴 deltabot: LOGIN EXPIRED' }])
  })

  test('the real machine-level resolver finds a peer channel (end to end, external NOTIFY_CMD)', async () => {
    const out = join(tmp, 'notified.txt')
    const script = join(tmp, 'notify.sh')
    await writeFile(script, `#!/bin/sh\nprintf '%s' "$1" > '${out}'\n`)
    await chmod(script, 0o755)
    await mkdir(join(tmp, 'bots'), { recursive: true })
    await mkdir(join(tmp, 'alertbot'), { recursive: true })
    await writeFile(join(tmp, 'bots', 'alertbot.env'), `BOT_DIR=${join(tmp, 'alertbot')}\nNOTIFY_CMD=${script}\n`)
    await writeFile(join(tmp, 'bots', 'deltabot.env'), `BOT_DIR=${botDir}\n`)
    expect(await deliverAuthAlert(tokenless(), 'login expired', log)).toBe(true)
    expect(await readFile(out, 'utf8')).toBe('[deltabot] login expired')
  })

  test('no channel anywhere: logs loudly and reports undelivered', async () => {
    const r = recorder()
    const origWrite = process.stderr.write.bind(process.stderr)
    const errs: string[] = []
    process.stderr.write = ((s: string) => (errs.push(String(s)), true)) as typeof process.stderr.write
    try {
      expect(await deliverAuthAlert(tokenless(), 'login expired', log, { send: r.send, resolveFallback: async () => null })).toBe(false)
    } finally {
      process.stderr.write = origWrite
    }
    expect(r.sent).toHaveLength(0)
    expect(logLines.some(l => l.includes('ALERT UNDELIVERABLE') && l.includes('deltabot'))).toBe(true)
    expect(errs.join('')).toContain('ALERT UNDELIVERABLE')
  })
})

describe('an answer the safety filter stopped', () => {
  const run = async (lines: string[], now: Date, r: ReturnType<typeof recorder>) => {
    await writeFile(join(projDir, 'one.jsonl'), lines.join('\n') + '\n')
    return authHealthCheck(makeCtx(), log, { now, projectsRoot: root, send: r.send })
  }

  test('the marker alone decides', () => {
    const turn = (line: string) => statusFromTurn(newestAssistantTurn(line, false))
    expect(turn(stopped(mtIso(11, 10))).kind).toBe('filtered')
    expect(turn(stopped(mtIso(11, 10), { marker: false }))).toMatchObject({ kind: 'broken', errorKind: 'invalid_request' })
    expect(turn(finished(mtIso(11, 10), 'end_turn', 'stop_reason refusal, API Error')).kind).toBe('ok')
  })

  test('the run counts stopped answers since the last finished one', () => {
    const count = (...lines: string[]) => newestAssistantTurn(lines.join('\n'), false)!.inARow
    const a = stopped(mtIso(11, 10, 1)), b = stopped(mtIso(11, 10, 3)), c = stopped(mtIso(11, 10, 5))
    expect(count(a)).toBe(1)
    expect(count(a, finished(mtIso(11, 10, 2), 'tool_use'), b)).toBe(2)
    expect(count(a, b, c)).toBe(3)
    expect(count(a, finished(mtIso(11, 10, 2)), b)).toBe(1)
  })

  test('said once, without a recovery message; a third in a row says to start fresh', async () => {
    const r = recorder()
    const lines = [finished(mtIso(11, 10))]
    await run(lines, mt(11, 10, 0), r)
    lines.push(stopped(mtIso(11, 10, 1)))
    await run(lines, mt(11, 10, 1), r)
    await run(lines, mt(11, 10, 2), r)
    expect(r.sent.map(x => x.msg)).toEqual(["ℹ️ testbot: the AI's safety filter stopped one answer at Sun 1/11 10:01am MT. Nothing is needed from you; the agent carries on."])
    lines.push(finished(mtIso(11, 10, 3)))
    await run(lines, mt(11, 10, 3), r)
    expect(r.sent).toHaveLength(1)
    expect(JSON.parse(await readFile(statePath(makeCtx()), 'utf8')).outage).toBeNull()
    for (const m of [4, 5, 6]) {
      lines.push(stopped(mtIso(11, 10, m)))
      await run(lines, mt(11, 10, m), r)
    }
    expect(r.sent).toHaveLength(4)
    expect(r.sent[2]!.msg).toContain('stopped one answer')
    expect(r.sent[3]!.msg).toBe("⚠️ testbot: the AI's safety filter keeps stopping it (3 answers in a row, the last at Sun 1/11 10:06am MT).\nStarting a fresh session helps: seeyourai agent restart testbot")
  })

  test('held in quiet hours, even when the agent has answered since', async () => {
    const r = recorder()
    const lines = [finished(mtIso(11, 22))]
    await run(lines, mt(11, 22, 0), r)
    lines.push(stopped(mtIso(11, 23)))
    await run(lines, mt(11, 23, 0), r)
    lines.push(finished(mtIso(11, 23, 5)), stopped(mtIso(11, 23, 30)))
    await run(lines, mt(11, 23, 30), r)
    lines.push(finished(mtIso(11, 23, 40)))
    await run(lines, mt(11, 23, 40), r)
    expect(r.sent).toHaveLength(0)
    await run(lines, mt(12, 7, 0), r)
    await run(lines, mt(12, 7, 1), r)
    expect(r.sent.map(x => x.msg)).toEqual(["ℹ️ testbot: the AI's safety filter stopped 2 answers, the last at Sun 1/11 11:30pm MT. Nothing is needed from you; the agent carries on."])
  })

  test('one already there at the first look is not announced; an unsent one is retried', async () => {
    const r = recorder()
    await run([stopped(mtIso(11, 10))], mt(11, 10, 1), r)
    await run([stopped(mtIso(11, 10))], mt(11, 10, 2), r)
    expect(r.sent).toHaveLength(0)
    const down = { sent: r.sent, send: async () => false }
    await run([stopped(mtIso(11, 10, 3))], mt(11, 10, 3), down)
    await run([stopped(mtIso(11, 10, 3))], mt(11, 10, 4), r)
    expect(r.sent).toHaveLength(1)
  })
})
