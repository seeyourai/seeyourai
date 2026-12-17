// The heartbeat schedule, SOUL.md and the act-then-tell rule.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { autoCadence, heartbeatAction, heartbeatCron, heartbeatError, heartbeatText, HEARTBEAT_MARKER, parseHeartbeat, planHeartbeat } from '../src/lib/bot/heartbeat.ts'
import { SOUL_IMPORT, soulTemplate, withSoulImport } from '../src/lib/bot/soul.ts'
import { ACT_THEN_TELL_RULE_TEXT, harnessRulesBlocks } from '../src/lib/bot/managed-rules.ts'
import { provisionActThenTellRule, provisionSoulImport } from '../src/commands/bot-folder.ts'
import { provisionHeartbeat } from '../src/commands/heartbeat.ts'
import { configSet } from '../src/commands/bots.ts'
import { parseCronFrontmatter } from '../src/lib/bot/schedule-file.ts'
import { cronMatches } from '../src/lib/bot/cron.ts'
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
