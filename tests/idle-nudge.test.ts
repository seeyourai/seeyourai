// The idle nudge: an agent with open cards and no job running is nudged once, with a backoff that
// survives a restart. Pure table tests, then the tick on a temp home with the run faked
// (no tmux, no real agent). Invented agent names; clocks passed in.

import { afterEach, describe, expect, test } from 'bun:test'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { agentHasOpenJob, idleNudge } from '../src/commands/idle-nudge.ts'
import { buildSchedulePrompt } from '../src/commands/run-schedule.ts'
import { gatherScheduleRuns } from '../src/commands/schedules.ts'
import { tickOne } from '../src/commands/tick.ts'
import { loadBoard } from '../src/lib/bot/board.ts'
import { resolveBotContext } from '../src/lib/bot/config.ts'
import { decideIdleNudge, IDLE_AFTER_MS, IDLE_NUDGE_NAME, idleNudgePrompt, openWork, waitAfter, type IdleFacts, type IdleState } from '../src/lib/bot/idle-nudge.ts'
import { tickStamp } from '../src/lib/bot/schedule-file.ts'
import { writeSleepState } from '../src/lib/bot/sleep-state.ts'
import type { BoardTask } from '../src/lib/bot/board-model.ts'
import { escapeCwd } from '../src/lib/claude/transcript.ts'
import { mkdtempSync } from './tmp'

const NOW = Date.UTC(2026, 11, 12, 15, 0, 0)
const card = (id: string, o: Partial<BoardTask> = {}): BoardTask => ({ id, title: `Card ${id}`, status: 'To Do', assignee: [], labels: [], dependencies: [], created: '', updated: '', description: '', notes: '', comments: [], ...o })
const STATUSES = ['To Do', 'In Progress', 'Done']

describe('openWork: the cards an agent could start', () => {
  test('counts To Do and In Progress, leaves out done, owner, blocked, dependent and other agents\' cards', () => {
    const tasks = [
      card('A-1'),
      card('A-2', { status: 'In Progress', assignee: ['@helperbot'] }),
      card('A-3', { status: 'Done' }),
      card('A-4', { labels: ['needs-you'] }),
      card('A-5', { assignee: ['@alex'] }),
      card('A-6', { labels: ['blocked'] }),
      card('A-7', { dependencies: ['A-1'] }),
      card('A-8', { assignee: ['@otherbot'] }),
    ]
    const w = openWork(tasks, STATUSES, 'helperbot')
    expect(w.count).toBe(2)
    expect(w.top?.id).toBe('A-2') // under way comes first
  })
  test('the hash changes with the lanes, not with the order they are listed in', () => {
    const a = openWork([card('A-1'), card('A-2')], STATUSES, 'helperbot')
    expect(openWork([card('A-2'), card('A-1')], STATUSES, 'helperbot').hash).toBe(a.hash)
    expect(openWork([card('A-1', { status: 'In Progress' }), card('A-2')], STATUSES, 'helperbot').hash).not.toBe(a.hash)
  })
})

const work = openWork([card('A-1'), card('A-2')], STATUSES, 'helperbot')
const facts = (o: Partial<IdleFacts> = {}): IdleFacts => ({ now: NOW, awake: true, work, jobOpen: false, turnOpen: false, runInFlight: false, restartPending: false, lastTurnMs: NOW - 11 * 60_000, state: null, ...o })

describe('decideIdleNudge', () => {
  test('two open cards, no job, idle for 11 minutes: nudge', () => {
    const d = decideIdleNudge(facts())
    expect(d.action).toBe('nudge')
    expect(d.next).toMatchObject({ lastAt: NOW, count: 1, hash: work.hash })
  })
  test.each([
    ['a queued, claimed or running job', { jobOpen: true }, 'job-open'],
    ['every card waits on the owner', { work: openWork([card('A-1', { labels: ['needs-you'] })], STATUSES, 'helperbot') }, 'no-work'],
    ['a turn is open', { turnOpen: true }, 'turn-open'],
    ['a run is in flight', { runInFlight: true }, 'run-in-flight'],
    ['an update restart is pending', { restartPending: true }, 'restart-pending'],
    ['the last turn was 9 minutes ago', { lastTurnMs: NOW - 9 * 60_000 }, 'recent-turn'],
    ['the last turn time is unknown', { lastTurnMs: null }, 'last-turn-unknown'],
    ['the jobs folder cannot be read', { jobOpen: null }, 'jobs-unreadable'],
  ] as const)('skips: %s', (_n, o, reason) => {
    const d = decideIdleNudge(facts(o as Partial<IdleFacts>))
    expect(d).toMatchObject({ action: 'skip', reason })
  })
  test('an unreadable jobs folder and an unknown last turn are logged once, not every minute', () => {
    const first = decideIdleNudge(facts({ jobOpen: null }))
    expect(first).toMatchObject({ action: 'skip', log: true })
    const again = decideIdleNudge(facts({ jobOpen: null, state: first.next }))
    expect(again.action).toBe('skip')
    expect('log' in again).toBe(false)
    const unknown = decideIdleNudge(facts({ lastTurnMs: null }))
    expect(unknown).toMatchObject({ log: true })
  })
  test('asleep: woken, not nudged, and asked again only after the wait', () => {
    const d = decideIdleNudge(facts({ awake: false, lastTurnMs: null, turnOpen: false }))
    expect(d.action).toBe('wake')
    expect(d.next).toMatchObject({ count: 1, woke: true })
    expect(decideIdleNudge(facts({ awake: false, now: NOW + 60_000, state: d.next! })).action).toBe('skip')
    expect(decideIdleNudge(facts({ awake: false, now: NOW + IDLE_AFTER_MS, state: d.next! })).action).toBe('wake')
  })
  test('a wake that leads to no nudge counts: an agent is woken 3 times at most, however long it takes', () => {
    let state: IdleState | null = null
    const woken: number[] = []
    for (let minute = 0; minute < 24 * 60; minute++) {
      const now = NOW + minute * 60_000
      const d = decideIdleNudge(facts({ now, awake: false, lastTurnMs: null, state }))
      state = d.next
      if (d.action === 'wake') woken.push(minute)
    }
    expect(woken).toEqual([0, 10, 30]) // then nothing, for as long as nothing changes
  })
  test('a wake followed by its nudge is one attempt, not two', () => {
    const woke = decideIdleNudge(facts({ awake: false, lastTurnMs: null })).next!
    const nudge = decideIdleNudge(facts({ now: NOW + 11 * 60_000, lastTurnMs: NOW + 60_000, state: woke }))
    expect(nudge.action).toBe('nudge')
    expect(nudge.next).toMatchObject({ count: 1 })
    expect(nudge.next!.woke).toBeUndefined()
  })
  test('the wait doubles: 10, 20, 40 minutes, and it stops after 3 nudges that changed nothing', () => {
    expect([0, 1, 2, 3, 4, 20].map(waitAfter)).toEqual([0, 10, 20, 40, 80, 240].map(m => m * 60_000))
    let state: IdleState | null = null
    let now = NOW
    const sent: number[] = []
    for (let minute = 0; minute < 600; minute++) {
      now = NOW + minute * 60_000
      const d = decideIdleNudge(facts({ now, lastTurnMs: now - 30 * 60_000, state }))
      state = d.next
      if (d.action === 'nudge') sent.push(minute)
    }
    expect(sent).toEqual([0, 10, 30]) // then nothing, for as long as nothing changes
  })
  test('a changed board or an opened job starts the count again', () => {
    const stuck: IdleState = { lastAt: NOW - 5 * 3600_000, count: 3, hash: work.hash }
    expect(decideIdleNudge(facts({ state: stuck }))).toMatchObject({ action: 'skip', reason: 'gave-up' })
    const changed = openWork([card('A-1'), card('A-2'), card('A-3')], STATUSES, 'helperbot')
    expect(decideIdleNudge(facts({ state: stuck, work: changed })).action).toBe('nudge')
    expect(decideIdleNudge(facts({ state: stuck, jobOpen: true })).next).toBeNull()
    expect(decideIdleNudge(facts({ state: stuck })).next).toMatchObject({ count: 3 })
  })
  test('the message says how many cards and the top one', () => {
    const p = idleNudgePrompt(work)
    expect(p).toContain('2 open cards')
    expect(p).toContain('A-1')
    expect(p).toContain('needs-you')
  })
})

// --- on disk ----------------------------------------------------------------------

const roots: string[] = []
afterEach(() => { for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true }) })

const TASK = (n: number) => `---\nid: HELP-${n}\ntitle: Card ${n}\nstatus: To Do\nassignee: []\nlabels: []\ndependencies: []\n---\n`

function rig(o: { env?: string; cards?: number; ideas?: number; jobs?: Record<string, object>; heartbeatOff?: boolean } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'syai-idle-nudge-'))
  roots.push(home)
  const dir = join(home, 'checkouts', 'helperbot')
  mkdirSync(join(dir, 'schedules'), { recursive: true })
  mkdirSync(join(dir, 'backlog', 'tasks'), { recursive: true })
  mkdirSync(join(home, 'bots'), { recursive: true })
  writeFileSync(join(dir, 'AGENTS.md'), '# helperbot\n')
  writeFileSync(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${dir}\nBOT_CMD=claude\n${o.env ?? ''}`)
  for (let i = 1; i <= (o.cards ?? 2); i++) writeFileSync(join(dir, 'backlog', 'tasks', `task-${i} - Card.md`), TASK(i))
  if (o.ideas) {
    mkdirSync(join(dir, 'backlog', 'drafts'), { recursive: true })
    for (let i = 1; i <= o.ideas; i++) writeFileSync(join(dir, 'backlog', 'drafts', `draft-${i} - Idea.md`), TASK(50 + i).replace('status: To Do', 'status: Draft'))
  }
  if (o.jobs) {
    mkdirSync(join(home, 'jobs'), { recursive: true })
    for (const [id, j] of Object.entries(o.jobs)) writeFileSync(join(home, 'jobs', `${id}.json`), JSON.stringify(j))
  }
  // The agent's last turn, 30 minutes before NOW, in a private transcripts folder.
  const claude = join(home, 'claude')
  const tdir = join(claude, 'projects', escapeCwd(dir))
  mkdirSync(tdir, { recursive: true })
  const ts = new Date(NOW - 30 * 60_000).toISOString()
  writeFileSync(join(tdir, 's.jsonl'), JSON.stringify({ type: 'assistant', message: { role: 'assistant', stop_reason: 'end_turn', model: 'claude-sonnet-5-5', content: [{ type: 'text', text: 'done' }], usage: { input_tokens: 1, output_tokens: 1 } }, timestamp: ts }) + '\n')
  return { home, dir, claude, tdir }
}
type Rig = ReturnType<typeof rig>

const ctxOf = (r: Rig) => resolveBotContext({ selfHarnessDir: r.home, botEnvPath: join(r.home, 'bots', 'helperbot.env'), botNameOverride: 'helperbot', env: { ...process.env, SEEYOURAI_HOME: r.home } })

async function tickAt(r: Rig, now: number) {
  const before = process.env.CLAUDE_CONFIG_DIR
  process.env.CLAUDE_CONFIG_DIR = r.claude
  try {
    const ctx = await ctxOf(r)
    const fired: { name: string; prompt?: string; kind?: string }[] = []
    const logs: string[] = []
    await tickOne(ctx, {
      autosync: async () => {},
      log: async m => { logs.push(m) },
      run: async (_c, name, _l, p) => { fired.push({ name, prompt: p?.prompt, kind: p?.kind }); return true },
      roster: ['helperbot'],
      startDreamRead: () => {},
    }, new Date(now), { now: () => now })
    return { fired: fired.filter(f => f.name === 'built-in-idle-check'), logs, ctx }
  } finally {
    if (before === undefined) delete process.env.CLAUDE_CONFIG_DIR
    else process.env.CLAUDE_CONFIG_DIR = before
  }
}

/** idleNudge on its own, with the board reads counted. */
function direct(r: Rig) {
  const loads = { n: 0 }
  const sent: number[] = []
  const logs: string[] = []
  return {
    loads, sent, logs,
    async at(now: number) {
      const ctx = await ctxOf(r)
      return idleNudge(ctx, async m => { logs.push(m) }, {
        now,
        projectsRoot: join(r.claude, 'projects'),
        loadBoard: (d, b) => { loads.n++; return loadBoard(d, b) },
        run: async () => { sent.push(now); return true },
      })
    },
  }
}

describe('the tick', () => {
  test('nudges once, not again at once, and the state survives a restart', async () => {
    const r = rig()
    const a = await tickAt(r, NOW)
    expect(a.fired).toHaveLength(1)
    expect(a.fired[0]).toMatchObject({ kind: 'idle-nudge' })
    expect(a.fired[0]!.prompt).toContain('2 open cards')
    expect(a.fired[0]!.prompt).toContain('Time to run the "built-in-idle-check" schedule')
    const b = await tickAt(r, NOW + 60_000)
    expect(b.fired).toHaveLength(0)
    // "Restart": a fresh context built from the same files. The wait is still honoured.
    const c = await tickAt(r, NOW + 5 * 60_000)
    expect(c.fired).toHaveLength(0)
    const d = await tickAt(r, NOW + 11 * 60_000)
    expect(d.fired).toHaveLength(1)
  })
  test('an open job of the agent, started by it or carried by it, means no nudge', async () => {
    for (const j of [{ agent: 'helperbot', status: 'running' }, { agent: 'other', startedBy: 'helperbot', status: 'queued' }]) {
      const r = rig({ jobs: { 'j-abc1': j } })
      expect((await tickAt(r, NOW)).fired).toHaveLength(0)
    }
    const r = rig({ jobs: { 'j-abc1': { agent: 'helperbot', status: 'done' }, 'j-abc2': { agent: 'helperbot', startedBy: 'someone', status: 'running' } } })
    expect((await tickAt(r, NOW)).fired).toHaveLength(1)
  })
  test('a jobs folder that cannot be read: no nudge, and it says so once', async () => {
    const r = rig()
    writeFileSync(join(r.home, 'jobs'), 'not a folder') // readdir fails with ENOTDIR
    const a = await tickAt(r, NOW)
    expect(a.fired).toHaveLength(0)
    expect(a.logs.some(l => l.includes('jobs-unreadable'))).toBe(true)
    const b = await tickAt(r, NOW + 60_000)
    expect(b.logs.some(l => l.includes('jobs-unreadable'))).toBe(false)
  })
  test('no transcript means no nudge', async () => {
    const r = rig()
    rmSync(join(r.claude, 'projects'), { recursive: true })
    mkdirSync(join(r.claude, 'projects'), { recursive: true })
    const a = await tickAt(r, NOW)
    expect(a.fired).toHaveLength(0)
    expect(a.logs.some(l => l.includes('last-turn-unknown'))).toBe(true)
  })
  test('IDLE_NUDGE=off, HEARTBEAT=off and the agent\'s own idle-check schedule each turn it off', async () => {
    expect((await tickAt(rig({ env: 'IDLE_NUDGE=off\n' }), NOW)).fired).toHaveLength(0)
    expect((await tickAt(rig({ env: 'HEARTBEAT=off\n' }), NOW)).fired).toHaveLength(0)
    const r = rig()
    writeFileSync(join(r.dir, 'schedules', 'idle-check.md'), '---\ncron: "*/30 * * * *"\n---\nLook around.\n')
    expect((await tickAt(r, NOW)).fired).toHaveLength(0)
  })
  test('ideas (draft cards) never count as work', async () => {
    const onlyIdeas = rig({ cards: 0, ideas: 3 })
    expect((await tickAt(onlyIdeas, NOW)).fired).toHaveLength(0)
    const mixed = rig({ cards: 1, ideas: 3 })
    expect((await tickAt(mixed, NOW)).fired[0]!.prompt).toContain('1 open card ')
  })
  test('three nudges that changed nothing, then it stops until the board changes', async () => {
    const r = rig()
    let sent = 0
    for (let m = 0; m < 600; m += 1) sent += (await tickAt(r, NOW + m * 60_000)).fired.length
    expect(sent).toBe(3)
    writeFileSync(join(r.dir, 'backlog', 'tasks', 'task-9 - New.md'), TASK(9))
    // Noticed at the slower pace: within 5 minutes.
    let after = 0
    for (let m = 601; m <= 606; m++) after += (await tickAt(r, NOW + m * 60_000)).fired.length
    expect(after).toBe(1)
  })
})

describe('the cost of the check', () => {
  test('the board is read only after the cheap checks pass, and at most once in 5 minutes: a gave-up agent over 60 ticks', async () => {
    const r = rig()
    const d = direct(r)
    // Run it into "gave up": 3 nudges, then nothing.
    for (let m = 0; m < 40; m++) await d.at(NOW + m * 60_000)
    expect(d.sent).toHaveLength(3)
    const before = d.loads.n
    for (let m = 40; m < 100; m++) await d.at(NOW + m * 60_000)
    expect(d.sent).toHaveLength(3)
    const loads = d.loads.n - before
    expect(loads).toBeGreaterThan(0) // it still looks, at the slow pace
    expect(loads).toBeLessThanOrEqual(12)
    // A changed board is noticed within 5 minutes.
    writeFileSync(join(r.dir, 'backlog', 'tasks', 'task-9 - New.md'), TASK(9))
    for (let m = 100; m <= 105; m++) await d.at(NOW + m * 60_000)
    expect(d.sent).toHaveLength(4)
  })
  test('a fresh agent that keeps its 2 cards waits out each backoff without reading the board', async () => {
    const r = rig()
    const d = direct(r)
    for (let m = 0; m < 60; m++) await d.at(NOW + m * 60_000)
    expect(d.sent).toHaveLength(3)
    expect(d.loads.n).toBeLessThanOrEqual(3 + 7) // 3 nudges, then the slow pace
  })
  test('with a job open, a turn open, a recent turn or a pending restart, the board is never read', async () => {
    const withJob = rig({ jobs: { 'j-abc1': { agent: 'helperbot', status: 'running' } } })
    const j = direct(withJob)
    for (let m = 0; m < 60; m++) await j.at(NOW + m * 60_000)
    expect(j.loads.n).toBe(0)

    const restart = rig()
    mkdirSync(join(restart.dir, '.watchdog'), { recursive: true })
    writeFileSync(join(restart.dir, '.watchdog', 'restart-pending.json'), '')
    const p = direct(restart)
    for (let m = 0; m < 60; m++) await p.at(NOW + m * 60_000)
    expect(p.loads.n).toBe(0)

    const recent = rig()
    const q = direct(recent)
    for (let m = 0; m < 9; m++) await q.at(NOW - 29 * 60_000 + m * 60_000) // the last turn was 30 minutes before NOW: under 10 minutes ago for all 9
    expect(q.loads.n).toBe(0)
  })
  test('an agent with nothing to do reads its board at most once in 5 minutes', async () => {
    const r = rig({ cards: 0, ideas: 2 })
    const d = direct(r)
    for (let m = 0; m < 60; m++) await d.at(NOW + m * 60_000)
    expect(d.loads.n).toBeLessThanOrEqual(12)
    expect(d.sent).toHaveLength(0)
  })
})

describe('a sleeping agent', () => {
  test('is woken at most 3 times when nothing changes, and the wake is a request, never typing', async () => {
    const r = rig()
    writeSleepState(r.dir, { state: 'asleep', at: NOW - 3600_000 })
    const d = direct(r)
    let woken = 0
    for (let m = 0; m < 300; m++) if (await d.at(NOW + m * 60_000)) woken++
    expect(woken).toBe(3)
    expect(d.sent).toHaveLength(0)
    expect(readFileSync(join(r.dir, '.watchdog', 'wake-request'), 'utf8')).toContain('2 open cards')
  })
})

describe('the runs list', () => {
  test('shows built-in-idle-check once a nudge was sent, and not before', async () => {
    const r = rig()
    const now = new Date(NOW + 60 * 60_000)
    const opts = { seeyouraiHome: r.home, includeDeclared: true, now, hasSession: async () => true, claudeProjectsDir: join(r.claude, 'projects') }
    const before = await gatherScheduleRuns(opts)
    expect(before.bots[0]!.schedules.find(s => s.name === IDLE_NUDGE_NAME)).toBeUndefined()
    const at = new Date(NOW)
    const prompt = buildSchedulePrompt(IDLE_NUDGE_NAME, idleNudgePrompt(work), tickStamp(at))
    const recs = [
      { type: 'user', origin: { kind: 'human' }, promptSource: 'typed', message: { role: 'user', content: `\n\n<pasted_content id="1c97">\n${prompt}\n</pasted_content>` }, timestamp: new Date(NOW + 2000).toISOString() },
      { type: 'assistant', message: { role: 'assistant', stop_reason: 'end_turn', model: 'claude-sonnet-5-5', content: [{ type: 'text', text: 'on it' }], usage: { input_tokens: 1, output_tokens: 1 } }, timestamp: new Date(NOW + 5000).toISOString() },
    ]
    writeFileSync(join(r.tdir, 'later.jsonl'), recs.map(x => JSON.stringify(x) + '\n').join(''))
    const after = await gatherScheduleRuns(opts)
    const row = after.bots[0]!.schedules.find(s => s.name === IDLE_NUDGE_NAME)!
    expect(row.builtIn).toMatchObject({ enabled: true })
    expect(row.counts.ran + row.counts.running).toBe(1)
  })
})

describe('agentHasOpenJob', () => {
  test('a home with no jobs folder has no open job', async () => {
    const home = mkdtempSync(join(tmpdir(), 'syai-idle-nudge-'))
    roots.push(home)
    expect(await agentHasOpenJob(home, 'helperbot')).toBe(false)
  })
})
