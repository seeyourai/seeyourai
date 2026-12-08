// Repeat presets, start/end dates, and run count limits: preset <-> cron round trips,
// tickOne bounds (injected clocks, no sleeps), parsing unchanged for existing files, CLI add,
// schedule routes, and form state.

import { describe, expect, test } from 'bun:test'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { addScheduleCommand } from '../src/commands/schedule-add.ts'
import { gatherScheduleDetail, gatherSchedules } from '../src/commands/schedules.ts'
import { scheduleRoutes, type ScheduleRouteOpts } from '../src/commands/schedule-routes.ts'
import { tickOne } from '../src/commands/tick.ts'
import { resolveBotContext } from '../src/lib/bot/config.ts'
import { parseCountFrontmatter, parseCronFrontmatter, parseEndsFrontmatter, parseRunsFrontmatter, parseStartsFrontmatter } from '../src/lib/bot/schedule-file.ts'
import { buildCalendar, formatSchedulesText } from '../src/lib/bot/schedule-view.ts'
import { boundsProblem, cronToWhen, describeTrigger, whenToCron, type When } from '../src/lib/bot/schedule-when.ts'
import { blankForm, formFromSource, formProblem, formTarget } from '../src/ui/schedule-form.ts'
import { mkdtemp } from './tmp'

const NOW = new Date(2026, 11, 8, 10, 0, 0) // Tue Dec 8, 2026 10:00 AM local

describe('preset <-> cron round trips', () => {
  const cases: When[] = [
    { kind: 'daily', hour: 9, minute: 0 },
    { kind: 'weekdays', hour: 7, minute: 30 },
    { kind: 'weekly', days: [2], hour: 8, minute: 0 },
    { kind: 'weekly', days: [1, 3, 5], hour: 18, minute: 5 },
    { kind: 'monthly', day: 15, hour: 9, minute: 30 },
    { kind: 'everyDays', every: 3, hour: 10, minute: 0 },
    { kind: 'minutes', every: 15 },
    { kind: 'hourly', minute: 45 },
  ]
  for (const w of cases) {
    test(`${w.kind} round-trips through cronToWhen(whenToCron(w))`, () => {
      const cron = whenToCron(w)
      expect(cronToWhen(cron)).toEqual(w)
    })
  }

  test('raw cron not expressible by presets returns null from cronToWhen and loads as custom cron', () => {
    expect(cronToWhen('0 9 1 1 *')).toBeNull()
    const loaded = formFromSource(blankForm('helperbot', NOW), { cron: '0 9 1 1 *' })
    expect(loaded.repeat).toBe('custom')
    expect(loaded.customKind).toBe('cron')
    expect(loaded.cron).toBe('0 9 1 1 *')
    expect(formTarget(loaded, NOW)).toMatchObject({ cron: '0 9 1 1 *' })
  })

  test('formFromSource preserves existing file without inventing starts: or losing bounds', () => {
    const plain = formFromSource(blankForm('helperbot', NOW), { cron: '0 8 * * 1-5' })
    expect(plain.repeat).toBe('weekdays')
    expect(plain.starts).toBe('')
    expect(plain.endsMode).toBe('never')
    expect(formTarget(plain, NOW)).toEqual({ cron: '0 8 * * 1-5', words: 'Every weekday at 08:00' })

    const bounded = formFromSource(blankForm('helperbot', NOW), {
      cron: '0 8 * * 1-5',
      starts: '2026-12-10',
      ends: '2027-01-31',
      count: 10,
    })
    expect(bounded.endsMode).toBe('both')
    expect(formTarget(bounded, NOW)).toEqual({
      cron: '0 8 * * 1-5',
      starts: '2026-12-10',
      ends: '2027-01-31',
      count: 10,
      words: 'Every weekday at 08:00, from Dec 10 until Jan 31, 10 times',
    })
  })
})

describe('tickOne with starts, ends, and count', () => {
  async function setupBot(scheduleText: string, name = 'brief') {
    const home = await mkdtemp(join(tmpdir(), 'syai-repeat-tick-'))
    const botDir = join(home, 'bots', 'helperbot')
    await mkdir(join(botDir, 'schedules'), { recursive: true })
    await mkdir(join(home, 'bots'), { recursive: true })
    const envPath = join(home, 'bots', 'helperbot.env')
    await writeFile(envPath, `BOT_DIR=${botDir}\nBOT_CMD=claude\n`)
    await writeFile(join(botDir, 'schedules', `${name}.md`), scheduleText)
    const ctx = await resolveBotContext({ selfHarnessDir: home, botEnvPath: envPath, botNameOverride: 'helperbot' })
    const fired: string[] = []
    const runAt = (at: Date) =>
      tickOne(
        ctx,
        {
          autosync: async () => {},
          log: async () => {},
          run: async (_c, n) => { fired.push(n); return true },
          alert: async () => true,
        },
        at,
      )
    const readSched = () => readFile(join(botDir, 'schedules', `${name}.md`), 'utf8')
    return { home, botDir, fired, runAt, readSched }
  }

  test('fires inside [starts, ends] inclusive and never before or after', async () => {
    const s = await setupBot('---\ncron: "0 8 * * *"\nstarts: "2026-12-10"\nends: "2026-12-12"\n---\nWater plants.\n')
    try {
      await s.runAt(new Date(2026, 11, 9, 8, 0))
      expect(s.fired).toEqual([])

      await s.runAt(new Date(2026, 11, 10, 8, 0))
      await s.runAt(new Date(2026, 11, 11, 8, 0))
      await s.runAt(new Date(2026, 11, 12, 8, 0))
      expect(s.fired).toEqual(['brief', 'brief', 'brief'])

      await s.runAt(new Date(2026, 11, 13, 8, 0))
      expect(s.fired).toEqual(['brief', 'brief', 'brief'])
    } finally {
      await rm(s.home, { recursive: true, force: true })
    }
  })

  test('count stamps runs: in the file and stops at N', async () => {
    const s = await setupBot('---\ncron: "0 8 * * *"\ncount: 2\n---\nCheck in.\n')
    try {
      await s.runAt(new Date(2026, 11, 10, 8, 0))
      expect(s.fired).toEqual(['brief'])
      expect(parseRunsFrontmatter(await s.readSched())).toBe('1')

      await s.runAt(new Date(2026, 11, 11, 8, 0))
      expect(s.fired).toEqual(['brief', 'brief'])
      expect(parseRunsFrontmatter(await s.readSched())).toBe('2')

      await s.runAt(new Date(2026, 11, 12, 8, 0))
      expect(s.fired).toEqual(['brief', 'brief'])
    } finally {
      await rm(s.home, { recursive: true, force: true })
    }
  })

  test('both ends and count together: whichever comes first stops it', async () => {
    const s = await setupBot('---\ncron: "0 8 * * *"\nstarts: "2026-12-10"\nends: "2026-12-11"\ncount: 5\n---\nCheck in.\n')
    try {
      await s.runAt(new Date(2026, 11, 10, 8, 0))
      await s.runAt(new Date(2026, 11, 11, 8, 0))
      await s.runAt(new Date(2026, 11, 12, 8, 0))
      expect(s.fired).toEqual(['brief', 'brief'])
      expect(parseRunsFrontmatter(await s.readSched())).toBe('2')
    } finally {
      await rm(s.home, { recursive: true, force: true })
    }
  })

  test('existing cron file without bounds still fires normally', async () => {
    const s = await setupBot('---\ncron: "0 8 * * *"\n---\nLegacy brief.\n')
    try {
      await s.runAt(new Date(2026, 11, 10, 8, 0))
      expect(s.fired).toEqual(['brief'])
      expect(parseRunsFrontmatter(await s.readSched())).toBeNull()
    } finally {
      await rm(s.home, { recursive: true, force: true })
    }
  })
})

describe('Ended status in trigger summary, CLI text, calendar, and detail', () => {
  test('describeTrigger marks ended by date or count and returns no next runs', () => {
    const byDate = describeTrigger({
      cron: '0 8 * * *',
      at: null,
      ran: null,
      missed: null,
      starts: '2026-12-01',
      ends: '2026-12-05',
      paused: false,
      now: NOW,
      nextCount: 3,
    })
    expect(byDate.ended).toBe(true)
    expect(byDate.next).toEqual([])
    expect(byDate.human).toBe('at 08:00 daily, from Dec 1 until Dec 5')

    const byCount = describeTrigger({
      cron: '0 8 * * *',
      at: null,
      ran: null,
      missed: null,
      count: 3,
      runs: 3,
      paused: false,
      now: NOW,
      nextCount: 3,
    })
    expect(byCount.ended).toBe(true)
    expect(byCount.next).toEqual([])

    const txt = formatSchedulesText([{
      bot: 'helperbot',
      dir: '/tmp/helperbot',
      running: true,
      schedules: [{ name: 'holiday', cron: '0 8 * * *', ended: true, human: byDate.human, next: [], body: 'x' }],
    }], NOW)
    expect(txt).toContain('ended')

    const cal = buildCalendar([{
      bot: 'helperbot',
      dir: '/tmp/helperbot',
      running: true,
      schedules: [{ name: 'holiday', cron: '0 8 * * *', ended: true, human: byDate.human, next: [], body: 'x' }],
    }], NOW, 3)
    expect(cal.days.every(d => d.events.length === 0)).toBe(true)
  })
})

describe('CLI add and validation', () => {
  test('addScheduleCommand writes starts, ends, and count and validates bounds', async () => {
    const home = await mkdtemp(join(tmpdir(), 'syai-repeat-cli-'))
    const botDir = join(home, 'helperbot')
    await mkdir(botDir, { recursive: true })
    try {
      const line = await addScheduleCommand(botDir, {
        title: 'Winter check',
        cron: '0 8 * * 1-5',
        starts: '2026-12-10',
        ends: '2027-01-31',
        count: '12',
        prompt: 'Check the pipes.',
      }, NOW)
      expect(line).toContain('from Dec 10 until Jan 31, 12 times')
      const text = await readFile(join(botDir, 'schedules', 'winter-check.md'), 'utf8')
      expect(parseCronFrontmatter(text)).toBe('0 8 * * 1-5')
      expect(parseStartsFrontmatter(text)).toBe('2026-12-10')
      expect(parseEndsFrontmatter(text)).toBe('2027-01-31')
      expect(parseCountFrontmatter(text)).toBe('12')

      await expect(addScheduleCommand(botDir, {
        title: 'Bad dates',
        cron: '0 8 * * *',
        starts: '2026-12-20',
        ends: '2026-12-10',
        prompt: 'x',
      }, NOW)).rejects.toThrow(/before start date/)

      await expect(addScheduleCommand(botDir, {
        title: 'Bad count',
        cron: '0 8 * * *',
        count: '0',
        prompt: 'x',
      }, NOW)).rejects.toThrow(/at least 1/)

      await expect(addScheduleCommand(botDir, {
        title: 'Once with bounds',
        at: '2026-12-10 08:00',
        ends: '2026-12-12',
        prompt: 'x',
      }, NOW)).rejects.toThrow(/repeating/)
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  test('boundsProblem validates dates and count', () => {
    expect(boundsProblem({ starts: '2026-02-30' })).toMatch(/Start date/)
    expect(boundsProblem({ ends: '2026-02-30' })).toMatch(/End date/)
    expect(boundsProblem({ starts: '2026-12-10', ends: '2026-12-09' })).toMatch(/before start/)
    expect(boundsProblem({ starts: '2026-12-10', ends: '2026-12-10' })).toBeNull()
    expect(boundsProblem({ count: 0 })).toMatch(/at least 1/)
    expect(boundsProblem({ ends: '2026-12-31', count: 5 })).toBeNull()
    expect(formProblem({ ...blankForm('helperbot', NOW), title: 'T', prompt: 'P', endsMode: 'on', starts: '2026-12-20', ends: '2026-12-10' }, 'create', NOW)).toMatch(/before start/)
  })
})

describe('routes create, update, source, and preview with bounds', () => {
  test('creates, previews, reads source, updates, and clears bounds', async () => {
    const home = await mkdtemp(join(tmpdir(), 'syai-repeat-routes-'))
    const botDir = join(home, 'folders', 'helperbot')
    await mkdir(join(home, 'bots'), { recursive: true })
    await mkdir(join(botDir, 'schedules'), { recursive: true })
    await writeFile(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${botDir}\nBOT_CMD=true\n`)

    const o: ScheduleRouteOpts = {
      seeyouraiHome: home,
      botsDir: join(home, 'bots'),
      harnessDir: home,
      now: () => NOW,
      hasSession: async () => true,
      tell: async () => {},
    }
    const call = (method: string, path: string, body?: unknown) => {
      const req = new Request(`http://x${path}`, {
        method,
        ...(body !== undefined ? { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } } : {}),
      })
      return scheduleRoutes(req, new URL(req.url), { access: 'full' as never }, o).then(r => r!)
    }

    try {
      const pv = await call('GET', '/api/schedules/preview?cron=0%208%20*%20*%201-5&starts=2026-12-10&ends=2026-12-15&count=2')
      expect(pv.status).toBe(200)
      const pvJson = await pv.json() as { human: string; next: unknown[] }
      expect(pvJson.human).toContain('from Dec 10 until Dec 15, 2 times')
      expect(pvJson.next.length).toBe(2)

      const bad = await call('POST', '/api/schedules/change', {
        bot: 'helperbot', action: 'create', title: 'Bad', cron: '0 8 * * *', starts: '2026-12-20', ends: '2026-12-10', prompt: 'x',
      })
      expect(bad.status).toBe(400)

      const created = await call('POST', '/api/schedules/change', {
        bot: 'helperbot', action: 'create', title: 'Water', cron: '0 8 * * 1-5', starts: '2026-12-10', ends: '2027-01-31', count: 5, prompt: 'Water plants.',
      })
      expect(created.status).toBe(200)

      const src = await call('GET', '/api/schedules/source?bot=helperbot&name=water')
      expect(src.status).toBe(200)
      expect(await src.json()).toMatchObject({ cron: '0 8 * * 1-5', starts: '2026-12-10', ends: '2027-01-31', count: 5 })

      const detail = await gatherScheduleDetail({ botsDir: join(home, 'bots'), seeyouraiHome: home, includeDeclared: true, claudeProjectsDir: join(home, 'none'), hasSession: async () => true, bot: 'helperbot', name: 'water', now: NOW })
      expect(detail.ok).toBe(true)
      if (detail.ok) {
        expect(detail.detail.starts).toBe('2026-12-10')
        expect(detail.detail.ends).toBe('2027-01-31')
        expect(detail.detail.count).toBe(5)
      }

      const cleared = await call('POST', '/api/schedules/change', {
        bot: 'helperbot', action: 'update', name: 'water', ends: null, count: null,
      })
      expect(cleared.status).toBe(200)
      const srcAfter = await (await call('GET', '/api/schedules/source?bot=helperbot&name=water')).json() as Record<string, unknown>
      expect(srcAfter.starts).toBe('2026-12-10')
      expect(srcAfter.ends).toBeUndefined()
      expect(srcAfter.count).toBeUndefined()

      const list = await gatherSchedules({ botsDir: join(home, 'bots'), seeyouraiHome: home, includeDeclared: true, hasSession: async () => true, now: NOW })
      expect(list[0]?.schedules[0]?.starts).toBe('2026-12-10')
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })
})
