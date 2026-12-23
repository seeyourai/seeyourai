// The heartbeat schedule, SOUL.md and the act-then-tell rule.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { autoCadence, heartbeatAction, heartbeatCron, heartbeatError, heartbeatText, HEARTBEAT_MARKER, parseHeartbeat, planHeartbeat } from '../src/schedules/heartbeat.ts'
import { SOUL_IMPORT, SOUL_UNSHAPED_MARKER, soulIsUnshaped, NEW_WORK_RULE, soulTemplate, withSoulImport } from '../src/brain/soul.ts'
import { ACT_THEN_TELL_RULE_TEXT, harnessRulesBlocks, SHAPE_SOUL_RULE_TEXT, shapeSoulRuleText } from '../src/lib/bot/managed-rules.ts'
import { provisionActThenTellRule, provisionShapeSoulRule, provisionSoulImport } from '../src/commands/bot-folder.ts'
import { WEEKLY_INSIGHT_MARKER } from '../src/schedules/weekly-insight.ts'
import { provisionHeartbeat, provisionWeeklyInsight } from '../src/schedules/heartbeat-run.ts'
import { configSet } from '../src/agents/declaration.ts'
import { parseCronFrontmatter } from '../src/schedules/file.ts'
import { cronMatches } from '../src/calendar/cron.ts'
import { makeTestCtx } from './fixtures/test-ctx.ts'
import { mkdtempSync } from './tmp'

describe('cadence from counts', () => {
  test('20 or more is hourly, 3 or more every 4h, else every 6h', () => {
    expect([0, 2, 3, 19, 20, 500].map(autoCadence)).toEqual(['6h', '6h', '4h', '4h', '1h', '1h'])
  })
  test('the plan says what auto picked and why; a fixed setting needs no count; off is off', () => {
    expect(planHeartbeat('auto', 25)).toMatchObject({ cadence: '1h', count: 25 })
    expect(planHeartbeat(undefined, 1).why).toContain('1 message from you')
    expect(planHeartbeat('2h', 99).cadence).toBe('2h')
    expect(planHeartbeat('off', 99).cadence).toBeNull()
  })
})

describe('the setting', () => {
  test('known values parse, blank is auto, case does not matter', () => {
    expect(['off', '1h', '2h', '4h', '6h', 'auto', ' 4H ', ''].map(parseHeartbeat)).toEqual(['off', '1h', '2h', '4h', '6h', 'auto', '4h', 'auto'])
  })
  test('a bad value is refused, and nothing is written', async () => {
    expect(heartbeatError('3h')).toContain('HEARTBEAT must be one of')
    expect(heartbeatError('every hour')).not.toBeNull()
    expect(heartbeatError('1h')).toBeNull()
    const botsDir = mkdtempSync(join(tmpdir(), 'syai-hb-bots-'))
    try {
      await expect(configSet(botsDir, 'helperbot', 'HEARTBEAT', 'sometimes')).rejects.toThrow('HEARTBEAT must be one of')
      expect(existsSync(join(botsDir, 'helperbot.env'))).toBe(false)
      await configSet(botsDir, 'helperbot', 'HEARTBEAT', '2h')
      expect(readFileSync(join(botsDir, 'helperbot.env'), 'utf8')).toContain('HEARTBEAT=2h')
    } finally { rmSync(botsDir, { recursive: true, force: true }) }
  })
})

describe('cron per cadence', () => {
  test('hourly, 2h, 4h and 6h at the agent\'s minute', () => {
    expect(heartbeatCron('1h', 7)).toBe('7 * * * *')
    expect(heartbeatCron('2h', 7)).toBe('7 */2 * * *')
    expect(heartbeatCron('4h', 7)).toBe('7 */4 * * *')
    expect(heartbeatCron('6h', 0)).toBe('0 */6 * * *')
  })
  test('the crons fire at the hours they say', () => {
    const at = (cron: string, h: number) => cronMatches(cron, new Date(2026, 0, 7, h, 7))
    expect([0, 1, 5].map(h => at('7 * * * *', h))).toEqual([true, true, true])
    expect([0, 2, 3].map(h => at('7 */2 * * *', h))).toEqual([true, true, false])
    expect([0, 4, 6].map(h => at('7 */4 * * *', h))).toEqual([true, true, false])
    expect([0, 6, 12, 3].map(h => at('7 */6 * * *', h))).toEqual([true, true, true, false])
  })
})

describe('the file', () => {
  const cron = '5 */4 * * *'
  test('what we write is a schedule that carries the marker and the prompt', () => {
    const t = heartbeatText(cron)
    expect(parseCronFrontmatter(t)).toBe(cron)
    expect(t).toContain(HEARTBEAT_MARKER)
    expect(t).toContain('only if something real happened')
  })
  test('actions: write when missing, keep when same, rewrite when the cron changes, remove when off, never touch the owner\'s', () => {
    expect(heartbeatAction(null, cron)).toBe('write')
    expect(heartbeatAction(null, null)).toBe('keep')
    expect(heartbeatAction(heartbeatText(cron), cron)).toBe('keep')
    expect(heartbeatAction(heartbeatText(cron), '5 * * * *')).toBe('write')
    expect(heartbeatAction(heartbeatText(cron), null)).toBe('remove')
    const own = '---\ncron: 0 9 * * *\n---\nmy own heartbeat\n'
    expect([cron, null].map(c => heartbeatAction(own, c))).toEqual(['keep', 'keep'])
  })
})

describe('on disk', () => {
  let dir: string
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'syai-hb-')) })
  afterEach(() => { rmSync(dir, { recursive: true, force: true }) })
  const ctx = (raw: Record<string, string> = {}, over = {}) => makeTestCtx('helperbot', { botDir: dir, seeyouraiHome: join(dir, 'home'), schedulesDir: join(dir, 'schedules'), stateDir: join(dir, 'state'), raw, ...over })
  const file = () => join(dir, 'schedules', 'heartbeat.md')
  const now = new Date(2026, 0, 7, 10, 0)

  test('a busy agent on auto gets an hourly file; a quiet one every 6h; the cron is rewritten only when the cadence changes', async () => {
    expect(await provisionHeartbeat(ctx(), now, () => 30)).toBe('write')
    expect(parseCronFrontmatter(readFileSync(file(), 'utf8'))).toMatch(/^\d+ \* \* \* \*$/)
    // Same day: the answer is kept, so a new count changes nothing.
    expect(await provisionHeartbeat(ctx(), now, () => 0)).toBe('keep')
    // Next day: counted again, and the cadence changed.
    expect(await provisionHeartbeat(ctx(), new Date(2026, 0, 8, 10, 0), () => 0)).toBe('write')
    expect(parseCronFrontmatter(readFileSync(file(), 'utf8'))).toMatch(/^\d+ \*\/6 \* \* \*$/)
    expect(await provisionHeartbeat(ctx(), new Date(2026, 0, 9, 10, 0), () => 1)).toBe('keep')
  })
  test('an edited copy (marker removed) is never overwritten or removed', async () => {
    mkdirSync(join(dir, 'schedules'))
    const mine = '---\ncron: 0 9 * * *\n---\nmy own heartbeat\n'
    writeFileSync(file(), mine)
    expect(await provisionHeartbeat(ctx({ HEARTBEAT: '1h' }), now)).toBe('keep')
    expect(await provisionHeartbeat(ctx({ HEARTBEAT: 'off' }), now)).toBe('keep')
    expect(readFileSync(file(), 'utf8')).toBe(mine)
  })
  test('off removes our file and writes none; a fixed setting needs no count', async () => {
    expect(await provisionHeartbeat(ctx({ HEARTBEAT: '2h' }), now, () => { throw new Error('should not count') })).toBe('write')
    expect(parseCronFrontmatter(readFileSync(file(), 'utf8'))).toMatch(/^\d+ \*\/2 \* \* \*$/)
    expect(await provisionHeartbeat(ctx({ HEARTBEAT: 'off' }), now)).toBe('remove')
    expect(existsSync(file())).toBe(false)
    expect(await provisionHeartbeat(ctx({ HEARTBEAT: 'off' }), now)).toBe('keep')
  })
  test('a locked-down agent gets none', async () => {
    expect(await provisionHeartbeat(ctx({ HEARTBEAT: '1h' }, { restricted: true }), now)).toBe('keep')
    expect(existsSync(file())).toBe(false)
  })

  test('SOUL.md is imported only when it exists, and is never created or changed', async () => {
    writeFileSync(join(dir, 'AGENTS.md'), '# helperbot\n')
    await provisionSoulImport(ctx())
    expect(readFileSync(join(dir, 'AGENTS.md'), 'utf8')).toBe('# helperbot\n')
    expect(existsSync(join(dir, 'SOUL.md'))).toBe(false)
    writeFileSync(join(dir, 'SOUL.md'), 'mine\n')
    await provisionSoulImport(ctx())
    await provisionSoulImport(ctx())
    expect(readFileSync(join(dir, 'AGENTS.md'), 'utf8')).toBe(`# helperbot\n\n${SOUL_IMPORT}\n`)
    expect(readFileSync(join(dir, 'SOUL.md'), 'utf8')).toBe('mine\n')
  })
  test('SOUL.md import goes into CLAUDE.md for an older agent, and an existing import is not doubled', async () => {
    writeFileSync(join(dir, 'CLAUDE.md'), 'old\n@SOUL.md\n')
    writeFileSync(join(dir, 'SOUL.md'), 'mine\n')
    await provisionSoulImport(ctx())
    expect(readFileSync(join(dir, 'CLAUDE.md'), 'utf8')).toBe('old\n@SOUL.md\n')
    expect(withSoulImport('x')).toBe('x\n\n@SOUL.md\n')
  })
  test('the template names the agent and holds the act-then-tell and voice sections', () => {
    const t = soulTemplate('helperbot')
    expect(t).toContain('I am helperbot')
    expect(t).toContain('Act, then tell')
    expect(t).toContain('How I talk')
  })

  test('the act-then-tell rule is a managed .claude/rules file, in the block, kept in sync, and a foreign file is left alone', async () => {
    const f = join(dir, '.claude/rules/seeyourai-act-then-tell.md')
    await provisionActThenTellRule(ctx())
    expect(readFileSync(f, 'utf8')).toBe(ACT_THEN_TELL_RULE_TEXT)
    expect(ACT_THEN_TELL_RULE_TEXT).toContain('one-way doors')
    expect((await harnessRulesBlocks(ctx())).generated).toContain('Act, then tell')
    writeFileSync(f, '<!-- Managed by seeyourai -->\nold\n')
    await provisionActThenTellRule(ctx())
    expect(readFileSync(f, 'utf8')).toBe(ACT_THEN_TELL_RULE_TEXT)
    writeFileSync(f, 'owner wrote this\n')
    await provisionActThenTellRule(ctx())
    expect(readFileSync(f, 'utf8')).toBe('owner wrote this\n')
  })
})

describe('first chat and weekly insight', () => {
  let d: string
  beforeEach(() => { d = mkdtempSync(join(tmpdir(), 'syai-soul-')) })
  afterEach(() => { rmSync(d, { recursive: true, force: true }) })
  const mk = (over: Record<string, unknown> = {}) => makeTestCtx('helperbot', { botDir: d, schedulesDir: join(d, 'schedules'), seeyouraiHome: join(d, 'home'), ...over } as never)

  test('the template carries the marker and a goals section; the rule follows the marker', async () => {
    expect(soulIsUnshaped(soulTemplate('helperbot'))).toBe(true)
    expect(soulTemplate('helperbot')).toContain("What I'm working toward")
    const f = join(d, '.claude/rules/seeyourai-shape-soul.md')
    writeFileSync(join(d, 'SOUL.md'), soulTemplate('helperbot'))
    await provisionShapeSoulRule(mk())
    expect(readFileSync(f, 'utf8')).toBe(SHAPE_SOUL_RULE_TEXT)
    expect((await harnessRulesBlocks(mk())).generated).toContain('Shape your SOUL.md')
    writeFileSync(join(d, 'SOUL.md'), soulTemplate('helperbot').replace(SOUL_UNSHAPED_MARKER, ''))
    await provisionShapeSoulRule(mk())
    expect(existsSync(f)).toBe(false)
    expect((await harnessRulesBlocks(mk())).generated).not.toContain('Shape your SOUL.md')
  })
  test('no SOUL.md, a locked-down or a local-model agent: no rule', () => {
    expect(shapeSoulRuleText(mk(), null)).toBeNull()
    expect(shapeSoulRuleText(mk({ restricted: true }), soulTemplate('x'))).toBeNull()
    expect(shapeSoulRuleText(mk({ provider: {} }), soulTemplate('x'))).toBeNull()
  })
  test('the weekly insight is written, kept, removed with the heartbeat, and never overwritten once edited', async () => {
    const file = join(d, 'schedules/weekly-insight.md')
    expect(await provisionWeeklyInsight(mk())).toBe('write')
    expect(readFileSync(file, 'utf8')).toContain(WEEKLY_INSIGHT_MARKER)
    expect(readFileSync(file, 'utf8')).toMatch(/cron: \d+ 18 \* \* 0/)
    expect(await provisionWeeklyInsight(mk())).toBe('keep')
    expect(await provisionWeeklyInsight(mk({ raw: { HEARTBEAT: 'off' } }))).toBe('remove')
    expect(existsSync(file)).toBe(false)
    writeFileSync(file, '---\ncron: 0 9 * * 1\n---\nmine\n')
    expect(await provisionWeeklyInsight(mk())).toBe('keep')
    expect(readFileSync(file, 'utf8')).toContain('mine')
  })
  test('locked-down and local-model agents get no weekly insight', async () => {
    expect(await provisionWeeklyInsight(mk({ restricted: true }))).toBe('keep')
    expect(await provisionWeeklyInsight(mk({ provider: {} }))).toBe('keep')
    expect(existsSync(join(d, 'schedules/weekly-insight.md'))).toBe(false)
  })
})

describe('the Steward welcomes a new owner', () => {
  test('its instructions guide onboarding once, never ask for access up front, and do not split into many agents', async () => {
    const { HOST_STEPS } = await import('../src/host/role.ts')
    const t = HOST_STEPS
    expect(t).toContain('onboarding-done.md')
    expect(t).toContain('Never ask for calendar, email or any other access up front')
    expect(t).toContain('Do NOT split into many agents early')
  })
})

/** The heartbeat text releases wrote before the new-work rule, word for word. */
const FIRST_PROMPT = `Heartbeat. Nobody asked you for anything right now: this is your own time to move things forward.

1. Look around: your owner's recent messages, your board, running work (jobs, workers, other instances), and your memory.
2. Finish what is finished: verify it, close its card, say what shipped.
3. Pick the most valuable next thing toward your goals, even if nobody asked, and do it. An empty queue means find the next hole, not rest. Act, then tell: ask first only at one-way doors (spending money, messaging someone new, deleting what cannot come back, publishing anything private, security trade-offs, product decisions not yet made).
4. Tell your owner in one short message only if something real happened: what you did, and how to undo it. If nothing happened, say nothing.

Quiet hours: if it is the owner's night, send no message, but still do the work and leave a note on your board for the morning.`

describe('one rule for new work', () => {
  const first = (cron: string) => `---\ncron: ${cron}\n---\n${HEARTBEAT_MARKER}\n\n${FIRST_PROMPT}\n`

  test('the heartbeat and a new SOUL.md say it in the same words', () => {
    expect(heartbeatText('7 * * * *')).toContain(NEW_WORK_RULE)
    expect(soulTemplate('helperbot')).toContain(NEW_WORK_RULE)
  })
  test("an untouched heartbeat of an earlier release takes today's text; a changed one stays", () => {
    const cron = '7 * * * *'
    expect(heartbeatAction(first(cron), cron)).toBe('write')
    expect(heartbeatAction(heartbeatText(cron), cron)).toBe('keep')
    expect(heartbeatAction(first(cron).replace('what shipped.', 'what shipped. Water the plants.'), cron)).toBe('keep')
    expect(heartbeatAction(first(cron).replace('---\n<!--', 'enabled: false\n---\n<!--'), cron)).toBe('keep')
    expect(heartbeatAction(first(cron).replace(HEARTBEAT_MARKER, ''), cron)).toBe('keep')
  })
  test('the old wording is in no built-in text', () => {
    const root = join(import.meta.dir, '..')
    const bad = /next hole|even if nobody asked|empty queue means|most valuable next thing|slow, clunky/i
    const found: string[] = []
    for (const top of ['src', 'docs', '.agents/skills'])
      for (const name of readdirSync(join(root, top), { recursive: true, encoding: 'utf8' }))
        if (/\.(tsx?|md)$/.test(name) && bad.test(readFileSync(join(root, top, name), 'utf8'))) found.push(`${top}/${name}`)
    expect(found).toEqual([])
  })
})
