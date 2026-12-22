// The minute tick and an agent that sits idle with cards it could start: nudged once, also after a restart, and left alone
// when it is busy, waits on somebody, or its owner said so. A temp home, an invented agent, clocks passed in, nothing typed.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resolveBotContext } from '../src/agents/config.ts'
import { tickOne } from '../src/commands/tick.ts'
import { escapeCwd } from '../src/lib/core/transcript.ts'
import { readRuns, schedulerDir } from '../src/schedules/runs.ts'
import { writeSleepState } from '../src/session/sleep-state.ts'
import { mkdtempSync } from './tmp'

const NOW = Date.UTC(2026, 11, 12, 15, 0, 0)
const MIN = 60_000
const HOUR = 60 * MIN
const NAME = 'built-in-idle-check'

let claudeBefore: string | undefined
beforeEach(() => { claudeBefore = process.env.CLAUDE_CONFIG_DIR })
afterEach(() => {
  if (claudeBefore === undefined) delete process.env.CLAUDE_CONFIG_DIR
  else process.env.CLAUDE_CONFIG_DIR = claudeBefore
})

function rig(o: { env?: string; cards?: number } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'syai-idle-check-'))
  const dir = join(home, 'checkouts', 'helperbot')
  const state = join(dir, '.watchdog')
  for (const d of [join(dir, 'schedules'), state, join(home, 'bots'), join(home, 'jobs')]) mkdirSync(d, { recursive: true })
  writeFileSync(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${dir}\nBOT_CMD=claude\nALERT_TIMEZONE=UTC\n${o.env ?? ''}`)
  const card = (n: number, front = '') => {
    mkdirSync(join(dir, 'backlog', 'tasks'), { recursive: true })
    const lines = { status: 'To Do', assignee: '[]', labels: '[]', dependencies: '[]', ...Object.fromEntries(front.split('\n').filter(Boolean).map(l => l.split(/: (.*)/))) }
    writeFileSync(join(dir, 'backlog', 'tasks', `help-${n} - Card.md`), `---\nid: HELP-${n}\ntitle: Card ${n}\n${Object.entries(lines).map(([k, v]) => `${k}: ${v}`).join('\n')}\n---\n`)
  }
  for (let i = 1; i <= (o.cards ?? 2); i++) card(i)
  const job = (id: string, j: object, at = NOW) => {
    const f = join(home, 'jobs', `${id}.json`)
    writeFileSync(f, JSON.stringify({ id, createdAt: at, ...j }))
    utimesSync(f, at / 1000, at / 1000)
  }
  const transcripts = join(home, 'claude', 'projects', escapeCwd(dir))
  mkdirSync(transcripts, { recursive: true })
  const turnAt = (ms: number) => writeFileSync(join(transcripts, 's.jsonl'), JSON.stringify({ type: 'assistant', timestamp: new Date(ms).toISOString(), message: { role: 'assistant', stop_reason: 'end_turn', content: [{ type: 'text', text: 'done' }] } }) + '\n')
  turnAt(NOW - HOUR)
  const launchedAt = (ms: number) => { const f = join(state, 'launch_fast_exits'); writeFileSync(f, '0\n'); utimesSync(f, ms / 1000, ms / 1000) }
  launchedAt(NOW - 2 * HOUR)

  const sent: { at: number; prompt: string }[] = []
  const logs: string[] = []
  /** One tick. The agent is read from its files again each time, as after a restart. */
  const tick = async (now: number, t: { busy?: string; plan?: number; real?: boolean } = {}) => {
    process.env.CLAUDE_CONFIG_DIR = join(home, 'claude')
    const ctx = await resolveBotContext({ selfHarnessDir: home, botEnvPath: join(home, 'bots', 'helperbot.env'), botNameOverride: 'helperbot', env: { ...process.env, SEEYOURAI_HOME: home } })
    const hooks = { now: () => now, notFree: async () => t.busy ?? null, planUsed: async () => t.plan ?? null }
    const before = sent.length
    await tickOne(ctx, {
      autosync: async () => {}, log: async m => { logs.push(m) }, roster: ['helperbot'], startDreamRead: () => {},
      ...(t.real ? {} : { run: async (_c: unknown, name: string, _l: unknown, p?: { prompt: string }) => { if (name === NAME) sent.push({ at: now, prompt: p!.prompt }); return true } }),
    }, new Date(now), hooks)
    return sent.length - before
  }
  /** A tick a minute from `from` for `minutes`; the minutes it was nudged in. */
  const run = async (from: number, minutes: number, step = 1) => {
    const out: number[] = []
    for (let m = 0; m < minutes; m += step) if (await tick(from + m * MIN)) out.push(m)
    return out
  }
  return { home, dir, state, card, job, turnAt, launchedAt, tick, run, sent, logs }
}

describe('an idle agent with cards it could start', () => {
  test('gets one plain line, once', async () => {
    const r = rig()
    expect(await r.run(NOW, 20)).toEqual([0])
    expect(r.sent[0]!.prompt).not.toContain('\n')
    expect(r.sent[0]!.prompt).toContain('you have 2 cards you can start and no job running, so go on with HELP-1 now')
  })

  test('is nudged after a restart: 10 minutes after it started, and the wait from before still counts', async () => {
    const r = rig()
    r.launchedAt(NOW - MIN) // the update restarted it, and it forgot its work
    expect(await r.run(NOW, 20)).toEqual([9]) // it started a minute before NOW
    r.launchedAt(NOW + 11 * MIN) // restarted again, right after a nudge: not nudged again at once
    expect(await r.run(NOW + 20 * MIN, 15)).toEqual([])
    expect(await r.run(NOW + 35 * MIN, 15)).toHaveLength(1)
  })

  test('nudges that change nothing come further and further apart: 30 minutes, 2 hours, 8 hours, then once a day', async () => {
    const r = rig({ env: 'ALERT_QUIET_HOURS=off\nHEARTBEAT=off\nIDLE_CHECK=on\n' })
    const hours = (await r.run(NOW, 72 * 60, 5)).map(m => m / 60)
    expect(hours).toEqual([0, 0.5, 2.5, 10.5, 34.5, 58.5])
  }, 30_000)

  test('a card that moved, or a job it ran, starts the wait again; never more than 12 in 24 hours', async () => {
    const r = rig({ cards: 30, env: 'ALERT_QUIET_HOURS=off\n' })
    await r.tick(NOW)
    r.card(1, 'status: Done')
    expect(await r.run(NOW + 5 * MIN, 5)).toEqual([0])
    r.job('j-abc123', { agent: 'helperbot', status: 'done' }, NOW + 6 * MIN)
    expect(await r.run(NOW + 10 * MIN, 5)).toEqual([0])
    for (let i = 2; i < 30; i++) { r.card(i, 'status: Done'); await r.tick(NOW + (10 + i * 5) * MIN) }
    expect(r.sent).toHaveLength(12)
  })

  test('the real delivery: queued as a followed run, and a sleeping agent is asked to wake', async () => {
    const r = rig()
    writeSleepState(r.dir, { state: 'asleep', at: NOW - HOUR })
    await r.tick(NOW, { real: true })
    expect(readFileSync(join(r.dir, '.watchdog', 'wake-request'), 'utf8')).toContain('schedule')
    writeSleepState(r.dir, { state: 'awake', at: NOW })
    await r.tick(NOW + MIN, { real: true })
    expect(readRuns(schedulerDir(r.home, 'helperbot')).filter(x => x.schedule === NAME)).toMatchObject([{ state: 'queued', prompt: expect.stringContaining('HELP-1') }])
  })
})

describe('is left alone', () => {
  const quiet = async (name: string, r: ReturnType<typeof rig>, t: Parameters<ReturnType<typeof rig>['tick']>[1] = {}, at = NOW) => {
    expect(await r.tick(at, t), name).toBe(0)
  }
  test('with no board, no cards, or only cards it cannot start', async () => {
    await quiet('no board', rig({ cards: 0 }))
    for (const front of ['labels: [needs-you]', 'labels: [blocked]', 'labels: [stopped-by-you]', 'assignee: ["@human"]', 'assignee: ["@otherbot"]', 'dependencies: [HELP-99]', 'status: Done']) {
      const r = rig({ cards: 0 })
      r.card(1, front)
      await quiet(front, r)
    }
  })
  test('while a job of its own is queued or runs; a finished one, or one of another agent, does not count', async () => {
    for (const j of [{ agent: 'helperbot', status: 'queued' }, { agent: 'helperbot', status: 'running' }, { agent: 'otherbot', startedBy: 'helperbot', status: 'claimed' }]) {
      const r = rig()
      r.job('j-abc123', j)
      await quiet(JSON.stringify(j), r)
    }
    const r = rig()
    r.job('j-abc123', { agent: 'helperbot', status: 'done' })
    r.job('j-abc456', { agent: 'helperbot', startedBy: 'otherbot', status: 'running' })
    expect(await r.tick(NOW)).toBe(1)
  })
  test('while it works, was just working, or was just written to', async () => {
    await quiet('busy', rig(), { busy: 'working' })
    const turn = rig()
    turn.turnAt(NOW - 5 * MIN)
    await quiet('a turn 5 minutes ago', turn)
    const mail = rig()
    mkdirSync(join(mail.home, 'mail', 'helperbot', 'inbox'), { recursive: true })
    writeFileSync(join(mail.home, 'mail', 'helperbot', 'inbox', 'a.json'), '{}')
    await quiet('mail waits', mail)
  })
  test('while an update waits to restart it', async () => {
    const r = rig()
    writeFileSync(join(r.state, 'restart-pending.json'), JSON.stringify({ version: 'v2026.12.1', askedAt: NOW }))
    await quiet('restart pending', r)
  })
  test('in quiet hours, near the end of the weekly plan, and while its Claude cannot answer', async () => {
    await quiet('23:00', rig(), {}, NOW + 8 * HOUR)
    await quiet('90% used', rig(), { plan: 90 })
    expect(await rig().tick(NOW, { plan: 89 })).toBe(1)
    const well = rig()
    writeFileSync(join(well.home, 'claude', 'projects', escapeCwd(well.dir), 's.jsonl'), '')
    expect(await well.tick(NOW)).toBe(1) // the same, without the limit
    const r = rig()
    const outage = { key: 'k', kind: 'rate_limit', start: new Date(NOW - HOUR).toISOString(), text: '', alerted: true }
    writeFileSync(join(r.state, 'auth-health.json'), JSON.stringify({ v: 1, outage, pendingRecovery: null, usageLimit: { ...outage, resetsAt: new Date(NOW + HOUR).toISOString(), chatAlerted: true } }))
    writeFileSync(join(r.home, 'claude', 'projects', escapeCwd(r.dir), 's.jsonl'), '') // no newer turn to say it is well again
    await quiet('out of its plan', r)
  })
  test('when it is off for this agent, or a schedule of its own does the job', async () => {
    await quiet('IDLE_CHECK=off', rig({ env: 'IDLE_CHECK=off\n' }))
    await quiet('HEARTBEAT=off', rig({ env: 'HEARTBEAT=off\n' }))
    expect(await rig({ env: 'HEARTBEAT=off\nIDLE_CHECK=on\n' }).tick(NOW)).toBe(1)
    const own = (name: string, front: string) => { const r = rig(); writeFileSync(join(r.dir, 'schedules', `${name}.md`), `---\n${front}\n---\nLook around.\n`); return r }
    await quiet('idle-check', own('idle-check', 'cron: "7 3 * * *"'))
    await quiet('work-the-queue', own('work-the-queue', 'cron: "7 3 * * *"'))
    expect(await own('idle-check', 'cron: "7 3 * * *"\nenabled: false').tick(NOW)).toBe(1)
    expect(await own('morning-brief', 'cron: "7 3 * * *"').tick(NOW)).toBe(1)
  })
  test('when it was never started', async () => {
    const r = rig()
    rmSync(r.state, { recursive: true })
    await quiet('no state folder', r)
    expect(existsSync(join(r.state, 'idle-check.json'))).toBe(false)
  })
})
