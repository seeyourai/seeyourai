// The built-in nightly dreaming run: each agent's minute, the on/off defaults, a custom dreaming
// schedule replacing it, the tick firing it, and a failed pass showing on the Schedules list.
// Temp homes and invented agent names; clocks passed in.

import { describe, expect, test } from 'bun:test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { dreamingPlan } from '../src/commands/built-in-dreaming.ts'
import { buildSchedulePrompt } from '../src/commands/run-schedule.ts'
import { gatherScheduleRuns, gatherSchedules } from '../src/commands/schedules.ts'
import { tickOne } from '../src/commands/tick.ts'
import { resolveBotContext } from '../src/lib/bot/config.ts'
import { cronMatches } from '../src/lib/bot/cron.ts'
import { DREAMING_NAME, DREAMING_PROMPT, dreamingSlots, dreamingState, ownDreamingSchedule } from '../src/lib/bot/built-in-dreaming.ts'
import { tickStamp } from '../src/lib/bot/schedule-file.ts'
import { escapeCwd } from '../src/lib/claude/transcript.ts'
import { mkdtempSync } from './tmp'

const NAMES = ['helperbot', 'demo-writer', 'demo-ops', 'notesbot', 'demo-scout', 'demo-mail']

describe('each agent has its own minute between 03:00 and 04:59', () => {
  test('the same every night, inside the window, never shared', () => {
    const names = Array.from({ length: 100 }, (_, i) => `agent-${i}`)
    const slots = dreamingSlots(names)
    expect(dreamingSlots([...names].reverse())).toEqual(slots)
    const minutes = new Set<string>()
    for (const { hour, minute, cron } of slots.values()) {
      expect(hour === 3 || hour === 4).toBe(true)
      expect(minute).toBeGreaterThanOrEqual(0)
      expect(minute).toBeLessThan(60)
      expect(cron).toBe(`${minute} ${hour} * * *`)
      minutes.add(cron)
    }
    expect(minutes.size).toBe(100)
  })

  test('a name keeps its hashed minute when others are added, unless one took it', () => {
    const alone = dreamingSlots(['helperbot']).get('helperbot')!
    expect(alone.cron).toBe(dreamingSlots(['helperbot']).get('helperbot')!.cron)
    expect(new Set(NAMES.map(n => dreamingSlots([n]).get(n)!.cron)).size).toBeGreaterThan(1)
  })
})

describe('on and off', () => {
  const base = { raw: {}, botCmd: 'claude', computerDefault: null, hasMemory: true, ownSchedule: null }
  test('on by default for an agent with a memory folder, off without one', () => {
    expect(dreamingState(base)).toMatchObject({ enabled: true, why: 'default' })
    expect(dreamingState({ ...base, hasMemory: false })).toMatchObject({ enabled: false, why: 'no-memory' })
  })
  test('off for a locked-down agent unless the owner turns it on', () => {
    expect(dreamingState({ ...base, botCmd: 'claude --restricted' })).toMatchObject({ enabled: false, why: 'locked-down' })
    expect(dreamingState({ ...base, raw: { PROVISIONED_PROFILE: 'kid' } })).toMatchObject({ enabled: false, why: 'locked-down' })
    expect(dreamingState({ ...base, botCmd: 'claude --restricted', computerDefault: true })).toMatchObject({ enabled: true, why: 'computer' })
    expect(dreamingState({ ...base, botCmd: 'claude --restricted', raw: { BOT_DREAMING: 'on' } })).toMatchObject({ enabled: true, why: 'agent' })
  })
  test("the computer's default turns it off for everyone, and an agent's own switch beats it", () => {
    expect(dreamingState({ ...base, computerDefault: false })).toMatchObject({ enabled: false, why: 'computer' })
    expect(dreamingState({ ...base, computerDefault: false, raw: { BOT_DREAMING: 'on' } })).toMatchObject({ enabled: true, why: 'agent' })
    expect(dreamingState({ ...base, raw: { BOT_DREAMING: 'off' } })).toMatchObject({ enabled: false, why: 'agent' })
  })
  test('an agent that has no memory folder never runs it, even switched on', () => {
    expect(dreamingState({ ...base, hasMemory: false, raw: { BOT_DREAMING: 'on' } }).enabled).toBe(false)
  })
})

describe("an agent's own dreaming schedule replaces it", () => {
  const text = (body: string, fm = 'cron: "0 3 * * *"') => `---\n${fm}\n---\n${body}\n`
  test('found by its text or its name, and says so', () => {
    expect(ownDreamingSchedule([{ name: 'nightly-brain', text: text('Run memory consolidation in nightly mode.') }])).toBe('nightly-brain')
    expect(ownDreamingSchedule([{ name: 'deep-dreaming', text: text('Tidy up.') }])).toBe('deep-dreaming')
    expect(ownDreamingSchedule([{ name: 'brief', text: text('Write the morning brief.') }])).toBeNull()
    expect(ownDreamingSchedule([{ name: 'old-dreaming', text: text('dream', 'cron: "0 3 * * *"\nenabled: false') }])).toBeNull()
    const s = dreamingState({ raw: {}, botCmd: 'claude', computerDefault: true, hasMemory: true, ownSchedule: 'nightly-brain' })
    expect(s).toMatchObject({ enabled: false, why: 'own-schedule', ownSchedule: 'nightly-brain' })
    expect(s.note).toContain('nothing runs twice')
  })
})

// --- on disk ----------------------------------------------------------------------

function setup(o: { memory?: boolean; env?: string; schedules?: Record<string, string>; others?: string[] } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'syai-dream-'))
  mkdirSync(join(home, 'bots'), { recursive: true })
  const make = (name: string, withMemory: boolean, env: string, schedules: Record<string, string>) => {
    const dir = join(home, 'checkouts', name)
    mkdirSync(join(dir, 'schedules'), { recursive: true })
    if (withMemory) mkdirSync(join(dir, 'memory'), { recursive: true })
    writeFileSync(join(dir, 'AGENTS.md'), `# ${name}\n`)
    for (const [n, t] of Object.entries(schedules)) writeFileSync(join(dir, 'schedules', `${n}.md`), t)
    writeFileSync(join(home, 'bots', `${name}.env`), `BOT_DIR=${dir}\nBOT_CMD=claude\n${env}`)
    return dir
  }
  const dir = make('helperbot', o.memory ?? true, o.env ?? '', o.schedules ?? {})
  for (const n of o.others ?? []) make(n, true, '', {})
  return { home, dir }
}

async function tickAt(home: string, now: Date, deps: { fail?: boolean } = {}) {
  const ctx = await resolveBotContext({ selfHarnessDir: home, botEnvPath: join(home, 'bots', 'helperbot.env'), botNameOverride: 'helperbot', env: { ...process.env, SEEYOURAI_HOME: home } })
  const fired: { name: string; prompt?: string }[] = []
  const logs: string[] = []
  await tickOne(ctx, {
    autosync: async () => {},
    log: async m => { logs.push(m) },
    run: async (_c, name, _l, prepared) => { fired.push({ name, prompt: prepared?.prompt }); if (deps.fail) throw new Error('delivery failed'); return true },
    roster: ['helperbot', ...NAMES],
  }, now)
  return { fired, logs, ctx }
}

const at = (cron: string) => {
  const [m, h] = cron.split(' ').map(Number)
  return new Date(2026, 11, 12, h!, m!, 0)
}

describe('the tick', () => {
  test('types the nightly pass at the agent\'s minute, once, with its own prompt', async () => {
    const { home } = setup()
    const cron = dreamingSlots(['helperbot', ...NAMES]).get('helperbot')!.cron
    expect(cronMatches(cron, at(cron))).toBe(true)
    const early = await tickAt(home, new Date(2026, 11, 12, 2, 59))
    expect(early.fired).toEqual([])
    const r = await tickAt(home, at(cron))
    expect(r.fired.map(f => f.name)).toEqual([DREAMING_NAME])
    expect(r.fired[0]!.prompt).toContain(`Time to run the "${DREAMING_NAME}" schedule`)
    expect(r.fired[0]!.prompt).toContain('memory-consolidation skill')
    expect(r.fired[0]!.prompt).toContain('25%')
    expect(r.fired[0]!.prompt).toContain('200 characters')
    const other = await tickAt(home, new Date(2026, 11, 12, 12, 0))
    expect(other.fired).toEqual([])
  })

  test('does not fire for an agent with no memory folder, a locked-down one, or one turned off', async () => {
    const cron = dreamingSlots(['helperbot', ...NAMES]).get('helperbot')!.cron
    for (const o of [{ memory: false }, { env: 'BOT_CMD=claude --restricted\n' }, { env: 'BOT_DREAMING=off\n' }]) {
      const { home } = setup(o)
      expect((await tickAt(home, at(cron))).fired).toEqual([])
    }
  })

  test("fires for a locked-down agent once the computer's default or its own switch says on", async () => {
    const cron = dreamingSlots(['helperbot', ...NAMES]).get('helperbot')!.cron
    const own = setup({ env: 'BOT_CMD=claude --restricted\nBOT_DREAMING=on\n' })
    expect((await tickAt(own.home, at(cron))).fired.length).toBe(1)
    const all = setup({ env: 'BOT_CMD=claude --restricted\n' })
    writeFileSync(join(all.home, 'config'), 'DEFAULT_DREAMING=on\n')
    expect((await tickAt(all.home, at(cron))).fired.length).toBe(1)
  })

  test('skips it when the agent already has its own dreaming schedule', async () => {
    const { home } = setup({ schedules: { 'nightly-brain': '---\ncron: "0 3 * * *"\n---\nRun memory consolidation in nightly mode.\n' } })
    const cron = dreamingSlots(['helperbot', ...NAMES]).get('helperbot')!.cron
    expect((await tickAt(home, at(cron))).fired).toEqual([])
  })

  test('a delivery that throws is logged, not fatal', async () => {
    const { home } = setup()
    const cron = dreamingSlots(['helperbot', ...NAMES]).get('helperbot')!.cron
    const r = await tickAt(home, at(cron), { fail: true })
    expect(r.logs.some(l => l.includes(`schedule ${DREAMING_NAME} FAILED: delivery failed`))).toBe(true)
  })
})

describe('the Schedules list', () => {
  const opts = (home: string, now: Date) => ({ seeyouraiHome: home, includeDeclared: true, hasSession: async () => true, now })
  const NOW = new Date(2026, 11, 12, 12, 0)

  test('shows the built-in entry with its time, and says why when it is off or skipped', async () => {
    const on = setup({ others: NAMES })
    const [helper] = (await gatherSchedules(opts(on.home, NOW))).filter(b => b.bot === 'helperbot')
    const e = helper!.schedules.find(s => s.name === DREAMING_NAME)!
    expect(e.cron).toBe(dreamingPlan({ seeyouraiHome: on.home, bot: 'helperbot', botDir: on.dir, raw: {}, botCmd: 'claude', roster: [...NAMES, 'helperbot'] }).cron)
    expect(e.builtIn).toMatchObject({ enabled: true })
    expect(e.paused).toBeUndefined()
    expect(e.body).toBe(DREAMING_PROMPT)
    expect(e.next.length).toBe(3)

    const off = setup({ env: 'BOT_CMD=claude --restricted\n' })
    const o = (await gatherSchedules(opts(off.home, NOW)))[0]!.schedules.find(s => s.name === DREAMING_NAME)!
    expect(o).toMatchObject({ paused: true, builtIn: { enabled: false } })
    expect(o.builtIn!.note).toContain('locked down')

    const own = setup({ schedules: { nightly: '---\ncron: "0 3 * * *"\n---\nMemory consolidation, nightly.\n' } })
    const s = (await gatherSchedules(opts(own.home, NOW)))[0]!.schedules.find(s => s.name === DREAMING_NAME)!
    expect(s.paused).toBe(true)
    expect(s.builtIn!.note).toContain('"nightly"')

    const none = setup({ memory: false })
    expect((await gatherSchedules(opts(none.home, NOW)))[0]!.schedules.find(s => s.name === DREAMING_NAME)).toBeUndefined()
  })

  test('a pass that ended in an error is recorded on the entry, and a quiet start is not "missed"', async () => {
    const { home, dir } = setup()
    const cron = dreamingSlots(['helperbot']).get('helperbot')!.cron
    const due = new Date(2026, 11, 12, Number(cron.split(' ')[1]), Number(cron.split(' ')[0]), 0)
    const now = new Date(due.getTime() + 60 * 60_000)
    // The agent is first seen at the due minute, as the tick notes it.
    await tickAt(home, due)
    const projects = join(home, 'claude-projects')
    const tdir = join(projects, escapeCwd(dir))
    mkdirSync(tdir, { recursive: true })
    const prompt = buildSchedulePrompt(DREAMING_NAME, DREAMING_PROMPT, tickStamp(due))
    const recs = [
      { type: 'user', origin: { kind: 'human' }, promptSource: 'typed', message: { role: 'user', content: `\n\n<pasted_content id="1c97">\n${prompt}\n</pasted_content>` }, timestamp: new Date(due.getTime() + 2000).toISOString() },
      { type: 'assistant', error: 'authentication_failed', isApiErrorMessage: true, message: { role: 'assistant', stop_reason: 'stop_sequence', model: '<synthetic>', content: [{ type: 'text', text: 'Login expired · Please run /login' }] }, timestamp: new Date(due.getTime() + 4000).toISOString() },
    ]
    writeFileSync(join(tdir, 'session.jsonl'), recs.map(r => JSON.stringify(r) + '\n').join(''))
    const r = await gatherScheduleRuns({ ...opts(home, now), claudeProjectsDir: projects })
    const entry = r.bots[0]!.schedules.find(s => s.name === DREAMING_NAME)!
    expect(entry.builtIn).toMatchObject({ enabled: true })
    expect(entry.last).toMatchObject({ outcome: 'error', error: 'Login expired · Please run /login' })
    expect(entry.counts.missed).toBe(0)
  })
})
