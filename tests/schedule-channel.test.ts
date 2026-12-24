// Schedules that are followed, by channel or typed: the transcript proof, the steps of a run, the channel server
// itself (real process, real stdio), and switching it on and off. No Claude anywhere.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BotContext } from '../src/agents/config.ts'
import { hasChannelFlag, removeChannelFlag, removeMcpServer } from '../src/channels/setup.ts'
import { describeRun, lastRuns, lastTurn, readRuns, readStore, scanRun, schedulerDir, transcriptOffsets, writeStore, type Delivery, type ScheduleRun } from '../src/schedules/runs.ts'
import { ACK_MS, ALERT_MS, DROP_MS, RUN_MS, SEEN_MS, STUCK_MS, WAIT_MS, advanceRuns, alertsSent, followsRuns, queueRun, runInFlight, type RunDeps } from '../src/schedules/channel.ts'
import { channelRefusal, setScheduleDelivery, unfollowed } from '../src/schedules/delivery.ts'
import { readScreen, type Screen } from '../src/screen/turn-lines.ts'
import { escapeCwd } from '../src/lib/core/transcript.ts'
import { buildSchedulePrompt, runSchedule } from '../src/schedules/run.ts'
import { gatherSchedules } from '../src/schedules/list.ts'
import { buildCalendar, formatSchedulesText } from '../src/schedules/view.ts'
import { tryMachineLock } from '../src/lib/core/machine-lock.ts'
import { parseEnvFile } from '../src/lib/core/env-file.ts'
import { execCapture } from '../src/lib/core/proc.ts'
import { CLAUDE_CODE_SCREENS } from './fixtures/claude-code-screens.ts'
import { makeTestCtx } from './fixtures/test-ctx.ts'
import { capturePane, newSession } from '../src/lib/system/tmux.ts'
import { killTestServer, paneSignal, stopServers, untilWritten, writeDownLines } from './tmux-sandbox.ts'
import { startChannelServer, type ChannelServer } from './channel-server.ts'
import { mkdtempSync } from './tmp'

const ROOT = join(import.meta.dir, '..')
const ID = 'mabc1234-0011aabb'
const T0 = Date.UTC(2026, 0, 7, 9, 0)

let home: string
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'syai-schedch-'))
})

// --- what Claude Code writes -----------------------------------------------------

const iso = (ms: number) => new Date(ms).toISOString()
const msg = (id: string, attempt = 1) => `<channel source="scheduler" schedule="brief" id="${id}" attempt="${attempt}" ts="${iso(T0)}">\n[scheduled-tick] do it\n</channel>`
const enqueue = (id: string, t = T0) => ({ type: 'queue-operation', operation: 'enqueue', timestamp: iso(t), sessionId: 's', content: msg(id) })
const dequeue = (t = T0) => ({ type: 'queue-operation', operation: 'dequeue', timestamp: iso(t), sessionId: 's' })
const idleArrival = (id: string, t = T0) => ({ type: 'user', isMeta: true, isSidechain: false, origin: { kind: 'channel', server: 'scheduler' }, message: { role: 'user', content: msg(id) }, timestamp: iso(t) })
const midRemove = (id: string, t = T0) => ({ type: 'queue-operation', operation: 'remove', reason: 'absorbed_mid_turn', content: msg(id), timestamp: iso(t) })
const midArrival = (id: string, t = T0) => ({ type: 'attachment', attachment: { type: 'queued_command', prompt: msg(id), commandMode: 'prompt', origin: { kind: 'channel', server: 'scheduler' }, isMeta: true }, timestamp: iso(t) })
const says = (stop: string | null, t = T0, extra: object = {}) => ({ type: 'assistant', message: { role: 'assistant', stop_reason: stop, content: [{ type: 'text', text: 'x' }] }, timestamp: iso(t), ...extra })
const apiError = (t = T0) => says('stop_sequence', t, { error: 'authentication_failed', isApiErrorMessage: true })
const toolResult = (text: string, t = T0) => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', content: text }] }, timestamp: iso(t) })
const typed = (text: string, t = T0) => ({ type: 'user', origin: { kind: 'human' }, message: { role: 'user', content: text }, timestamp: iso(t) })
const pasted = (text: string, t = T0) => typed(`\n\n<pasted_content id="1c97">\n${text}\n</pasted_content>`, t)
const turnEnded = (t = T0) => ({ type: 'system', subtype: 'turn_duration', durationMs: 1, timestamp: iso(t) })
const interrupted = (t = T0) => ({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user]' }] }, timestamp: iso(t) })

const put = (file: string, ...recs: object[]) => appendFileSync(file, recs.map(r => JSON.stringify(r) + '\n').join(''))

describe('scanRun', () => {
  const scan = (...recs: object[]) => {
    put(join(home, 's.jsonl'), ...recs)
    return scanRun(home, ID)
  }

  test('nothing', () => {
    expect(scan(typed('hello'), says('end_turn'))).toEqual({ enqueued: false, arrivals: 0 })
  })

  test('idle: queued, in the session, finished', () => {
    expect(scan(enqueue(ID), dequeue())).toEqual({ enqueued: true, arrivals: 0 })
    expect(scan(idleArrival(ID, T0 + 1))).toEqual({ enqueued: true, arrivals: 1, arrival: { how: 'idle', at: T0 + 1 } })
    expect(scan(says('tool_use'), toolResult('ok')).end).toBeUndefined()
    expect(scan(says('end_turn', T0 + 9)).end).toEqual({ ok: true, at: T0 + 9 })
  })

  test('mid-turn: the attachment is the arrival, the removal alone is not', () => {
    expect(scan(says('tool_use'), enqueue(ID), midRemove(ID)).arrival).toBeUndefined()
    expect(scan(midArrival(ID, T0 + 2)).arrival).toEqual({ how: 'mid-turn', at: T0 + 2 })
    expect(scan(says('end_turn', T0 + 5)).end).toEqual({ ok: true, at: T0 + 5 })
  })

  test('a turn that finished before it arrived is not its turn', () => {
    expect(scan(says('end_turn'), enqueue(ID), idleArrival(ID)).end).toBeUndefined()
  })

  test('another run, a quote of the id, and a tool result are no evidence', () => {
    expect(
      scan(enqueue('mabc1234-ffffffff'), idleArrival('mabc1234-ffffffff'), says('end_turn'), typed(`what is ${ID}? ${msg(ID)}`), toolResult(msg(ID)), { type: 'last-prompt', lastPrompt: msg(ID) }, says('end_turn', T0, { note: ID })),
    ).toEqual({ enqueued: false, arrivals: 0 })
  })

  test('an error turn is not success, also when somebody else is answered later', () => {
    const p = scan(idleArrival(ID), apiError())
    expect(p.end).toBeUndefined()
    expect(p.bad).toBe('authentication_failed')
    expect(scan(typed('hi', T0 + 7), says('end_turn', T0 + 8)).end).toEqual({ ok: false, at: T0 + 7, reason: 'authentication_failed' })
  })

  test('an error that the same turn gets over is none', () => {
    expect(scan(idleArrival(ID), says(null, T0, { error: 'max_output_tokens' }), says('tool_use'), toolResult('y'), says('end_turn', T0 + 3))).toMatchObject({ end: { ok: true, at: T0 + 3 } })
  })

  test('interrupted is not success', () => {
    expect(scan(idleArrival(ID), says('tool_use'), interrupted(), typed('never mind', T0 + 4), says('end_turn'))).toMatchObject({ end: { ok: false, reason: 'interrupted' } })
  })

  test('a sub-agent finishing is not the turn finishing', () => {
    expect(scan(idleArrival(ID), says('end_turn', T0, { isSidechain: true })).end).toBeUndefined()
  })

  test('shapes nobody knows are odd, never an arrival', () => {
    expect(scan({ ...idleArrival(ID), isMeta: undefined })).toMatchObject({ arrivals: 0, odd: expect.any(String) })
  })
  test('removed for another reason is odd', () => {
    expect(scan(enqueue(ID), { ...midRemove(ID), reason: 'delivered_to_agent' })).toMatchObject({ arrivals: 0, odd: expect.stringContaining('delivered_to_agent') })
  })
  test('an attachment of another type is odd', () => {
    const a = midArrival(ID)
    expect(scan({ ...a, attachment: { ...a.attachment, type: 'something_new' } })).toMatchObject({ arrivals: 0, odd: expect.any(String) })
  })

  test('it reads on from the offset, and a new file whole', () => {
    const f = join(home, 's.jsonl')
    put(f, typed('old'))
    const size = readFileSync(f).length
    put(join(home, 'new.jsonl'), idleArrival(ID))
    expect(scanRun(home, ID, { 's.jsonl': size }).arrivals).toBe(1)
    put(f, idleArrival(ID))
    expect(scanRun(home, ID, { 's.jsonl': size }).arrivals).toBe(2)
  })

  test('a turn that stopped early is not success, whoever is answered next', () => {
    const next = [typed('something else', T0 + 60_000), says('end_turn', T0 + 60_001)]
    // Killed on a tool, then resumed; cut off; refused.
    expect(scan(idleArrival(ID), says('tool_use'), ...next).end).toEqual({ ok: false, at: T0 + 60_000, reason: 'the session went on to something else before the turn finished' })
  })
  for (const stop of ['max_tokens', 'refusal', 'something_new'])
    test(`${stop} is not success`, () => {
      const p = scan(idleArrival(ID), says(stop))
      const why = stop === 'refusal' ? 'the safety filter stopped the answer' : `the answer stopped: ${stop}`
      expect([p.end, p.bad]).toEqual([undefined, why])
      expect(scan(turnEnded(T0 + 2)).end).toEqual({ ok: false, at: T0 + 2, reason: why })
    })
  test('a turn that only says it is over is not success', () => {
    expect(scan(idleArrival(ID), says('tool_use'), toolResult('x'), turnEnded(T0 + 3)).end).toMatchObject({ ok: false, reason: 'the turn stopped early' })
  })
  test('messages that waited together are one turn; a summary and a reminder begin none', () => {
    expect(scan(idleArrival(ID), idleArrival('mabc1234-ffffffff', T0 + 70), says('tool_use'), toolResult('x'), { ...typed('so far'), origin: undefined, isCompactSummary: true }, { type: 'user', isMeta: true, message: { role: 'user', content: 'a reminder' }, timestamp: iso(T0 + 60_000) }, says('end_turn', T0 + 60_001)).end).toEqual({ ok: true, at: T0 + 60_001 })
  })

  const head = `[scheduled-tick 2026-01-07 09:00, run ${ID}] Time to run`
  test('typed: in the session, as it is and as Claude Code wraps it, and finished', () => {
    for (const rec of [typed(head), typed([{ type: 'text', text: head }] as never), pasted(`${head} x.\nGo.`)]) {
      put(join(home, `${Math.random()}.jsonl`), rec, says('end_turn', T0 + 1))
    }
    expect(scanRun(home, ID)).toEqual({ enqueued: false, arrivals: 3, arrival: { how: 'idle', at: T0 }, end: { ok: true, at: T0 + 1 } })
  })
  test('typed into a turn', () => {
    const p = scan({ ...enqueue(ID), content: head }, { ...midRemove(ID), content: head }, { ...midArrival(ID), attachment: { type: 'queued_command', prompt: `<pasted_content id="a1">\n${head}\n</pasted_content>`, origin: { kind: 'human' } } }, says('end_turn', T0 + 1))
    expect(p).toMatchObject({ enqueued: true, absorbed: true, arrival: { how: 'mid-turn' }, end: { ok: true } })
  })
  test('typed: a quote of it, another run, and text nobody typed are no arrival', () => {
    expect(scan(typed(`you said ${head}`), typed(head.replace('aabb', 'ffff')), typed(`[scheduled-tick 2026-01-07 09:00] run ${ID}]`), says('end_turn'))).toEqual({ enqueued: false, arrivals: 0 })
    expect(scan({ ...typed(head), origin: { kind: 'channel' } })).toMatchObject({ arrivals: 0, odd: expect.any(String) })
    expect(scan({ ...typed(head), isMeta: true })).toMatchObject({ arrivals: 0 })
  })

  test('a transcript that is long idle is not read again, and is when it grows', () => {
    const f = join(home, 'old.jsonl')
    put(f, idleArrival(ID))
    utimesSync(f, 1000, 1000)
    const off = transcriptOffsets(home)
    expect(off).toEqual({ 'old.jsonl': readFileSync(f).length })
    expect(scanRun(home, ID, off).arrivals).toBe(0)
    put(f, idleArrival(ID))
    expect(scanRun(home, ID, off).arrivals).toBe(1)
  })

  test('a transcript that cannot be read is an error, not an answer', () => {
    mkdirSync(join(home, 'x.jsonl'))
    expect(() => scanRun(home, ID)).toThrow()
  })

  test('lastTurn: in a turn or not, by the newest transcript', () => {
    const f = join(home, 's.jsonl')
    const at = (...recs: object[]) => {
      put(f, ...recs)
      return lastTurn(home)
    }
    expect(lastTurn(join(home, 'none'))).toBeNull()
    expect(at({ type: 'last-prompt' })).toBeNull()
    expect(at(typed('hi', T0 + 1))).toEqual({ open: true, at: T0 + 1 })
    expect(at(says('tool_use', T0 + 2), toolResult('x', T0 + 3))).toEqual({ open: true, at: T0 + 3 })
    expect(at(says('end_turn', T0 + 4), { type: 'user', isMeta: true, message: { content: 'x' } })).toEqual({ open: false, at: T0 + 4 })
    expect(at(typed('hi'), apiError(T0 + 5))).toEqual({ open: false, at: T0 + 5 })
    expect(at(typed('hi'), interrupted(T0 + 6))).toEqual({ open: false, at: T0 + 6 })
    expect(at(says(null, T0 + 7))).toEqual({ open: true, at: T0 + 7 })
    expect(at(turnEnded(T0 + 8))).toEqual({ open: false, at: T0 + 8 })
  })

  test('a half-written last line is skipped', () => {
    writeFileSync(join(home, 's.jsonl'), JSON.stringify(idleArrival(ID)).slice(0, -20))
    expect(scanRun(home, ID)).toEqual({ enqueued: false, arrivals: 0 })
  })
})

// --- the steps -------------------------------------------------------------------

const IDLE: Screen = { idle: true, empty: true, why: '' }
const BUSY: Screen = { idle: false, empty: false, why: 'it is on a turn' }
const CMD = 'claude --dangerously-load-development-channels server:web server:scheduler'

/** Alerts at any time of day. */
// No heartbeat, so the default delivery is typed (with one it is tracked).
const AWAKE = { ALERT_QUIET_HOURS: 'off', HEARTBEAT: 'off' }

/** Another one, in a home of its own. */
function bot2() {
  home = mkdtempSync(join(tmpdir(), 'syai-schedch-'))
  return bot()
}

/** A bot with a fake screen, clock, channel and transcript folder. */
function bot(over: Partial<BotContext> = {}) {
  const ctx = makeTestCtx('pip', {
    seeyouraiHome: home,
    botDir: join(home, 'pip'),
    schedulesDir: join(home, 'pip', 'schedules'),
    harnessDir: ROOT,
    botCmd: CMD,
    raw: { SCHEDULE_DELIVERY: 'channel' },
    botEnvPath: join(home, 'bots', 'pip.env'),
    ...over,
  })
  ctx.raw = { ...ctx.raw, ...AWAKE }
  mkdirSync(ctx.schedulesDir, { recursive: true })
  const transcripts = join(home, 't')
  mkdirSync(transcripts)
  writeFileSync(join(ctx.schedulesDir, 'brief.md'), '---\ncron: "0 9 * * *"\n---\nSay good morning.')
  const b = {
    ctx,
    deps: {} as RunDeps,
    dir: schedulerDir(home, 'pip'),
    now: Date.now(),
    screen: IDLE as Screen | null,
    disconnected: null as string | null,
    tdir: transcripts as string | null,
    typed: [] as string[],
    alerts: [] as string[],
    session: '1' as string | null,
    outage: false,
    alertFails: false,
    typeFails: null as string | null,
    logs: [] as string[],
    log: async (m: string) => void b.logs.push(m),
    queue: async (name = 'brief') => ({ id: await queueRun(ctx, name, b.log, deps) }),
    tick: async (later = 60_000) => {
      b.now += later
      await advanceRuns(ctx, b.log, deps)
      await alertsSent()
      return b.run()
    },
    run: (name = 'brief') => readRuns(b.dir).findLast(r => r.schedule === name)!,
    inbox: () => (existsSync(join(b.dir, 'inbox')) ? readdirSync(join(b.dir, 'inbox')).sort() : []),
    mail: (f: string) => JSON.parse(readFileSync(join(b.dir, 'inbox', f), 'utf8')) as { id: string; content: string; attempt: number; expires: number },
    /** The channel server takes it. */
    claim: () => {
      mkdirSync(join(b.dir, 'seen'), { recursive: true })
      for (const f of b.inbox()) renameSync(join(b.dir, 'inbox', f), join(b.dir, 'seen', f))
    },
    transcript: (...recs: object[]) => {
      put(join(transcripts, 's.jsonl'), ...recs)
      utimesSync(join(transcripts, 's.jsonl'), b.now / 1000, b.now / 1000) // the fake clock's
    },
  }
  const deps: RunDeps = b.deps
  Object.assign(deps, {
    now: () => b.now,
    screen: async () => b.screen,
    disconnected: async () => b.disconnected,
    type: async p => {
      if (!b.typeFails) b.typed.push(p)
      return b.typeFails
    },
    transcripts: () => b.tdir,
    session: () => b.session,
    authOutage: () => b.outage,
    alert: async m => {
      if (!b.alertFails) b.alerts.push(m)
      return !b.alertFails
    },
  } satisfies RunDeps)
  return b
}

describe('a run by channel', () => {
  test('queued, delivered, in the session, processed', async () => {
    const b = bot()
    b.transcript(typed('before'))
    const id = (await b.queue()).id
    expect((await b.tick(0)).state).toBe('delivered')
    expect(runInFlight(b.ctx)).toBe(true)
    const [file] = b.inbox()
    const mail = b.mail(file!)
    expect(mail.id).toBe(id)
    expect(mail.content).toStartWith('[scheduled-tick ')
    expect(mail.content).toContain('Say good morning.')
    expect(mail.content).not.toContain('schedule_done')
    expect(mail.content).not.toContain('Second copy')
    b.claim()
    b.transcript(enqueue(id, b.now), dequeue(b.now), idleArrival(id, b.now))
    b.screen = BUSY
    expect(await b.tick()).toMatchObject({ state: 'in-session', how: 'idle', way: 'channel' })
    expect(runInFlight(b.ctx)).toBe(false)
    b.transcript(says('tool_use', b.now), toolResult('x', b.now))
    expect((await b.tick()).state).toBe('in-session')
    b.transcript(says('end_turn', b.now))
    expect((await b.tick()).state).toBe('processed')
    expect(b.typed).toEqual([])
    expect(b.alerts).toEqual([])
  })

  test('a short run counts as activity: the idle time of IDLE_CLEAR_MINUTES starts after it', async () => {
    const b = bot()
    b.ctx.raw = { ...AWAKE, SCHEDULE_DELIVERY: 'channel', IDLE_CLEAR_MINUTES: '30' }
    const marker = join(b.ctx.botDir, '.watchdog', 'last-active')
    mkdirSync(join(b.ctx.botDir, '.watchdog'))
    writeFileSync(marker, '')
    const id = (await b.queue()).id
    await b.tick(0)
    b.claim()
    const ago = () => utimesSync(marker, 1000, 1000)
    ago()
    b.transcript(idleArrival(id, b.now))
    await b.tick()
    expect(statSync(marker).mtimeMs).toBeGreaterThan(Date.now() - 60_000)
    ago()
    b.transcript(says('end_turn', b.now))
    expect((await b.tick()).state).toBe('processed')
    expect(statSync(marker).mtimeMs).toBeGreaterThan(Date.now() - 60_000)
    ago()
    await b.tick()
    expect(statSync(marker).mtimeMs).toBe(1_000_000)
  })

  test('the claim by the channel alone proves nothing', async () => {
    const b = bot()
    await b.queue()
    await b.tick(0)
    b.claim()
    expect((await b.tick(SEEN_MS - 60_000)).state).toBe('delivered')
  })

  test('held while the bot is not idle, then delivered', async () => {
    const b = bot()
    await b.queue()
    b.screen = BUSY
    expect(await b.tick()).toMatchObject({ state: 'queued', note: 'it is on a turn' })
    b.screen = IDLE
    expect((await b.tick()).state).toBe('delivered')
  })

  test('not idle: told once after an hour, dropped and told after 12', async () => {
    const b = bot()
    await b.queue()
    b.screen = BUSY
    await b.tick(WAIT_MS - 1)
    expect(b.alerts).toEqual([])
    await b.tick(1)
    expect(b.alerts).toEqual([expect.stringContaining('has waited for an hour: it is on a turn')])
    expect((await b.tick(DROP_MS - WAIT_MS)).state).toBe('queued')
    expect((await b.tick(1)).state).toBe('missed')
    expect(b.inbox()).toEqual([])
    expect(b.typed).toEqual([])
    expect(b.alerts).toHaveLength(2)
    expect(b.alerts[1]).toContain('NOT delivered (for 12 hours: it is on a turn)')
  })

  test('idle now: delivered, however long it waited', async () => {
    const b = bot()
    await b.queue()
    b.screen = null
    await b.tick()
    b.screen = IDLE
    expect((await b.tick(DROP_MS * 2)).state).toBe('delivered')
  })

  test('a bot that does not run: held too, missed without an alert', async () => {
    const b = bot()
    await b.queue()
    b.screen = null
    expect((await b.tick()).state).toBe('queued')
    expect((await b.tick(DROP_MS)).state).toBe('missed')
    expect(b.alerts).toEqual([])
    expect(b.logs.at(-1)).toContain('NOT delivered')
  })

  test('due again while it waits: still one run, told after an hour and every 12 after that, and dropped 12 hours after the last time', async () => {
    const b = bot()
    b.screen = BUSY
    const { id } = await b.queue()
    for (let i = 0; i < 30; i++) {
      await b.tick(WAIT_MS)
      await b.queue()
    }
    expect(await b.tick()).toMatchObject({ id, state: 'queued' })
    expect(readRuns(b.dir)).toHaveLength(1)
    expect(b.alerts).toEqual(['an hour', '13 hours', '25 hours'].map(h => `⚠️ pip: schedule "brief": has waited for ${h}: it is on a turn`))
    b.screen = IDLE
    expect((await b.tick()).state).toBe('delivered')
    const stamp = new Date(b.now - 2 * 60_000)
    expect(b.mail(b.inbox()[0]!).content).toContain(` ${String(stamp.getHours()).padStart(2, '0')}:${String(stamp.getMinutes()).padStart(2, '0')}]`)
  })

  test('a long wait is not told of a bot that has only just started', async () => {
    const b = bot()
    b.screen = null
    await b.queue()
    await b.tick(3 * WAIT_MS)
    b.session = String(b.now)
    b.screen = { idle: false, empty: false, why: 'a prompt is open' }
    await b.tick()
    expect(b.alerts).toEqual([])
    await b.tick(SEEN_MS)
    expect(b.alerts).toHaveLength(1)
  })

  test('due again while the bot is stopped: still one run, and no alert', async () => {
    const b = bot()
    b.screen = null
    await b.queue()
    await b.tick()
    b.now += 3 * WAIT_MS
    await b.queue()
    await b.tick()
    expect(readRuns(b.dir).map(r => r.state)).toEqual(['queued'])
    expect(b.alerts).toEqual([])
  })

  test('unsent text in the box does not hold a channel message', async () => {
    const b = bot()
    await b.queue()
    b.screen = { idle: true, empty: false, why: 'unsent text' }
    expect((await b.tick()).state).toBe('delivered')
  })

  test('the same schedule does not pile up', async () => {
    const b = bot()
    await Promise.all([b.queue(), b.queue(), b.queue()])
    await b.tick(0)
    expect(readRuns(b.dir)).toHaveLength(1)
    b.now += SEEN_MS / 2
    await b.queue() // one is on its way
    await b.tick(0)
    expect(readRuns(b.dir)).toHaveLength(1)
    expect(readdirSync(join(b.dir, 'due'))).toEqual([])
  })

  test('due again after the last one ran, which no pass has seen yet: a run of its own', async () => {
    const b = bot()
    const { id } = await b.queue()
    await b.tick(0)
    b.claim()
    b.transcript(idleArrival(id, b.now), says('end_turn', b.now))
    b.now += 12_000
    await b.queue()
    await b.tick(0)
    expect(readRuns(b.dir).map(r => r.state)).toEqual(['processed', 'delivered'])
  })

  test('due while a slow typing holds the lock: none is lost', async () => {
    const b = bot({ raw: { SCHEDULE_DELIVERY: 'tracked' } })
    for (const n of ['second', 'third']) writeFileSync(join(b.ctx.schedulesDir, `${n}.md`), 'Go.')
    let done!: () => void
    let typing!: () => void
    const reached = new Promise<void>(r => (typing = r))
    b.deps.type = () => {
      typing()
      return new Promise<null>(r => (done = () => r(null)))
    }
    await b.queue()
    const slow = b.tick(0)
    await reached // it holds the lock now
    for (const n of ['second', 'third']) {
      b.now++
      await b.queue(n)
      await b.tick(0).catch(() => {}) // the pass of that one is over at once
    }
    done()
    await slow
    await b.tick(0)
    expect(readRuns(b.dir).map(r => [r.schedule, r.state])).toEqual([['brief', 'delivered'], ['second', 'queued'], ['third', 'queued']])
  })

  test('a due file nobody can read is told, and holds nothing up', async () => {
    const b = bot()
    await b.queue()
    writeFileSync(join(b.dir, 'due', 'a.json'), '{"schedule":')
    writeFileSync(join(b.dir, 'due', 'b.json'), '{"schedule":"x"}')
    expect((await b.tick()).state).toBe('delivered')
    expect(b.alerts).toEqual([expect.stringContaining('could not be read (b.json)')])
    expect(readdirSync(join(b.dir, 'due'))).toEqual([])
  })

  test('two schedules in one minute: one after the other', async () => {
    const b = bot()
    writeFileSync(join(b.ctx.schedulesDir, 'other.md'), 'Other.')
    const id = (await b.queue()).id
    b.now++
    await b.queue('other')
    await b.tick()
    expect([b.run('brief').state, b.run('other').state]).toEqual(['delivered', 'queued'])
    await b.tick()
    expect(b.run('other').state).toBe('queued')
    b.claim()
    b.transcript(idleArrival(id, b.now), says('end_turn', b.now))
    await b.tick()
    expect([b.run('brief').state, b.run('other').state]).toEqual(['processed', 'delivered'])
  })

  test('two ticks at once deliver once', async () => {
    const b = bot()
    await b.queue()
    await Promise.all([b.tick(0), b.tick(0), b.tick(0)])
    expect(b.inbox()).toHaveLength(1)
    expect(b.run().attempts).toBe(1)
  })

  test('a deleted schedule file is missed, and told', async () => {
    const b = bot()
    await b.queue('gone')
    await b.tick()
    expect(b.run('gone').state).toBe('missed')
    expect(b.alerts).toHaveLength(1)
  })
})

describe('not in the session', () => {
  async function claimed() {
    const b = bot()
    const id = (await b.queue()).id
    await b.tick(0)
    b.claim()
    return { b, id }
  }

  test('taken by the channel and never seen: lost, one alert, no second copy', async () => {
    const { b } = await claimed()
    expect((await b.tick(SEEN_MS - 1)).state).toBe('delivered')
    expect(await b.tick(1)).toMatchObject({ state: 'lost', attempts: 1 })
    for (let i = 0; i < 5; i++) await b.tick(SEEN_MS)
    expect(b.inbox()).toEqual([])
    expect(b.alerts).toEqual([expect.stringContaining('LOST: never seen in the session')])
  })

  test('the transcript is read before it counts as lost', async () => {
    const { b, id } = await claimed()
    b.now += SEEN_MS * 3 // no tick in between
    b.transcript(enqueue(id, b.now), idleArrival(id, b.now), says('end_turn', b.now))
    expect((await b.tick()).state).toBe('processed')
    expect(b.inbox()).toEqual([])
  })

  test('in Claude’s own queue: no second copy, the others go on, told in the end', async () => {
    const { b, id } = await claimed()
    writeFileSync(join(b.ctx.schedulesDir, 'other.md'), 'Other.')
    b.transcript(enqueue(id, b.now))
    await b.queue('other')
    b.screen = BUSY
    await b.tick(SEEN_MS)
    expect([b.run().state, b.run('other').state]).toEqual(['delivered', 'queued'])
    b.screen = IDLE
    await b.tick()
    expect([b.run().state, b.run('other').state]).toEqual(['delivered', 'delivered'])
    expect(b.inbox()).toEqual([`${b.run('other').id}-1.json`])
    b.claim()
    b.transcript(idleArrival(b.run('other').id, b.now), says('end_turn', b.now))
    await b.tick()
    expect((await b.tick(STUCK_MS)).state).toBe('unknown')
    expect(b.run('other').state).toBe('processed')
    expect(b.alerts).toHaveLength(1)
  })

  test('in Claude’s own queue when the bot restarts: sent again, to the new session', async () => {
    const { b, id } = await claimed()
    b.transcript(enqueue(id, b.now))
    b.screen = BUSY
    expect((await b.tick()).state).toBe('delivered')
    b.session = String(b.now)
    expect(await b.tick()).toMatchObject({ state: 'queued', attempts: 1 })
    b.screen = IDLE
    expect(await b.tick()).toMatchObject({ state: 'delivered', attempts: 2 })
    b.claim()
    expect((await b.tick(SEEN_MS)).state).toBe('lost') // not in the queue of this session
  })

  test('taken into a turn, as it seems, and then a restart: never sent again', async () => {
    const { b, id } = await claimed()
    b.transcript(enqueue(id, b.now), midRemove(id, b.now))
    b.now += 60_000
    b.session = String(b.now)
    expect(await b.tick()).toMatchObject({ state: 'unknown' })
    expect(b.alerts).toHaveLength(1)
  })

  test('in the mailbox when the bot restarts: the new session takes it, and it is not sent again', async () => {
    const b = bot()
    const { id } = await b.queue()
    await b.tick(0)
    b.session = String(b.now - 1) // and takes it before the next tick
    b.claim()
    expect((await b.tick()).state).toBe('delivered')
    expect(b.inbox()).toEqual([])
    b.transcript(idleArrival(id, b.now))
    expect(await b.tick()).toMatchObject({ state: 'in-session', attempts: 1 })
    b.transcript(says('end_turn', b.now))
    expect((await b.tick()).state).toBe('processed')

    const c = bot2()
    await c.queue()
    await c.tick(0)
    c.session = String(c.now + 1000)
    expect((await c.tick()).state).toBe('delivered') // not taken yet
    expect(c.inbox()).toHaveLength(1)
  })

  test('not seen, and the bot never idle: lost after an hour', async () => {
    const { b } = await claimed()
    b.screen = BUSY
    expect((await b.tick(STUCK_MS)).state).toBe('delivered')
    expect(await b.tick()).toMatchObject({ state: 'lost', attempts: 1 })
    expect(b.alerts).toHaveLength(1)
  })

  test('a copy nobody took is taken back first; with no channel it is typed', async () => {
    const b = bot()
    await b.queue()
    await b.tick(0)
    expect(b.inbox()).toHaveLength(1)
    b.disconnected = 'the channel is not connected'
    expect(await b.tick(SEEN_MS)).toMatchObject({ state: 'delivered', way: 'type', attempts: 2 })
    expect(b.inbox()).toEqual([])
    expect(b.typed).toHaveLength(1)
  })

  test('a second copy, with the same id, which nobody takes either: lost, and taken back', async () => {
    const b = bot()
    const { id } = await b.queue()
    await b.tick(0)
    await b.tick(SEEN_MS)
    expect(b.run()).toMatchObject({ state: 'delivered', attempts: 2 })
    expect(b.inbox()).toHaveLength(1)
    expect(b.mail(b.inbox()[0]!)).toMatchObject({ id, attempt: 2, content: expect.stringContaining('Second copy') })
    expect(await b.tick(SEEN_MS)).toMatchObject({ state: 'lost', note: expect.stringContaining('sent twice') })
    expect(b.inbox()).toEqual([])
    expect(b.alerts).toHaveLength(1)
  })

  test('two of one run in the session are said', async () => {
    const { b, id } = await claimed()
    b.transcript(idleArrival(id, b.now), idleArrival(id, b.now), says('end_turn', b.now))
    expect(await b.tick()).toMatchObject({ state: 'processed', note: 'two copies reached the session' })
  })

  test('no transcript folder: unknown, and no second copy', async () => {
    const { b } = await claimed()
    b.tdir = null
    expect((await b.tick(SEEN_MS)).state).toBe('unknown')
    expect(b.inbox()).toEqual([])
    expect(b.alerts).toHaveLength(1)
  })

  test('a shape nobody knows: unknown, no second copy, never success', async () => {
    const { b, id } = await claimed()
    b.transcript({ ...idleArrival(id, b.now), origin: { kind: 'something' } }, says('end_turn', b.now))
    expect((await b.tick()).state).toBe('unknown')
    await b.tick(SEEN_MS * 2)
    expect(b.inbox()).toEqual([])
    expect(b.alerts).toHaveLength(1)
  })
})

describe('the transcript folder', () => {
  test('a turn it shows as open holds a run, though the screen looks idle; not for long, and not one of another launch', async () => {
    const b = bot()
    b.transcript(typed('hi', b.now), says('tool_use', b.now))
    await b.queue()
    expect(await b.tick()).toMatchObject({ state: 'queued', note: 'it is on a turn' })
    b.session = String(b.now)
    expect((await b.tick()).state).toBe('delivered')
    const c = bot2()
    c.transcript(typed('hi', c.now), says('tool_use', c.now))
    await c.queue()
    expect((await c.tick(9 * 60_000)).state).toBe('queued')
    expect((await c.tick(2 * 60_000)).state).toBe('delivered')
  })

  test('not readable for a moment: tried again, with no verdict and no second copy', async () => {
    const b = bot()
    const id = (await b.queue()).id
    await b.tick(0)
    b.claim()
    const real = b.tdir
    b.tdir = join(home, 'shut')
    mkdirSync(join(b.tdir, 'x.jsonl'), { recursive: true }) // reading it fails
    expect(await b.tick(SEEN_MS)).toMatchObject({ state: 'delivered', attempts: 1 })
    expect(b.inbox()).toEqual([])
    b.tdir = real
    b.transcript(idleArrival(id, b.now), says('end_turn', b.now))
    expect((await b.tick()).state).toBe('processed')
    expect(b.alerts).toEqual([])
  })

  test('not readable for an hour: unknown', async () => {
    const b = bot()
    await b.queue()
    await b.tick(0)
    b.claim()
    b.tdir = join(home, 'shut')
    mkdirSync(join(b.tdir, 'x.jsonl'), { recursive: true })
    expect((await b.tick(STUCK_MS)).state).toBe('delivered')
    expect(await b.tick()).toMatchObject({ state: 'unknown', note: expect.stringContaining('could not be read') })
  })

  test('not readable when it is due: it waits, and what else there is to say is said', async () => {
    const b = bot()
    b.tdir = join(home, 'a-file')
    writeFileSync(b.tdir, '')
    await b.queue('gone')
    b.now++
    await b.queue()
    expect(await b.tick()).toMatchObject({ state: 'queued', attempts: 0, note: expect.stringContaining('could not be read') })
    expect(b.run('gone').state).toBe('missed')
    expect(b.alerts).toHaveLength(1)
  })
})

describe('the clock', () => {
  test('set back 2 hours: one copy, and found', async () => {
    const b = bot()
    const id = (await b.queue()).id
    await b.tick(0)
    b.claim()
    await b.tick(-2 * 60 * 60_000)
    b.transcript(idleArrival(id, b.now), says('end_turn', b.now))
    expect(await b.tick()).toMatchObject({ state: 'processed', attempts: 1 })
    expect(b.inbox()).toEqual([])
    expect(b.alerts).toEqual([])
  })

  test('set back 2 hours while it waits: not held longer, nor lost sooner', async () => {
    const b = bot()
    await b.queue()
    await b.tick(0)
    b.claim()
    expect((await b.tick(-2 * 60 * 60_000)).state).toBe('delivered')
    expect((await b.tick(SEEN_MS - 1)).state).toBe('delivered')
    expect((await b.tick(1)).state).toBe('lost')
  })

  test('set back after it was told that it waits: told again 12 hours later', async () => {
    const b = bot()
    b.screen = BUSY
    await b.queue()
    await b.tick(WAIT_MS)
    b.now -= 30 * WAIT_MS
    await b.tick()
    expect(b.alerts).toHaveLength(1)
    await b.tick(DROP_MS - 1)
    expect(b.alerts).toHaveLength(1)
    await b.tick(1)
    expect(b.alerts).toHaveLength(2)
  })

  test('set back while it is queued: neither dropped nor told', async () => {
    const b = bot()
    b.screen = BUSY
    await b.queue()
    expect((await b.tick(-2 * 60 * 60_000)).state).toBe('queued')
    expect(b.alerts).toEqual([])
  })
})

describe('two in a row that the session never showed', () => {
  async function unseen(raw: Delivery) {
    const b = bot({ raw: { SCHEDULE_DELIVERY: raw } })
    for (let i = 0; i < 2; i++) {
      await b.queue()
      await b.tick(0)
      b.claim()
      expect((await b.tick(SEEN_MS)).state).toBe('lost')
      await b.tick(ALERT_MS)
    }
    return b
  }

  for (const raw of ['channel', 'tracked'] as const)
    test(`${raw}: typed from then on, once each, not proven; said once, until the bot restarts`, async () => {
      const b = await unseen(raw)
      const before = b.typed.length
      expect(b.alerts).toHaveLength(2)
      expect(b.alerts[0]).not.toContain('until the bot restarts')
      expect(b.alerts[1]).toContain('until the agent restarts schedules are typed, and not proven')
      for (let i = 1; i <= 3; i++) {
        await b.queue()
        expect(await b.tick()).toMatchObject({ way: 'type', state: 'typed', note: 'the last two never showed in this session' })
        for (let k = 0; k < 4; k++) await b.tick(SEEN_MS)
        expect(b.typed).toHaveLength(before + i)
      }
      b.session = '2'
      await b.queue()
      expect(await b.tick()).toMatchObject({ way: raw === 'channel' ? 'channel' : 'type', state: 'delivered' })
      expect(b.alerts).toHaveLength(2)
    })

  test('not with one that was seen in between, nor without knowing the launch', async () => {
    const b = bot()
    const lose = async () => {
      await b.queue()
      await b.tick(0)
      b.claim()
      await b.tick(SEEN_MS)
    }
    await lose()
    const id = (await b.queue()).id
    await b.tick(0)
    b.claim()
    b.transcript(idleArrival(id, b.now), says('end_turn', b.now))
    await b.tick()
    await lose()
    await b.queue()
    expect(await b.tick()).toMatchObject({ way: 'channel' })
    const c = bot2()
    c.session = null
    for (let i = 0; i < 3; i++) {
      await c.queue()
      expect(await c.tick()).toMatchObject({ way: 'channel' })
      c.claim()
      await c.tick(SEEN_MS)
    }
  })
})

describe('alerts', () => {
  /** Three schedules whose files are gone. */
  async function three() {
    const b = bot()
    for (const n of ['a', 'b', 'c']) {
      await b.queue(n)
      b.now++
    }
    return b
  }

  test('one per bot, with all runs, at most one in half an hour', async () => {
    const b = await three()
    await b.tick()
    expect(b.alerts).toHaveLength(1)
    for (const n of ['a', 'b', 'c']) expect(b.alerts[0]).toContain(`schedule "${n}"`)
    for (let i = 0; i < 5; i++) {
      await b.queue('a')
      await b.tick()
    }
    expect(b.alerts).toHaveLength(1)
    await b.tick(ALERT_MS)
    expect(b.alerts).toHaveLength(2)
    expect(b.alerts[1]).toContain('(5 times)')
    await b.tick()
    expect(readStore(b.dir).alerts).toEqual([])
  })

  test('not while there is an alert that its Claude does not answer; after it', async () => {
    const b = await three()
    b.outage = true
    await b.tick()
    await b.tick(ALERT_MS)
    expect(b.alerts).toEqual([])
    b.outage = false
    await b.tick()
    expect(b.alerts).toHaveLength(1)
  })

  test('not sent: kept, and tried again less and less often; after it was sent every half hour again', async () => {
    const b = await three()
    b.alertFails = true
    let tries = 0
    const alert = b.deps.alert!
    b.deps.alert = m => (tries++, alert(m))
    await b.tick()
    const at: number[] = []
    for (let min = 1; min <= 24 * 60; min++) {
      const was = tries
      await b.tick()
      if (tries > was) at.push(min)
    }
    expect(at).toEqual([5, 15, 35, 75, 155, 315, 635, 995, 1355])
    b.alertFails = false
    await b.tick(6 * 60 * 60_000)
    expect(b.alerts).toEqual([expect.stringContaining('schedule "c"')])
    await b.queue('a')
    await b.tick(ALERT_MS - 1)
    expect(b.alerts).toHaveLength(1)
    await b.tick(1)
    expect(b.alerts).toHaveLength(2)
  })

  test('sent while another pass holds the lock: cleared all the same, and not sent twice', async () => {
    const b = await three()
    let sent!: () => void
    const alert = b.deps.alert!
    b.deps.alert = async m => {
      await new Promise<void>(r => (sent = r))
      return alert(m)
    }
    await advanceRuns(b.ctx, b.log, b.deps)
    const release = tryMachineLock(join(b.dir, 'lock'))!
    sent()
    await alertsSent()
    release()
    b.deps.alert = alert
    for (let i = 0; i < 5; i++) await b.tick(ALERT_MS)
    expect(b.alerts).toHaveLength(1)
    expect(readStore(b.dir).alerts).toEqual([])
  })

  test('not in the quiet hours of the auth alerts; after them', async () => {
    const b = await three()
    b.ctx.raw = { SCHEDULE_DELIVERY: 'channel', ALERT_TIMEZONE: 'UTC', ALERT_QUIET_HOURS: '22:00-07:00' }
    b.now = Date.UTC(2026, 0, 7, 23, 0)
    for (let i = 0; i < 8; i++) await b.tick(59 * 60_000)
    expect(b.alerts).toEqual([])
    await b.tick(10 * 60_000)
    expect(b.alerts).toHaveLength(1)
  })

  test('an auth outage that is never told of holds nothing; one that is does', async () => {
    const b = await three()
    delete b.deps.authOutage
    b.ctx.stateDir = join(b.ctx.botDir, '.watchdog')
    mkdirSync(b.ctx.stateDir)
    const outage = (o: object) => writeFileSync(join(b.ctx.stateDir, 'auth-health.json'), JSON.stringify({ v: 1, outage: { key: 'k', ...o } }))
    outage({ alerted: true })
    await b.tick()
    expect(b.alerts).toEqual([])
    outage({ alerted: false, seeded: true })
    await b.tick()
    expect(b.alerts).toHaveLength(1)
  })

  test('a tick that breaks off after it lost a run still tells of it', async () => {
    const b = await three()
    b.deps.disconnected = async () => {
      throw new Error('boom')
    }
    await b.queue()
    await expect(b.tick()).rejects.toThrow('boom')
    b.deps.disconnected = async () => null
    await b.tick()
    expect(b.alerts).toHaveLength(1)
    expect(b.alerts[0]).toContain('schedule "a"')
  })

  test('a tick that breaks off after it took a copy back still sends the second one', async () => {
    const b = bot()
    await b.queue()
    await b.tick(0)
    b.deps.disconnected = async () => {
      throw new Error('boom')
    }
    await expect(b.tick(SEEN_MS)).rejects.toThrow('boom')
    b.deps.disconnected = async () => null
    expect(await b.tick()).toMatchObject({ state: 'delivered', attempts: 2 })
    expect(b.alerts).toEqual([])
  })

  test('what came up while one was being sent is told too', async () => {
    const b = await three()
    let sent!: () => void
    const alert = b.deps.alert!
    b.deps.alert = async m => {
      await new Promise<void>(r => (sent = r))
      return alert(m)
    }
    await advanceRuns(b.ctx, b.log, b.deps)
    await b.queue('d')
    await advanceRuns(b.ctx, b.log, b.deps)
    sent()
    await alertsSent()
    b.deps.alert = alert
    await b.tick(ALERT_MS)
    expect(b.alerts).toHaveLength(2)
    expect(b.alerts[1]).toContain('schedule "d"')
    expect(b.alerts[1]).not.toContain('schedule "a"')
  })

  test('a slow send does not hold up the tick', async () => {
    const b = await three()
    let sent!: (ok: boolean) => void
    b.deps.alert = () => new Promise(r => (sent = r))
    await advanceRuns(b.ctx, b.log, b.deps) // returns
    expect(b.run('a').state).toBe('missed')
    expect(readStore(b.dir).alerts).toHaveLength(3)
    sent(true)
    await alertsSent()
    await b.tick()
    expect(readStore(b.dir).alerts).toEqual([])
  })
})

describe('in the session, but not finished', () => {
  async function inSession(...recs: object[]) {
    const b = bot()
    const id = (await b.queue()).id
    await b.tick(0)
    b.claim()
    b.transcript(idleArrival(id, b.now), ...recs)
    return b
  }

  test('an error turn: failed and told, once the bot is idle', async () => {
    const b = await inSession(apiError())
    b.screen = BUSY
    expect((await b.tick()).state).toBe('in-session')
    b.screen = IDLE
    expect((await b.tick()).state).toBe('failed')
    expect(b.alerts).toHaveLength(1)
    expect(b.alerts[0]).toContain('authentication_failed')
  })

  test('a long turn is left alone, an idle bot without an end is unknown', async () => {
    const b = await inSession(says('tool_use'))
    b.screen = BUSY
    expect((await b.tick(STUCK_MS * 2)).state).toBe('in-session')
    b.screen = IDLE
    expect((await b.tick()).state).toBe('unknown')
    expect(b.alerts).toHaveLength(1)
  })

  test('never idle: an end after 3 hours, told once', async () => {
    const b = await inSession(says('tool_use'))
    b.screen = BUSY
    await b.tick()
    expect((await b.tick(RUN_MS - 120_000)).state).toBe('in-session')
    expect(await b.tick(120_000)).toMatchObject({ state: 'unknown', note: 'in the session, and no finished turn after 3 hours' })
    await b.tick(ALERT_MS)
    await b.tick(ALERT_MS)
    expect(b.alerts).toHaveLength(1)
  })

  test('the bot was restarted: failed at once', async () => {
    const b = await inSession(says('tool_use'))
    b.screen = BUSY
    expect((await b.tick()).state).toBe('in-session')
    b.session = '2'
    expect(await b.tick()).toMatchObject({ state: 'failed', note: 'the session ended before the turn did' })
    expect(b.alerts).toHaveLength(1)
  })

  test('the bot was stopped: failed at the second look', async () => {
    const b = await inSession(says('tool_use'))
    b.screen = null
    expect((await b.tick()).state).toBe('in-session')
    expect(await b.tick()).toMatchObject({ state: 'failed', note: 'the session ended before the turn did' })
  })

  test('its turn finished right before the restart: processed', async () => {
    const b = await inSession(says('end_turn'))
    b.session = '2'
    expect((await b.tick()).state).toBe('processed')
  })
})

describe('typed instead', () => {
  const cases: [string, (b: ReturnType<typeof bot>) => void, RegExp][] = [
    ['not provisioned', b => (b.ctx.botCmd = 'claude'), /does not load server:scheduler/],
    ['not connected', b => (b.disconnected = 'the channel is not connected (no-presence)'), /not connected/],
    ['a slash command', b => writeFileSync(join(b.ctx.schedulesDir, 'brief.md'), '---\ncron: "* * * * *"\n---\n/compact'), /slash/],
    ['no channel messages at all', b => (b.ctx.childEnv = { BOT_CHANNEL_DELIVERY: 'inject' }), /typed delivery/],
    ['switched off meanwhile', b => (b.ctx.raw = { ...AWAKE }), /SCHEDULE_DELIVERY/],
  ]
  for (const [name, change, why] of cases)
    test(name, async () => {
      const b = bot()
      change(b)
      const id = (await b.queue()).id
      const followed = followsRuns(b.ctx)
      expect(await b.tick()).toMatchObject({ state: followed ? 'delivered' : 'typed', way: 'type', why: expect.stringMatching(why) })
      expect(b.typed).toHaveLength(1)
      expect(b.typed[0]).toMatch(followed ? new RegExp(`^\\[scheduled-tick .{16}, run ${id}\\] `) : /^\[scheduled-tick .{16}\] /)
      expect(b.inbox()).toEqual([])
      await b.tick()
      expect(b.typed).toHaveLength(1)
    })

  test('not into unsent text, and not two in one moment', async () => {
    const b = bot({ botCmd: 'claude' })
    writeFileSync(join(b.ctx.schedulesDir, 'other.md'), 'Other.')
    await b.queue()
    b.now++
    await b.queue('other')
    b.screen = { idle: true, empty: false, why: 'unsent text' }
    expect(await b.tick()).toMatchObject({ state: 'queued', note: 'unsent text' })
    b.screen = IDLE
    await b.tick(0)
    await b.tick(1000)
    expect(b.typed).toHaveLength(1)
    await b.tick()
    expect(b.typed).toHaveLength(1) // one at a time, also typed
    b.transcript(pasted(b.typed[0]!, b.now))
    b.screen = BUSY
    await b.tick()
    b.screen = IDLE
    b.transcript(says('end_turn', b.now))
    await b.tick()
    expect(b.typed).toHaveLength(2)
  })
})

/** With a transcript folder of this bot where Claude Code has them by default. */
async function withProjects(ctx: BotContext, fn: () => Promise<void>) {
  mkdirSync(join(home, 'config', 'projects', escapeCwd(ctx.botDir)), { recursive: true })
  const was = process.env.CLAUDE_CONFIG_DIR
  process.env.CLAUDE_CONFIG_DIR = join(home, 'config')
  try {
    await fn()
  } finally {
    if (was === undefined) delete process.env.CLAUDE_CONFIG_DIR
    else process.env.CLAUDE_CONFIG_DIR = was
  }
}

describe('tracked: typed, and followed', () => {
  async function typedRun(over: Partial<BotContext> = {}) {
    const b = bot({ raw: { SCHEDULE_DELIVERY: 'tracked' }, botCmd: 'claude', ...over })
    const id = (await b.queue()).id
    expect(await b.tick(0)).toMatchObject({ state: 'delivered', way: 'type' })
    expect(b.run().why).toBeUndefined()
    expect(b.typed).toEqual([expect.stringMatching(new RegExp(`^\\[scheduled-tick .{16}, run ${id}\\] `))])
    expect(b.inbox()).toEqual([])
    return { b, id }
  }

  test('in the session, then done', async () => {
    const { b } = await typedRun()
    b.transcript(pasted(b.typed[0]!, b.now))
    b.screen = BUSY
    expect(await b.tick()).toMatchObject({ state: 'in-session', how: 'idle' })
    b.transcript(says('end_turn', b.now))
    expect((await b.tick()).state).toBe('processed')
    expect(b.alerts).toEqual([])
  })

  test('an error turn: failed and told', async () => {
    const { b } = await typedRun()
    b.transcript(pasted(b.typed[0]!, b.now), apiError(b.now))
    expect(await b.tick()).toMatchObject({ state: 'failed', note: 'authentication_failed' })
    expect(b.alerts).toHaveLength(1)
  })

  test('not seen: lost, one alert, never typed again', async () => {
    const { b } = await typedRun()
    expect((await b.tick(SEEN_MS)).state).toBe('lost')
    for (let i = 0; i < 4; i++) await b.tick(SEEN_MS)
    expect(b.typed).toHaveLength(1)
    expect(b.alerts).toEqual([expect.stringContaining('LOST: never seen in the session')])
  })

  test('the bot restarted before it was seen: typed once more, then lost', async () => {
    const { b, id } = await typedRun()
    b.session = '2'
    expect(await b.tick()).toMatchObject({ state: 'delivered', attempts: 2 })
    expect(b.typed[1]).toContain(`Second copy of run ${id}`)
    b.session = '3'
    expect(await b.tick()).toMatchObject({ state: 'lost', note: expect.stringContaining('sent twice') })
    expect(b.typed).toHaveLength(2)
  })

  // The session is fixtures/fake-claude.ts; the first look at it says idle and empty.
  for (const raw of ['tracked', 'channel'])
    needs('tmux').describe(`at a real input box, ${raw}`, () => {
      const f = (n: string) => join(home, 'fake', n)
      const of = (n: string) => (existsSync(f(n)) ? readFileSync(f(n), 'utf8') : '')
      const submitted = () => of('submitted.jsonl').split('\n').filter(Boolean).map(l => JSON.parse(l) as string)
      const until = async (pred: () => boolean | Promise<boolean>) => {
        for (let i = 0; i < 100 && !(await pred()); i++) await Bun.sleep(50)
      }
      const shows = async (text: string) => ((await capturePane('pip')) ?? '').includes(text)

      async function up() {
        const b = bot({ raw: { SCHEDULE_DELIVERY: raw } })
        b.disconnected = 'the channel is not connected'
        delete b.deps.type
        mkdirSync(f(''))
        writeFileSync(f('plain'), '')
        await newSession('pip', { cwd: home, command: ['bun', join(ROOT, 'tests/fixtures/fake-claude.ts')], env: { FAKE_DIR: f(''), BOT_NAME: 'pip', SEEYOURAI_HOME: home } })
        await until(() => shows('for shortcuts'))
        await b.queue()
        return b
      }
      afterEach(async () => {
        await killTestServer(process.env.TMUX_TMPDIR)
        await stopServers(f('mcp.pids'))
      })
      // The stand-in redraws within 30ms: looks 50ms apart, so a wait that runs out takes half as long.
      beforeAll(() => { process.env.BOT_INJECT_LOOK_MS = '50' })
      afterAll(() => { delete process.env.BOT_INJECT_LOOK_MS })

      test('in copy mode: not typed, and nothing is left behind; after it, typed', async () => {
        const b = await up()
        await execCapture(['tmux', 'copy-mode', '-t', 'pip'])
        expect(await b.tick()).toMatchObject({ state: 'queued', attempts: 0, note: expect.stringContaining('copy mode') })
        await execCapture(['tmux', 'send-keys', '-t', 'pip', '-X', 'cancel'])
        await until(() => shows('for shortcuts'))
        expect(await shows('scheduled-tick')).toBe(false)
        expect((await b.tick()).state).toBe('delivered')
        expect(submitted()).toEqual([expect.stringContaining('Say good morning.')])
      })

      for (const [what, file, why] of [['a dialog', 'dialog', 'dialog'], ['a person’s words', 'draft', 'unsent text']] as const)
        test(`${what} came after the look: no key is pressed`, async () => {
          const b = await up()
          writeFileSync(f(file), 'my own words')
          await until(() => shows(file === 'dialog' ? 'proceed?' : 'my own'))
          expect(await b.tick()).toMatchObject({ state: 'queued', note: expect.stringContaining(why) })
          expect([of('keys'), submitted()]).toEqual(['', []])
        })

      for (const [what, then] of [['a dialog opens', 'dialog'], ['a person types', ' and mine']] as const)
        test(`${what} right after the paste: no Enter`, async () => {
          const b = await up()
          writeFileSync(f('on-paste'), then)
          expect(await b.tick()).toMatchObject({ state: 'queued', note: expect.stringContaining('not submitted') })
          expect([of('keys'), submitted()]).toEqual(['', []])
          expect(runInFlight(b.ctx)).toBe(true) // no /clear behind it
          b.screen = { idle: true, empty: false, why: 'there is unsent text in its input box' }
          expect((await b.tick()).state).toBe('queued')
          expect(submitted()).toEqual([])
        })

      test('the Enter is swallowed: pressed again, in the same pass', async () => {
        const b = await up()
        writeFileSync(f('on-enter'), 'swallow')
        expect((await b.tick()).state).toBe('delivered')
        expect(submitted()).toEqual([expect.stringContaining('Say good morning.')])
      })

      test('every Enter is swallowed: it waits, not lost; the next pass submits that text, not a second one', async () => {
        const b = await up()
        const swallow = setInterval(() => writeFileSync(f('on-enter'), 'swallow'), 10)
        try {
          expect(await b.tick()).toMatchObject({ state: 'queued', attempts: 0, note: expect.stringContaining('did not submit') })
        } finally {
          clearInterval(swallow)
        }
        // Not there at the next Enter: the tick has returned, so no Enter of its is still on its
        // way, and an empty one is a no-op (waiting for the file to go only ran out the clock).
        writeFileSync(f('on-enter'), '')
        b.screen = BUSY
        expect((await b.tick(2 * SEEN_MS)).state).toBe('queued')
        b.screen = { idle: true, empty: false, why: 'there is unsent text in its input box' }
        expect((await b.tick()).state).toBe('delivered')
        expect(submitted()).toEqual([expect.stringContaining('Say good morning.')])
        expect(b.alerts).toEqual([])
      }, 20_000)

      test('a folded paste that nobody can tell from another one is never sent later', async () => {
        const b = await up()
        writeFileSync(join(b.ctx.schedulesDir, 'brief.md'), 'a\nb\nc\nd')
        expect((await b.tick()).state).toBe('delivered')
        expect(submitted()).toHaveLength(1)
        await execCapture(['tmux', 'send-keys', '-t', 'pip', '-l', 'x']) // what an Enter would send
        writeFileSync(f('draft'), '[Pasted text #2 +5 lines]') // a person's, as long as ours
        await until(() => shows('#2 +5'))
        b.screen = { idle: true, empty: false, why: 'there is unsent text in its input box' }
        await b.tick()
        expect((await b.tick(SEEN_MS)).state).toBe('lost')
        expect(submitted()).toHaveLength(1)
      })
    })

  for (const provider of [undefined, { name: 'ollama', configDir: '/none' } as never])
    describe(`its typing is refused, and it was taken all the same${provider ? ', a provider bot' : ''}`, () => {
      async function refused() {
        const b = bot({ raw: { SCHEDULE_DELIVERY: 'tracked' }, provider })
        const got: string[] = []
        b.deps.type = async p => (got.push(p) === 1 ? 'Enter did not submit it' : null)
        await b.queue()
        expect(await b.tick()).toMatchObject({ state: 'queued', attempts: 0 })
        expect(runInFlight(b.ctx)).toBe(true)
        return { b, got }
      }

      test('in the session: followed, not typed again, no alert; the restart then ends it', async () => {
        const { b, got } = await refused()
        b.transcript(pasted(got[0]!, b.now))
        b.screen = BUSY
        expect(await b.tick()).toMatchObject({ state: 'in-session', attempts: 1, way: 'type' })
        await b.tick(WAIT_MS)
        expect(b.alerts).toEqual([])
        b.session = '2'
        b.screen = IDLE
        expect(await b.tick()).toMatchObject({ state: 'failed', note: 'the session ended before the turn did' })
        expect(got).toHaveLength(1)
      })

      test('seen only after a restart: not typed again', async () => {
        const { b, got } = await refused()
        b.transcript(pasted(got[0]!, b.now))
        b.session = '2'
        expect((await b.tick()).state).toBe('failed')
        expect(got).toHaveLength(1)
      })

      test('the same with a second copy, after a restart: it is of the new session', async () => {
        const b = bot({ raw: { SCHEDULE_DELIVERY: 'tracked' }, provider })
        await b.queue()
        expect((await b.tick()).state).toBe('delivered')
        b.session = '2'
        b.typeFails = 'Enter did not submit it'
        expect(await b.tick()).toMatchObject({ state: 'queued', attempts: 1 })
        b.transcript(pasted(b.typed[0]!, b.now))
        b.screen = BUSY
        expect(await b.tick()).toMatchObject({ state: 'in-session', attempts: 2 })
      })

      test('in Claude’s own queue: not typed again; after a restart, as a second copy', async () => {
        const { b, got } = await refused()
        b.transcript({ ...enqueue('x', b.now), content: got[0] })
        expect((await b.tick()).state).toBe('delivered')
        expect(got).toHaveLength(1)
        b.session = '2'
        expect(await b.tick()).toMatchObject({ state: 'delivered', attempts: 2 })
        expect(got[1]).toContain('Second copy')
      })
    })

  test('the path of an image stays text: Claude Code would make something else of it, and the box not hold it', async () => {
    const b = bot({ raw: { SCHEDULE_DELIVERY: 'tracked' } })
    const image = join(home, 'a.png')
    writeFileSync(image, '')
    writeFileSync(join(b.ctx.schedulesDir, 'brief.md'), `Look at\n${image}\nand go.`)
    await b.queue()
    await b.tick()
    expect(b.typed[0]).toContain(`\n\`${image}\`\n`)
  })

  test('refused for an hour: told once, the first one only is tried in a pass, and nothing counts as handed over', async () => {
    const b = bot({ raw: { SCHEDULE_DELIVERY: 'tracked' } })
    writeFileSync(join(b.ctx.schedulesDir, 'other.md'), 'Other.')
    let tries = 0
    b.deps.type = async () => (tries++, 'Enter did not submit it')
    await b.queue()
    b.now++
    await b.queue('other')
    for (let i = 1; i <= 5; i++) {
      await b.tick()
      expect(tries).toBe(i)
    }
    for (let i = 0; i < 11; i++) {
      await b.tick(WAIT_MS)
      await b.queue()
    }
    expect(b.run()).toMatchObject({ state: 'queued', attempts: 0, note: 'Enter did not submit it' })
    expect(b.run().deliveredAt).toBeUndefined()
    expect(b.alerts).toHaveLength(1)
    expect(b.alerts[0]).toContain('schedule "brief": has waited for an hour: Enter did not submit it')
  })

  test('a window wrap-up queues beside a start that is still waiting', async () => {
    const b = bot({ raw: { SCHEDULE_DELIVERY: 'tracked' } })
    await b.queue()
    const wrap = '[scheduled-tick 2026-12-08 17:00] The window for "brief" has ended. Wrap up and note where you got to.'
    await queueRun(b.ctx, 'brief', b.log, b.deps, { prompt: wrap })
    await b.tick()
    const runs = readRuns(b.dir).filter(r => r.schedule === 'brief')
    expect(runs).toHaveLength(2)
    expect(runs.some(r => r.prompt === wrap)).toBe(true)
  })

  test('a prepared prompt (no run id in it) that is typed is still found in the session, not called lost', async () => {
    const b = bot({ raw: { SCHEDULE_DELIVERY: 'tracked' } })
    const prompt = '[scheduled-tick 2026-12-08 03:06] Time to run the "brief" schedule. Execute it now.\n\nDo the pass.'
    const id = await queueRun(b.ctx, 'brief', b.log, b.deps, { prompt })
    await b.tick()
    expect(b.typed).toHaveLength(1)
    expect(b.typed[0]).toContain(`, run ${id}]`)
    expect(b.typed[0]!.endsWith('Do the pass.')).toBe(true)
    b.transcript(pasted(b.typed[0]!, b.now), says('end_turn', b.now))
    expect((await b.tick()).state).toBe('processed')
  })

  test('a typed run that never shows is still LOST (the tag does not hide it)', async () => {
    const b = bot({ raw: { SCHEDULE_DELIVERY: 'tracked' } })
    await queueRun(b.ctx, 'brief', b.log, b.deps, { prompt: '[scheduled-tick 2026-12-08 03:06] Do the pass.' })
    await b.tick()
    b.transcript(typed('something else', b.now), says('end_turn', b.now))
    expect((await b.tick(SEEN_MS + 1)).state).toBe('lost')
  })

  test('refused, and the schedule edited meanwhile: the same text again', async () => {
    const b = bot({ raw: { SCHEDULE_DELIVERY: 'tracked' } })
    const got: string[] = []
    b.deps.type = async p => (got.push(p) === 1 ? 'Enter did not submit it' : null)
    await b.queue()
    await b.tick()
    writeFileSync(join(b.ctx.schedulesDir, 'brief.md'), 'Something else.')
    b.ctx.raw = { ...AWAKE }
    await b.queue()
    expect((await b.tick()).state).toBe('typed')
    expect(got[1]).toBe(got[0]!)
  })

  test('the typing did not work: it waits, with the reason, and is typed later', async () => {
    const b = bot({ raw: { SCHEDULE_DELIVERY: 'tracked' } })
    b.typeFails = 'a dialog is open'
    await b.queue()
    expect(await b.tick()).toMatchObject({ state: 'queued', attempts: 0, note: 'a dialog is open' })
    b.typeFails = null
    expect(await b.tick()).toMatchObject({ state: 'delivered', attempts: 1 })
    expect(b.typed).toHaveLength(1)
  })

  test('an error after the typing does not type it again', async () => {
    const b = bot({ raw: { SCHEDULE_DELIVERY: 'tracked' } })
    b.deps.type = async p => {
      b.typed.push(p)
      throw new Error('boom')
    }
    await b.queue()
    expect((await b.tick()).state).toBe('delivered')
    b.transcript(pasted(b.typed[0]!, b.now), says('end_turn', b.now))
    expect((await b.tick()).state).toBe('processed')
    expect(b.typed).toHaveLength(1)
  })

  test('nowhere to look: typed, not proven', async () => {
    const b = bot({ raw: { SCHEDULE_DELIVERY: 'tracked' } })
    b.tdir = null
    await b.queue()
    expect(await b.tick()).toMatchObject({ state: 'typed', note: 'no transcript to look in' })
  })

  test('ack: required cannot be answered: noted, and told only of a bot that has the channel', async () => {
    for (const [raw, n] of [['tracked', 0], ['channel', 1]] as const) {
      const b = bot2()
      b.ctx.raw = { ...AWAKE, SCHEDULE_DELIVERY: raw }
      b.disconnected = 'the channel is not connected'
      writeFileSync(join(b.ctx.schedulesDir, 'brief.md'), '---\ncron: "0 9 * * *"\nack: required\n---\nGo.')
      for (let i = 0; i < 3; i++) {
        await b.queue()
        await b.tick()
        b.transcript(pasted(b.typed.at(-1)!, b.now), says('end_turn', b.now))
        expect((await b.tick()).state).toBe('processed')
        await b.tick(ALERT_MS + ACK_MS)
      }
      expect(describeRun(b.run()).text).toBe('done: its turn finished; typed, so it cannot say it is done')
      expect(b.alerts).toHaveLength(n)
    }
  })

  test('a provider bot: typed, proven in its own transcripts; a second copy after a restart says so', async () => {
    const provider = { name: 'ollama', configDir: join(home, 'providers', 'pip', 'claude') } as never
    const b = bot({ raw: { SCHEDULE_DELIVERY: 'channel' }, provider, stateDir: join(home, 'pip', '.watchdog') })
    delete b.deps.transcripts
    const projects = join(home, 'providers', 'pip', 'claude', 'projects', escapeCwd(b.ctx.botDir))
    mkdirSync(projects, { recursive: true })
    writeFileSync(join(home, 'providers', 'pip', 'running'), '')
    await b.queue()
    expect(await b.tick(0)).toMatchObject({ state: 'delivered', way: 'type', why: expect.stringContaining('typed delivery') })
    b.session = '2'
    expect(await b.tick()).toMatchObject({ state: 'delivered', attempts: 2 })
    expect(b.typed[1]).toContain('Second copy')
    put(join(projects, 's.jsonl'), pasted(b.typed[0]!, b.now), says('end_turn', b.now))
    expect((await b.tick()).state).toBe('processed')
  })

  test('its launch does not match its declaration any more: not proven, and no second copy', async () => {
    const b = bot({ raw: { SCHEDULE_DELIVERY: 'tracked' }, stateDir: join(home, 'pip', '.watchdog') })
    delete b.deps.transcripts
    mkdirSync(join(home, 'providers', 'pip'), { recursive: true })
    writeFileSync(join(home, 'providers', 'pip', 'running'), '')
    await withProjects(b.ctx, async () => {
      await b.queue()
      expect((await b.tick()).state).toBe('typed')
    })
  })

  for (const cmd of ['CLAUDE_CONFIG_DIR=/x claude', "env 'HOME=/x' claude", 'cd /x && claude', 'claude --worktree', './run.sh', './claude.sh', 'claude-wrapper', `claude --settings '{"env":{"CLAUDE_CONFIG_DIR":"/x"}}'`])
    test(`a transcript somewhere else: typed, not proven, never twice: ${cmd}`, async () => {
      const b = bot({ botCmd: `${cmd} --dangerously-load-development-channels server:scheduler` })
      delete b.deps.transcripts
      await withProjects(b.ctx, async () => {
        await b.queue()
        expect(await b.tick()).toMatchObject({ state: 'typed', way: 'type', why: expect.stringMatching(/BOT_CMD/) })
        for (let i = 0; i < 4; i++) await b.tick(SEEN_MS)
        expect(b.typed).toHaveLength(1)
        expect(b.alerts).toEqual([])
        // The same with a command that can be followed.
        b.ctx.botCmd = CMD
        await b.queue()
        expect(await b.tick()).toMatchObject({ state: 'delivered', way: 'channel' })
      })
    })
})

test('where a transcript is: what is followed, and what is not', async () => {
  const b = bot()
  writeFileSync(join(b.ctx.botDir, 'here.json'), '{"model":"x"}')
  writeFileSync(join(b.ctx.botDir, 'away.json'), '{"env":{"CLAUDE_CONFIG_DIR":"/x"}}')
  for (const ok of ['claude', 'FOO=1 /opt/bin/claude --model x', 'exec env A=b nice claude', `claude --append-system-prompt "cd into nothing, then claude.sh"`, 'claude --settings here.json', 'claude --settings=here.json', 'claude --settings gone.json'])
    expect([ok, unfollowed(ok, b.ctx.botDir)]).toEqual([ok, null])
  for (const no of ['claude.sh', 'bash run', 'claude --settings away.json', 'claude --settings=away.json', `claude --settings "${join(b.ctx.botDir, 'away.json')}"`, 'env -C /x claude', '', "claude 'unclosed"])
    expect([no, unfollowed(no, b.ctx.botDir)]).toEqual([no, expect.stringMatching(/transcript/)])
  const refused = (BOT_CMD: string) => channelRefusal({ BOT_CMD, BOT_DIR: b.ctx.botDir })
  for (const ok of ['claude --mcp-config  .mcp.json', 'claude --mcp-config=./.mcp.json --strict-mcp-config', 'claude --x "cd y"']) expect([ok, refused(ok)]).toEqual([ok, null])
  for (const no of ['claude --mcp-config  x.json', 'claude --mcp-config=x.json', 'claude --strict-mcp-config']) expect([no, refused(no)]).toEqual([no, expect.stringMatching(/mcp-config/)])
})

needs('tmux').test('the transcripts of a session are where its tmux server says, not the tick', async () => {
  const b = bot()
  delete b.deps.transcripts
  const there = join(home, 'elsewhere')
  const was = process.env.CLAUDE_CONFIG_DIR
  await execCapture(['tmux', 'new-session', '-d', '-s', b.ctx.tmuxSession, '-e', `CLAUDE_CONFIG_DIR=${there}`, 'sleep 60'])
  try {
    process.env.CLAUDE_CONFIG_DIR = join(home, 'of-the-tick')
    for (const root of [there, join(home, 'of-the-tick')]) mkdirSync(join(root, 'projects', escapeCwd(b.ctx.botDir)), { recursive: true })
    const { id } = await b.queue()
    await b.tick(0)
    b.claim()
    put(join(there, 'projects', escapeCwd(b.ctx.botDir), 's.jsonl'), idleArrival(id, b.now), says('end_turn', b.now))
    expect((await b.tick()).state).toBe('processed')
  } finally {
    if (was === undefined) delete process.env.CLAUDE_CONFIG_DIR
    else process.env.CLAUDE_CONFIG_DIR = was
    await killTestServer(process.env.TMUX_TMPDIR)
  }
})

describe('ack: required', () => {
  async function ackBot() {
    const b = bot()
    writeFileSync(join(b.ctx.schedulesDir, 'brief.md'), '---\ncron: "0 9 * * *"\nack: required\n---\nSay good morning.')
    const id = (await b.queue()).id
    await b.tick(0)
    expect(b.mail(b.inbox()[0]!).content).toContain(`schedule_done with id "${id}"`)
    b.claim()
    b.transcript(idleArrival(id, b.now), says('end_turn', b.now))
    expect((await b.tick()).state).toBe('processed')
    return { b, id }
  }

  test('in time: kept with the run', async () => {
    const { b, id } = await ackBot()
    mkdirSync(join(b.dir, 'acks'))
    writeFileSync(join(b.dir, 'acks', `${id}.json`), JSON.stringify({ id, line: 'said it' }))
    expect(await b.tick()).toMatchObject({ ackLine: 'said it' })
    await b.tick(ACK_MS * 2)
    expect(b.alerts).toEqual([])
    expect(describeRun(b.run()).text).toContain('said it is done')
  })

  test('not in time: told once, though the turn finished', async () => {
    const { b } = await ackBot()
    await b.tick(ACK_MS + 1)
    await b.tick(ACK_MS)
    expect(b.alerts).toHaveLength(1)
    expect(describeRun(b.run()).text).toContain('has NOT said')
  })

  test('also when the schedule ran 30 times since; and a late one still counts', async () => {
    const { b, id } = await ackBot()
    writeFileSync(join(b.ctx.schedulesDir, 'brief.md'), 'Without.')
    for (let i = 0; i < 30; i++) {
      const next = (await b.queue()).id
      await b.tick()
      b.claim()
      b.transcript(idleArrival(next, b.now), says('end_turn', b.now))
      await b.tick()
    }
    expect(readRuns(b.dir)).toHaveLength(21)
    expect(readdirSync(join(b.dir, 'seen'))).toContain(`${id}-1.json`) // schedule_done looks there
    expect(b.alerts).toHaveLength(1)
    expect(b.alerts[0]).toContain('has not said that it is done')
    mkdirSync(join(b.dir, 'acks'))
    writeFileSync(join(b.dir, 'acks', `${id}.json`), JSON.stringify({ id, line: 'late' }))
    await b.tick()
    expect(readRuns(b.dir).find(r => r.id === id)).toMatchObject({ ackLine: 'late' })
  })
})

test('a damaged runs file is set aside and told, and schedules go on', async () => {
  const b = bot()
  mkdirSync(b.dir, { recursive: true })
  writeFileSync(join(b.dir, 'runs.json'), '{ no')
  await b.queue()
  expect((await b.tick()).state).toBe('delivered')
  expect(b.alerts).toEqual([expect.stringContaining('could not be read')])
  expect(existsSync(join(b.dir, 'runs.json.bad'))).toBe(true)
})

test('a runs file with no run in a run’s place: set aside too, and the schedules are still shown', async () => {
  const b = bot()
  mkdirSync(b.dir, { recursive: true })
  for (const bad of ['{"runs":[null]}', '{"runs":[{"id":"x"}]}', 'null']) {
    writeFileSync(join(b.dir, 'runs.json'), bad)
    expect(lastRuns(b.dir).size).toBe(0)
    await b.tick()
    expect(readRuns(b.dir)).toEqual([])
  }
  await b.queue()
  expect((await b.tick()).state).toBe('delivered')
})

test('old runs go, with their files; the newest of each schedule stay', async () => {
  const b = bot()
  const old = (n: number, schedule: string): ScheduleRun => ({ id: `m${n}-0000000${n % 10}`, schedule, queuedAt: n, state: 'processed', attempts: 1 })
  writeStore(b.dir, { alerts: [], runs: [old(1, 'rare'), ...Array.from({ length: 40 }, (_, i) => old(i + 2, 'brief'))] })
  mkdirSync(join(b.dir, 'seen'))
  writeFileSync(join(b.dir, 'seen', 'm2-00000002-1.json'), '{}')
  writeFileSync(join(b.dir, 'seen', 'm1-00000001-1.json'), '{}')
  await b.queue()
  await b.tick()
  expect(readRuns(b.dir).filter(r => r.schedule === 'brief')).toHaveLength(20)
  expect(readRuns(b.dir).filter(r => r.schedule === 'rare')).toHaveLength(1)
  expect(readdirSync(join(b.dir, 'seen'))).toEqual(['m1-00000001-1.json'])
})

describe('readScreen', () => {
  const rule = '─'.repeat(60)
  const pane = (above: string, inBox = '❯ ') => `${above}\n${rule}\n${inBox}\n${rule}\n  ⏵⏵ bypass permissions on\n`
  test('idle, a draft, a turn, a prompt, nothing', () => {
    expect(readScreen(pane('✻ Baked for 12s'))).toEqual(IDLE)
    expect(readScreen(pane('⏺ This:\n  * a list in its answer…\n  Do you want to proceed?')).idle).toBe(true)
    expect(readScreen(pane('', '❯ half a sentence'))).toMatchObject({ idle: true, empty: false })
    expect(readScreen(pane('✻ Baking… (12s · esc to interrupt)')).idle).toBe(false)
    expect(readScreen(pane('✳ Baking… (12s · thinking)')).idle).toBe(false)
    expect(readScreen('Do you want to proceed?\n❯ 1. Yes\n  2. No\n\nEsc to cancel').idle).toBe(false)
    expect(readScreen(null).idle).toBe(false)
  })
  test('an answer that quotes a busy screen is not a busy screen', () => {
    for (const said of ['⏺ It says "esc to interrupt" while it works.', '⏺ Like this:\n\n  ✻ Baking… (12s · esc to interrupt)\n  * Baking…', '❯ what does esc to interrupt mean?\n\n⏺ It stops me.\n\n✻ Baked for 12s'])
      expect(readScreen(pane(said))).toEqual(IDLE)
  })
  // 2.1.333, right after a start.
  const started = (top: string, box = '❯\u00a0\x1b[7mT\x1b[0;2mry "fix lint errors"\x1b[0m') =>
    ['  /remote-control is active · Continue here, on your phone, or at', '  https://claude.ai/code/session_0123456789', '', '⏺ Auto now compacts near 400k tokens · /autocompact 1m to opt out', '', top, box, '─'.repeat(80), '  ⏵⏵ bypass permissions on (shift+tab to cycle)                            /rc', ''].join('\n')
  test('a bot that has just started, with its name in the rule above the box, also on a narrow screen', () => {
    for (const top of [`${'─'.repeat(60)} webbot-on-a-machine ─`, '──── webbot-on-… ─']) {
      expect(readScreen(started(top))).toEqual(IDLE)
      expect(readScreen(started(top, '❯\u00a0'))).toEqual(IDLE)
    }
    expect(readScreen(started('── not a rule ──', '  ❯ 1. Yes')).idle).toBe(false)
  })
  test('a long list of agents below the box is no dialog', () => {
    const agents = ['  ⏺ main', ...Array.from({ length: 9 }, (_, i) => `  ◯ general-purpose  task ${i}`)].join('\n')
    expect(readScreen(`${pane('⏺ ok')}\n${agents}\n`)).toEqual(IDLE)
    expect(readScreen(`${pane('⏺ ok')}\n${'some output\n'.repeat(7)}`).idle).toBe(false)
  })
  test('every frame of the spinner, with and without what follows, is busy', () => {
    for (const glyph of '·✢✳✶✻✽*')
      for (const line of [`${glyph} Baking…`, `${glyph} Baking… (2s)`, `${glyph} Baking the bread… (2s · ↓ 12 tokens · esc to interrupt)`]) {
        expect(readScreen(pane(`⏺ Reading.\n\n${line}`)).idle).toBe(false)
        expect(readScreen(pane(`⏺ Reading.\n\n${line}\n  ⎿  Tip: something`)).idle).toBe(false)
      }
    expect(readScreen(pane('').replace('permissions on', 'permissions on · esc to interrupt')).idle).toBe(false)
  })
})

// --- bots that did not opt in -----------------------------------------------------

describe('runSchedule', () => {
  afterEach(() => killTestServer(process.env.TMUX_TMPDIR))

  /** A pane that writes down each line typed into it, and says when it is reading and when it wrote a line. */
  /** `withBox`: the pane first draws Claude Code's empty input box, as typing is only done at one. */
  async function pane(ctx: BotContext, withBox = false) {
    const out = join(home, 'typed.txt')
    const screen = join(home, 'screen.txt')
    writeFileSync(screen, CLAUDE_CODE_SCREENS.idle)
    const made = await execCapture(['tmux', 'new-session', '-d', '-s', ctx.tmuxSession, `${withBox ? `cat '${screen}'; ` : ''}tmux wait-for -S reading; ${writeDownLines(out, 'line')}`])
    if (made.code !== 0) throw new Error(`no pane: ${made.stderr}`)
    await paneSignal('reading')
    return {
      /** What was typed, once `want` has come. */
      typedText: (want: string) => untilWritten(out, 'line', text => text.includes(want)),
      /** Types a line of its own, behind anything typed before it, and returns what came before. */
      before: async (mark: string) => {
        await execCapture(['tmux', 'send-keys', '-t', ctx.tmuxSession, '-l', mark])
        await execCapture(['tmux', 'send-keys', '-t', ctx.tmuxSession, 'Enter'])
        return (await untilWritten(out, 'line', text => text.endsWith(`${mark}\n`))).slice(0, -`${mark}\n`.length)
      },
    }
  }

  for (const raw of [{}, { SCHEDULE_DELIVERY: 'type' }, { SCHEDULE_DELIVERY: 'chanel' }] as Record<string, string>[])
    needs('tmux').test(`typed at once, no run kept: ${JSON.stringify(raw)}`, async () => {
      const b = bot({ raw })
      const { typedText } = await pane(b.ctx, true)
      await runSchedule(b.ctx, 'brief', b.log)
      const text = await typedText('good morning')
      const stamp = /scheduled-tick (.{16})\]/.exec(text)![1]!
      expect(text).toBe(buildSchedulePrompt('brief', 'Say good morning.', stamp) + '\n')
      expect(b.logs).toEqual([expect.stringMatching(/^injecting schedule: brief \(17b body inline\) → tmux\(pip\)$/)])
      // No run is kept; the hand-over still counts as the schedule's last fire.
      expect(existsSync(join(schedulerDir(home, b.ctx.botName), 'runs.json'))).toBe(false)
      expect(Object.keys(JSON.parse(readFileSync(join(schedulerDir(home, b.ctx.botName), 'fired.json'), 'utf8')))).toEqual(['brief'])
    })

  needs('tmux').test('opted in, but a folder that is not declared, which no tick looks after: typed', async () => {
    const b = bot({ botEnvPath: undefined })
    const { typedText } = await pane(b.ctx, true)
    await runSchedule(b.ctx, 'brief', b.log)
    expect(await typedText('good morning')).toMatch(/^\[scheduled-tick .{16}\] /)
    expect(existsSync(join(schedulerDir(home, b.ctx.botName), 'runs.json'))).toBe(false)
  })

  needs('tmux').test('opted in: queued, and nothing typed into a pane without an input box', async () => {
    const b = bot()
    const { before } = await pane(b.ctx)
    await runSchedule(b.ctx, 'brief', b.log)
    expect(b.run()).toMatchObject({ state: 'queued', note: expect.stringContaining('input box') })
    expect(await before('mark')).toBe('')
  })

  test('not running: as before without it, held with it', async () => {
    const off = bot({ raw: {} })
    await runSchedule(off.ctx, 'brief', off.log)
    expect(off.logs.at(-1)).toContain('not running — skipping brief')
    off.ctx.raw = { SCHEDULE_DELIVERY: 'channel' }
    await runSchedule(off.ctx, 'brief', off.log)
    expect(off.run()).toMatchObject({ state: 'queued', note: 'it is not running' })
  })
})

// --- the channel server -----------------------------------------------------------

describe('channels/scheduler/server.ts', () => {
  const running: ChannelServer[] = []
  afterEach(async () => {
    for (const s of running.splice(0)) await s.stop()
  })

  /** Started and handshaken, then waits for the line that says where it got to (`up` = presence written, inbox drained, watching). */
  async function server(env: Record<string, string> = {}, o: { shake?: boolean; until?: string } = {}) {
    const s = startChannelServer('channels/scheduler/server.ts', { BOT_NAME: 'pip', SEEYOURAI_HOME: home, ...env })
    running.push(s)
    const init = await s.initialize()
    if (o.shake !== false) {
      s.initialized()
      await s.logged(o.until ?? ']: up\n')
    }
    return { ...s, init, messages: s.delivered }
  }

  const D = () => join(home, 'scheduler', 'pip')
  const mail = (name: string, rec: object, mode = 0o600) => {
    mkdirSync(join(D(), 'inbox'), { recursive: true })
    // Hidden and ending in .tmp, as the harness writes it (atomic-write.ts): a server that is
    // running reads every *.json in the inbox, so a temp name ending in .json was claimed in the
    // moment between the write and the chmod (ENOENT here, seen once on macOS CI).
    const tmp = join(D(), 'inbox', `.${name}.tmp`)
    writeFileSync(tmp, JSON.stringify(rec))
    chmodSync(tmp, mode)
    renameSync(tmp, join(D(), 'inbox', name))
  }
  const rec = (id: string, over: object = {}) => ({ id, schedule: 'brief', attempt: 1, ts: iso(T0), expires: Date.now() + 60_000, content: 'do it', ...over })

  test('hands on what the harness wrote, says what it is, and is present', async () => {
    const s = await server()
    expect(s.init.capabilities.experimental).toEqual({ 'claude/channel': {} })
    expect(s.init.instructions).toContain('schedules/ folder')
    expect(s.init.instructions).toContain('Do them.')
    expect((await s.call('tools/list', {})).tools.map((t: { name: string }) => t.name)).toEqual(['schedule_done'])
    mail(`${ID}-1.json`, rec(ID))
    await s.until(() => s.messages().length, 'the run')
    expect(s.messages()).toEqual([{ content: 'do it', meta: { schedule: 'brief', id: ID, attempt: '1', ts: iso(T0) } }])
    expect(readdirSync(join(D(), 'seen'))).toEqual([`${ID}-1.json`])
    expect(readdirSync(join(D(), 'inbox'))).toEqual([])
    expect(JSON.parse(readFileSync(join(D(), 'presence.json'), 'utf8')).pid).toBe(s.proc.pid)
  })

  test('before the handshake is done, and while the bot goes to sleep, it takes nothing', async () => {
    mkdirSync(join(home, 'brain', '.watchdog'), { recursive: true })
    const sleep = (state: string) => writeFileSync(join(home, 'brain', '.watchdog', 'idle-state.json'), JSON.stringify({ state }))
    sleep('sleeping')
    mail(`${ID}-1.json`, rec(ID))
    const s = await server({ BOT_DIR: join(home, 'brain') }, { shake: false })
    // It has answered a request since it connected: one that did not wait would be present by now.
    await s.settled()
    expect(existsSync(join(D(), 'presence.json'))).toBe(false)
    s.initialized()
    await s.logged(']: up\n')
    await s.settled()
    expect(existsSync(join(D(), 'presence.json'))).toBe(true)
    expect([s.messages().length, readdirSync(join(D(), 'inbox')).length]).toEqual([0, 1])
    sleep('awake')
    const two = 'mabc1234-00000002'
    mail(`${two}-1.json`, rec(two))
    await s.until(() => s.messages().length === 2, 'both runs')
    expect(s.messages().map(m => m.meta.id).sort()).toEqual([ID, two].sort())
  })

  test('no name of a bot: it takes nothing, makes nothing, and has no tool', async () => {
    mkdirSync(join(home, 'scheduler', 'bot', 'inbox'), { recursive: true })
    const at = join(home, 'scheduler', 'bot', 'inbox', `${ID}-1.json`)
    writeFileSync(at, JSON.stringify(rec(ID)), { mode: 0o600 })
    for (const BOT_NAME of ['../bot']) {
      const s = await server({ BOT_NAME }, { until: ']: off: no usable BOT_NAME' })
      expect((await s.call('tools/list', {})).tools).toEqual([])
      expect(s.messages()).toEqual([])
      await s.stop()
    }
    expect(existsSync(at)).toBe(true)
    expect(readdirSync(join(home, 'scheduler'))).toEqual(['bot'])
    expect(readdirSync(join(home, 'scheduler', 'bot'))).toEqual(['inbox'])
  })

  test('not: a link, a file others can write, an old one, something else', async () => {
    const outside = join(home, 'x.json')
    writeFileSync(outside, JSON.stringify(rec('mabc1234-00000001')))
    mkdirSync(join(D(), 'inbox'), { recursive: true })
    symlinkSync(outside, join(D(), 'inbox', 'mabc1234-00000001-1.json'))
    mail('mabc1234-00000002-1.json', rec('mabc1234-00000002'), 0o666)
    mail('mabc1234-00000003-1.json', rec('mabc1234-00000003', { expires: Date.now() - 1 }))
    mail('mabc1234-00000004-1.json', { hello: 1 })
    mail('mabc1234-00000005-1.json', rec('mabc1234-00000005'))
    // Up = it has been through the inbox once; settled = all that it sent then has been read.
    const s = await server()
    await s.settled()
    expect(s.messages().map(m => m.meta.id)).toEqual(['mabc1234-00000005'])
    expect(readdirSync(join(D(), 'inbox')).sort()).toEqual(['mabc1234-00000001-1.json', 'mabc1234-00000002-1.json'])
  })

  test('schedule_done records, for a run it was sent, and nothing else', async () => {
    const s = await server()
    mail(`${ID}-1.json`, rec(ID))
    await s.until(() => s.messages().length, 'the run')
    const done = (args: object) => s.call('tools/call', { name: 'schedule_done', arguments: args })
    expect((await done({ id: 'mabc1234-99999999', line: 'x' })).isError).toBe(true)
    expect((await done({ id: '../../pwned', line: 'x' })).isError).toBe(true)
    expect((await done({ id: ID, line: '  ' })).isError).toBe(true)
    expect((await done({ id: ID, line: 'all\ngood' })).isError).toBe(false)
    expect(readdirSync(join(D(), 'acks'))).toEqual([`${ID}.json`])
    expect(JSON.parse(readFileSync(join(D(), 'acks', `${ID}.json`), 'utf8'))).toMatchObject({ id: ID, line: 'all good' })
  })

  test('where Claude Code takes no channel messages it claims nothing and is not present', async () => {
    mail(`${ID}-1.json`, rec(ID))
    const s = await server({ BOT_CHANNEL_DELIVERY: 'inject' }, { until: ']: off: this agent takes no channel messages' })
    await s.settled()
    expect(s.messages()).toEqual([])
    expect(readdirSync(join(D(), 'inbox'))).toEqual([`${ID}-1.json`])
    expect(existsSync(join(D(), 'presence.json'))).toBe(false)
  })

  test('a second one, of a claude that the bot itself started, takes nothing; when the first goes it takes over', async () => {
    const one = await server()
    const two = await server({}, { until: 'another session of this agent reads already; waiting' })
    for (let i = 10; i < 30; i++) mail(`mabc1234-000000${i}-1.json`, rec(`mabc1234-000000${i}`))
    await one.until(() => one.messages().length === 20, 'all 20 runs')
    await two.settled()
    expect([one.messages().length, two.messages().length]).toEqual([20, 0])
    expect(JSON.parse(readFileSync(join(D(), 'presence.json'), 'utf8')).pid).toBe(one.proc.pid)
    await one.stop()
    mail(`${ID}-1.json`, rec(ID))
    await two.until(() => two.messages().length, 'the run, by the second one')
    expect(two.messages().map(m => m.meta.id)).toEqual([ID])
  })

  test('takes what the harness writes: the two ends fit', async () => {
    const b = bot()
    const s = await server()
    const id = (await b.queue()).id
    await b.tick(0)
    await s.until(() => s.messages().length, 'the run')
    expect(s.messages()[0].meta).toMatchObject({ id, schedule: 'brief', attempt: '1' })
    expect(s.messages()[0].content).toContain('Say good morning.')
  })
})

// --- on and off --------------------------------------------------------------------

describe('schedules channel on|off', () => {
  function declared(env: string, mcp?: string) {
    const dir = join(home, 'brain')
    mkdirSync(join(home, 'bots'), { recursive: true })
    mkdirSync(dir, { recursive: true })
    const envPath = join(home, 'bots', 'pip.env')
    writeFileSync(envPath, `# mine\nBOT_DIR=${dir}\nHEARTBEAT=off\n${env}`)
    if (mcp !== undefined) writeFileSync(join(dir, '.mcp.json'), mcp)
    return {
      env: () => readFileSync(envPath, 'utf8'),
      mcp: () => readFileSync(join(dir, '.mcp.json'), 'utf8'),
      set: (on: boolean | Delivery) => setScheduleDelivery(join(home, 'bots'), 'pip', on === true ? 'channel' : on || 'type', ROOT),
    }
  }

  test('with a heartbeat, typing at once is written down; tracked is the default without it', async () => {
    const d = declared("BOT_CMD='claude'\n")
    writeFileSync(join(home, 'bots', 'pip.env'), d.env().replace('HEARTBEAT=off\n', ''))
    await d.set('type')
    expect(parseEnvFile(d.env()).SCHEDULE_DELIVERY).toBe('type')
    await d.set('tracked')
    expect(parseEnvFile(d.env()).SCHEDULE_DELIVERY).toBe('tracked')
  })

  test('on, again, and off: only its own part comes and goes', async () => {
    const env = "BOT_CMD='claude --x --dangerously-load-development-channels server:web --y'\nTELEGRAM_BOT_TOKEN=1:a\n"
    const mcp = JSON.stringify({ mcpServers: { web: { command: 'bun', args: ['w'] } }, other: 1 }, null, 2) + '\n'
    const d = declared(env, mcp)
    const before = d.env()
    expect((await d.set(true)).join('\n')).toMatch(/formatting may have changed[^]*seeyourai agent restart pip/)
    expect(d.env()).toContain('server:web server:scheduler --y')
    expect(d.env()).toContain('SCHEDULE_DELIVERY=channel')
    expect(JSON.parse(d.mcp())).toEqual({ mcpServers: { web: { command: 'bun', args: ['w'] }, scheduler: { command: 'bun', args: ['--no-env-file', `--config=${join(ROOT, 'bunfig.toml')}`, join(ROOT, 'channels/scheduler/server.ts')] } }, other: 1 })
    const [onEnv, onMcp] = [d.env(), d.mcp()]
    expect((await d.set(true)).join('\n')).not.toContain('restart')
    expect([d.env(), d.mcp()]).toEqual([onEnv, onMcp])
    expect((await d.set(false)).join('\n')).toContain('typed')
    expect(d.env()).toBe(before)
    expect(d.mcp()).toBe(mcp)
    expect((await d.set(false)).join('\n')).not.toContain('formatting')
    expect([d.env(), d.mcp()]).toEqual([before, mcp])
  })

  test('on twice, the second time from another harness folder: off takes it out', async () => {
    const d = declared("BOT_CMD='claude'\n", '{"mcpServers":{"web":{"command":"bun"}}}')
    await d.set(true)
    const moved = join(home, 'moved')
    mkdirSync(join(moved, 'channels', 'scheduler'), { recursive: true })
    writeFileSync(join(moved, 'channels', 'scheduler', 'server.ts'), '')
    await setScheduleDelivery(join(home, 'bots'), 'pip', 'channel', moved)
    expect(d.mcp()).toContain(moved)
    await d.set(false)
    expect(JSON.parse(d.mcp())).toEqual({ mcpServers: { web: { command: 'bun' } } })
    expect(d.env()).not.toMatch(/scheduler|SCHEDULE_DELIVERY/)
  })

  test('a second BOT_CMD line: refused, nothing changed', async () => {
    const d = declared("BOT_CMD='claude'\n")
    await d.set(true)
    appendFileSync(join(home, 'bots', 'pip.env'), "BOT_CMD='claude --dangerously-load-development-channels server:scheduler --model x'\n")
    const before = [d.env(), d.mcp()]
    await expect(d.set(false)).rejects.toThrow(/BOT_CMD is set 2 times/)
    expect([d.env(), d.mcp()]).toEqual(before)
  })

  test('a bot with nothing yet', async () => {
    const d = declared("BOT_CMD='claude'\n")
    await d.set(true)
    expect(d.env()).toContain("BOT_CMD='claude --dangerously-load-development-channels server:scheduler'")
    await d.set(false)
    expect(parseEnvFile(d.env()).BOT_CMD).toBe('claude')
  })

  for (const [name, env, why] of [
    ['another provider', 'BOT_PROVIDER=ollama\nBOT_PROVIDER_MODEL=m\n', /provider/],
    ['locked down', "BOT_CMD='claude --restricted'\n", /locked down/],
    ['provisioned', 'PROVISIONED_PROFILE=restricted\n', /locked down/],
    ['other MCP servers', "BOT_CMD='claude --mcp-config /x.json'\n", /mcp-config/],
    ['transcripts elsewhere', "BOT_CMD='CLAUDE_CONFIG_DIR=/x claude'\n", /CLAUDE_CONFIG_DIR/],
    ['another folder', "BOT_CMD='cd /x && claude'\n", /folder/],
    ['a wrapper', 'BOT_CMD=/x/run.sh\n', /does not start claude/],
    ['a pipe', "BOT_CMD='claude | tee log'\n", /by hand/],
    ['the = form', "BOT_CMD='claude --dangerously-load-development-channels=server:web'\n", /space/],
    ['--channels, which would be dropped', "BOT_CMD='claude --channels plugin:telegram@x'\n", /--channels/],
  ] as const)
    test(`refused, nothing changed: ${name}`, async () => {
      const d = declared(env, '{}')
      const before = d.env()
      await expect(d.set(true)).rejects.toThrow(why)
      expect([d.env(), d.mcp()]).toEqual([before, '{}'])
    })

  for (const [env, mcp] of [
    ['', undefined],
    ['BOT_CMD="claude --x"\r\nOTHER=1\r\n', '{"mcpServers":{"web":{"command":"bun"}}}'],
    ['BOT_CMD=\n', '{\n\t"mcpServers": {}\n}'],
    ["BOT_CMD='claude'\n", ''],
  ] as const)
    test(`off leaves what was there: ${JSON.stringify([env, mcp])}`, async () => {
      const d = declared(env, mcp)
      const before = parseEnvFile(d.env())
      await d.set(true)
      await d.set(true)
      await d.set(false)
      const { BOT_CMD, ...rest } = parseEnvFile(d.env())
      const { BOT_CMD: was, ...others } = before
      expect([BOT_CMD, rest]).toEqual([was || 'claude', others])
      expect(JSON.parse(d.mcp())).toEqual({ mcpServers: JSON.parse(mcp || '{}').mcpServers ?? {} })
    })

  test('off after an edit by hand: only its own part goes', async () => {
    const d = declared("BOT_CMD='claude'\n")
    await d.set(true)
    const env = join(home, 'bots', 'pip.env')
    writeFileSync(env, d.env().replace('server:scheduler', 'server:scheduler --model x'))
    writeFileSync(join(home, 'brain', '.mcp.json'), JSON.stringify({ mcpServers: { ...JSON.parse(d.mcp()).mcpServers, mine: { command: 'm' } } }))
    await d.set(false)
    expect(d.env()).toMatch(/BOT_CMD='?claude --model x'?\n/)
    expect(d.env()).not.toContain('SCHEDULE_DELIVERY')
    expect(JSON.parse(d.mcp())).toEqual({ mcpServers: { mine: { command: 'm' } } })
  })

  test('off with a broken .mcp.json: typing is back all the same, and it says what is left', async () => {
    const d = declared("BOT_CMD='claude'\n")
    const before = d.env()
    await d.set(true)
    writeFileSync(join(home, 'brain', '.mcp.json'), '{ broken')
    expect((await d.set(false)).join('\n')).toMatch(/not valid JSON.*by hand/)
    expect(parseEnvFile(d.env())).toEqual(parseEnvFile(before))
    expect(d.mcp()).toBe('{ broken')
  })

  test('tracked: one line, nothing else; from channel to tracked the channel goes', async () => {
    const d = declared("BOT_CMD='claude'\n")
    const before = d.env()
    expect((await d.set('tracked')).join('\n')).not.toContain('restart')
    expect(d.env()).toBe(before + 'SCHEDULE_DELIVERY=tracked\n')
    expect(existsSync(join(home, 'brain', '.mcp.json'))).toBe(false)
    await d.set('channel')
    expect(d.env()).toContain('SCHEDULE_DELIVERY=channel')
    await d.set('tracked')
    expect(parseEnvFile(d.env())).toEqual(parseEnvFile(before + 'SCHEDULE_DELIVERY=tracked\n'))
    await d.set('type')
    expect(parseEnvFile(d.env())).toEqual(parseEnvFile(before))
  })

  test('tracked: also for a provider bot and one that is locked down, not where the transcript is elsewhere', async () => {
    const d = declared('BOT_PROVIDER=ollama\nBOT_PROVIDER_MODEL=m\n')
    await d.set('tracked')
    expect(d.env()).toContain('SCHEDULE_DELIVERY=tracked')
    await declared("BOT_CMD='claude --restricted'\n").set('tracked')
    const e = declared("BOT_CMD='cd /x && claude'\n")
    await expect(e.set('tracked')).rejects.toThrow(/folder/)
    expect(e.env()).not.toContain('SCHEDULE_DELIVERY')
  })

  test('a broken .mcp.json stops it before anything is changed', async () => {
    const d = declared('BOT_CMD=claude\n', '{ broken')
    const before = d.env()
    await expect(d.set(true)).rejects.toThrow(/not valid JSON/)
    expect([d.env(), d.mcp()]).toEqual([before, '{ broken'])
  })

  test('the pure parts', () => {
    expect(hasChannelFlag(CMD, 'scheduler')).toBe(true)
    expect(hasChannelFlag(CMD, 'sched')).toBe(false)
    expect(hasChannelFlag('claude server:scheduler', 'scheduler')).toBe(false)
    expect(removeChannelFlag(CMD, 'scheduler').cmd).toBe('claude --dangerously-load-development-channels server:web')
    expect(removeChannelFlag('claude', 'scheduler')).toEqual({ cmd: 'claude', changed: false })
    expect(removeMcpServer('{ no', 'x')).toEqual({ json: '{ no', changed: false })
    expect(removeMcpServer(null, 'x').changed).toBe(false)
  })
})

// --- shown --------------------------------------------------------------------------

describe('shown', () => {
  test('the last run per schedule: text, json and calendar', async () => {
    const b = bot()
    mkdirSync(join(home, 'bots'))
    const env = (how: string) => writeFileSync(join(home, 'bots', 'pip.env'), `BOT_DIR=${b.ctx.botDir}\nSCHEDULE_DELIVERY=${how}\n`)
    env('channel')
    const gather = () => gatherSchedules({ seeyouraiHome: home, includeDeclared: true, hasSession: async () => true })
    expect((await gather())[0]!.schedules[0]!.lastRun).toBeUndefined()
    expect(formatSchedulesText(await gather())).not.toContain('last run')

    b.now = Date.now()
    await b.queue()
    b.screen = BUSY
    await b.tick(0)
    expect((await gather())[0]!.schedules[0]!.lastRun).toMatchObject({ state: 'queued', way: null })
    b.screen = IDLE
    await b.tick(0)
    b.claim()
    b.tdir = null
    await b.tick(SEEN_MS)
    const data = await gather()
    expect(data[0]!.schedules[0]!.lastRun).toMatchObject({ state: 'unknown', way: 'channel' })
    expect(formatSchedulesText(data)).toMatch(/last run .* UNKNOWN \(no transcript to look in\) {2}· {2}by channel/)
    expect(buildCalendar(data, new Date()).unfinished).toMatchObject([{ bot: 'pip', schedule: 'brief' }])
    env('type') // switched off: nothing follows it any more
    expect(buildCalendar(await gather(), new Date()).unfinished).toEqual([])
    expect((await gather())[0]!.schedules[0]!.lastRun).toBeUndefined()
    env('channel')

    writeStore(b.dir, { alerts: [], runs: [{ ...b.run(), state: 'processed' }] })
    expect(buildCalendar(await gather(), new Date()).unfinished).toEqual([])
  })
})
