// The mail about a filling Claude plan (src/plan/usage-notice.ts): once per account, window and level, from saved readings only.

import { describe, expect, test } from 'bun:test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { addClaudeAccount } from '../src/ai-setup/claude-accounts.ts'
import { mailAt } from '../src/mail/index.ts'
import { sendUsageNotices } from '../src/plan/app.ts'
import { mkdtempSync } from './tmp'

const NOW = Date.parse('2030-03-04T12:00:00.000Z')
const HOUR = 3_600_000
const iso = (ms: number) => new Date(ms).toISOString()

function homeWith(agents: Record<string, string> = { helperbot: '' }): string {
  const home = mkdtempSync('plan-usage-')
  mkdirSync(join(home, 'bots'), { recursive: true })
  mkdirSync(join(home, 'cache'), { recursive: true })
  for (const [name, env] of Object.entries(agents)) writeFileSync(join(home, 'bots', `${name}.env`), env)
  return home
}

/** The first account's saved reading. */
function reading(home: string, five: number, seven: number, o: { at?: number; reset?: number; error?: string } = {}): void {
  const resetsAt = iso(o.reset ?? NOW + 3 * HOUR)
  writeFileSync(join(home, 'cache', 'plan-limits.json'), JSON.stringify({
    fiveHour: { pct: five, resetsAt }, sevenDay: { pct: seven, resetsAt }, limits: [], plan: 'Max',
    fetchedAt: iso(o.at ?? NOW), ageSeconds: 0, source: 'live', stale: false,
  }))
}

const run = (home: string, now = NOW) => sendUsageNotices({ home, now, log: () => {} })
const got = async (home: string, agent = 'helperbot') => (await mailAt(home).read(agent, { take: true })).map(m => JSON.stringify(m))

describe('the plan usage notice', () => {
  test('one mail at 80 and one at 95, each once, and again after the reset', async () => {
    const home = homeWith()
    reading(home, 79, 10)
    await run(home)
    expect(await got(home)).toEqual([])
    reading(home, 82, 10)
    await run(home)
    await run(home)
    let mail = await got(home)
    expect(mail.length).toBe(1)
    expect(mail[0]).toContain('main')
    expect(mail[0]).toContain('82% of its 5-hour window')
    expect(mail[0]).toContain('It resets')
    expect(mail[0]).toContain('moved to another account')
    expect(mail[0]).not.toContain('@')
    reading(home, 96, 10)
    await run(home)
    await run(home)
    mail = await got(home)
    expect(mail.length).toBe(1)
    expect(mail[0]).toContain('96%')
    const later = NOW + 4 * HOUR
    reading(home, 81, 10, { at: later, reset: later + 5 * HOUR })
    await run(home, later)
    expect((await got(home)).length).toBe(1)
  })

  test('a first reading over 95 is one mail, and each window has its own', async () => {
    const home = homeWith()
    reading(home, 97, 85)
    await run(home)
    const mail = await got(home)
    expect(mail.length).toBe(2)
    expect(mail.filter(m => m.includes('5-hour')).length).toBe(1)
    expect(mail.filter(m => m.includes('7-day')).length).toBe(1)
    reading(home, 98, 86)
    await run(home)
    expect(await got(home)).toEqual([])
  })

  test('two at once send one mail, and what was told is kept on disk', async () => {
    const home = homeWith()
    reading(home, 90, 0)
    await Promise.all([run(home), run(home)])
    expect((await got(home)).length).toBe(1)
    // Nothing is held in memory: a restart reads the same file.
    await run(home, NOW + 60_000)
    expect(await got(home)).toEqual([])
  })

  test('a reset made early, in the same window, is told again', async () => {
    const home = homeWith()
    reading(home, 90, 0)
    await run(home)
    reading(home, 3, 0)
    await run(home)
    reading(home, 90, 0)
    await run(home)
    expect((await got(home)).length).toBe(2)
  })

  test('an old, failed or finished reading sends nothing', async () => {
    const home = homeWith()
    await run(home)
    reading(home, 99, 99, { at: NOW - HOUR })
    await run(home)
    reading(home, 99, 99, { reset: NOW - 60_000 })
    await run(home)
    expect(await got(home)).toEqual([])
  })

  test('only the agents that use the account are told', async () => {
    const home = homeWith({ helperbot: '', keybot: `${'ANTHROPIC_API_KEY'}=x\n`, otherbot: 'BOT_HARNESS=codex\n', offbot: 'AGENT_DISABLED=1\n' })
    reading(home, 90, 0)
    await run(home)
    expect((await got(home)).length).toBe(1)
    for (const agent of ['keybot', 'otherbot', 'offbot']) expect(await got(home, agent)).toEqual([])
  })

  test("an added account is read from its kept meter and named by the owner's name", async () => {
    const home = homeWith()
    const added = addClaudeAccount(home, 'second')
    writeFileSync(join(home, 'bots', 'seconder.env'), `CLAUDE_CONFIG_DIR=${added.dir}\n`)
    const usage = [{ group: '', window: '7-day', windowLabel: '7-day', pct: 88, remainingPct: 12, resetsAt: iso(NOW + 40 * HOUR) }]
    writeFileSync(join(home, 'cache', `plan-limits-${added.id}.json`), JSON.stringify({ at: NOW, meter: { plan: 'Max', usage } }))
    await run(home)
    const mail = await got(home, 'seconder')
    expect(mail.length).toBe(1)
    expect(mail[0]).toContain('second')
    expect(mail[0]).toContain('7-day')
    expect(await got(home)).toEqual([])
  })
})
