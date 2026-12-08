// Tests for gatherSchedules — the shared core the CLI `schedules` command and
// the web dashboard both render. Runs against temp bot folders (plain folders,
// no git) with an injected hasSession probe.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gatherSchedules } from '../src/commands/schedules.ts'
import { buildCalendar, formatSchedulesText } from '../src/lib/bot/schedule-view.ts'
import { mkdtemp } from './tmp'

let base: string

async function makeBot(dir: string, schedules: Record<string, string>, withClaude = true): Promise<void> {
  await mkdir(join(dir, 'schedules'), { recursive: true })
  if (withClaude) await writeFile(join(dir, 'CLAUDE.md'), '# bot\n')
  for (const [name, body] of Object.entries(schedules)) {
    await writeFile(join(dir, 'schedules', `${name}.md`), body)
  }
}

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'syai-sched-'))
})
afterEach(async () => {
  await rm(base, { recursive: true, force: true })
})

const noneRunning = async () => false

describe('gatherSchedules (--bots-dir scan)', () => {
  test('enumerates folder bots and parses their crons', async () => {
    const botsDir = join(base, 'bots')
    await makeBot(join(botsDir, 'weatherbot'), {
      'morning-forecast': '---\nname: morning-forecast\ncron: "0 7 * * *"\n---\nforecast',
      'severe-scan': '---\ncron: "*/30 * * * *"\n---\nscan',
    })
    await makeBot(join(botsDir, 'jokebot'), {
      'daily-joke': '---\ncron: "0 9 * * *"\n---\njoke',
    })

    const data = await gatherSchedules({ botsDir, hasSession: noneRunning, now: new Date(2026, 0, 7, 6, 0) })
    expect(data.map(b => b.bot)).toEqual(['jokebot', 'weatherbot']) // sorted

    const weather = data.find(b => b.bot === 'weatherbot')!
    expect(weather.schedules.map(s => s.name).sort()).toEqual(['morning-forecast', 'severe-scan'])
    const forecast = weather.schedules.find(s => s.name === 'morning-forecast')!
    expect(forecast.cron).toBe('0 7 * * *')
    expect(forecast.human).toBe('at 07:00 daily')
    expect(forecast.next.length).toBeGreaterThan(0)
  })

  test('running status comes from the injected probe (by session name = bot name)', async () => {
    const botsDir = join(base, 'bots')
    await makeBot(join(botsDir, 'alpha'), { s: '---\ncron: "* * * * *"\n---\nx' })
    await makeBot(join(botsDir, 'beta'), { s: '---\ncron: "* * * * *"\n---\nx' })
    const data = await gatherSchedules({ botsDir, hasSession: async s => s === 'alpha' })
    expect(data.find(b => b.bot === 'alpha')!.running).toBe(true)
    expect(data.find(b => b.bot === 'beta')!.running).toBe(false)
  })

  test('a schedule with no cron frontmatter is marked manual-only', async () => {
    const botsDir = join(base, 'bots')
    await makeBot(join(botsDir, 'manualbot'), { adhoc: 'no frontmatter here' })
    const data = await gatherSchedules({ botsDir, hasSession: noneRunning })
    const s = data[0]!.schedules[0]!
    expect(s.cron).toBeNull()
    expect(s.human).toContain('manual')
    expect(s.next).toEqual([])
  })

  test('ignores non-bot subdirectories', async () => {
    const botsDir = join(base, 'bots')
    await makeBot(join(botsDir, 'realbot'), { s: '---\ncron: "* * * * *"\n---\nx' })
    await mkdir(join(botsDir, 'not-a-bot'), { recursive: true }) // no schedules/ or CLAUDE.md
    const data = await gatherSchedules({ botsDir, hasSession: noneRunning })
    expect(data.map(b => b.bot)).toEqual(['realbot'])
  })

  test('an AGENTS.md or a CLAUDE.md alone makes a folder a bot', async () => {
    const botsDir = join(base, 'bots')
    await mkdir(join(botsDir, 'newbot'), { recursive: true })
    await writeFile(join(botsDir, 'newbot', 'AGENTS.md'), '# newbot\n')
    await mkdir(join(botsDir, 'oldbot'), { recursive: true })
    await writeFile(join(botsDir, 'oldbot', 'CLAUDE.md'), '# oldbot\n')
    await mkdir(join(botsDir, 'not-a-bot'), { recursive: true })
    const data = await gatherSchedules({ botsDir, hasSession: noneRunning })
    expect(data.map(b => b.bot).sort()).toEqual(['newbot', 'oldbot'])
  })

  test('empty / missing bots dir yields no bots', async () => {
    expect(await gatherSchedules({ botsDir: join(base, 'nope'), hasSession: noneRunning })).toEqual([])
  })
})

describe('buildCalendar', () => {
  async function calFor(schedules: Record<string, Record<string, string>>, from: Date, days = 7) {
    const botsDir = join(base, 'bots')
    for (const [bot, scheds] of Object.entries(schedules)) {
      await makeBot(
        join(botsDir, bot),
        Object.fromEntries(Object.entries(scheds).map(([n, cron]) => [n, `---\ncron: "${cron}"\n---\nx`])),
      )
    }
    const data = await gatherSchedules({ botsDir, hasSession: noneRunning, now: from })
    return buildCalendar(data, from, days)
  }

  test('groups discrete fires by day with Today/Tomorrow labels', async () => {
    const from = new Date(2026, 0, 7, 6, 0) // Wed Jan 7 2026 06:00
    const cal = await calFor({ jokebot: { 'daily-joke': '0 9 * * *' } }, from, 3)
    expect(cal.days.length).toBe(3)
    expect(cal.days[0]!.label).toBe('Today')
    expect(cal.days[1]!.label).toBe('Tomorrow')
    // one 09:00 fire on each of the 3 days
    expect(cal.days[0]!.events.length).toBe(1)
    expect(cal.days[0]!.events[0]!.bot).toBe('jokebot')
    expect(cal.days[0]!.events[0]!.schedule).toBe('daily-joke')
    expect(new Date(cal.days[0]!.events[0]!.iso).getHours()).toBe(9)
  })

  test('summarizes high-frequency routines as recurring, not per-fire events', async () => {
    const from = new Date(2026, 0, 7, 6, 0)
    const cal = await calFor({ samplebot: { heartbeat: '*/5 * * * *' } }, from, 2)
    // no per-fire events flooding the agenda
    expect(cal.days.every(d => d.events.length === 0)).toBe(true)
    // instead, one recurring entry
    expect(cal.recurring.length).toBe(1)
    expect(cal.recurring[0]!.schedule).toBe('heartbeat')
    expect(cal.recurring[0]!.human).toBe('every 5 minutes')
    expect(cal.recurring[0]!.next).not.toBeNull()
  })

  test('weekly cron lands only on its weekday', async () => {
    const from = new Date(2026, 0, 7, 6, 0) // Wed
    const cal = await calFor({ jokebot: { 'friday-standup': '0 16 * * 5' } }, from, 7)
    const withEvents = cal.days.filter(d => d.events.length > 0)
    expect(withEvents.length).toBe(1)
    expect(new Date(withEvents[0]!.events[0]!.iso).getDay()).toBe(5) // Friday
  })
})

describe('formatSchedulesText', () => {
  test('renders bots and schedules with status glyphs', async () => {
    const botsDir = join(base, 'bots')
    await makeBot(join(botsDir, 'jokebot'), { 'daily-joke': '---\ncron: "0 9 * * *"\n---\njoke' })
    const data = await gatherSchedules({ botsDir, hasSession: noneRunning })
    const txt = formatSchedulesText(data)
    expect(txt).toContain('jokebot')
    expect(txt).toContain('daily-joke')
    expect(txt).toContain('0 9 * * *')
    expect(txt).toContain('at 09:00 daily')
  })

  test('friendly message when there are no bots', () => {
    expect(formatSchedulesText([])).toContain('no agents found')
  })
})
