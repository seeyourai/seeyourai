// One-time schedules (`at:`): parsing, validation, tick firing/grace/missed, CLI add/list,
// routes, and form state. All clocks injected; no sleeps.

import { describe, expect, test } from 'bun:test'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { addScheduleCommand } from '../src/schedules/add.ts'
import { gatherSchedules } from '../src/schedules/list.ts'
import { scheduleRoutes, type ScheduleRouteOpts } from '../src/schedules/routes.ts'
import { tickOne } from '../src/commands/tick.ts'
import { ONE_TIME_GRACE_MS } from '../src/schedules/fire.ts'
import { resolveBotContext } from '../src/agents/config.ts'
import { parseAtFrontmatter, parseMissedFrontmatter, parseRanFrontmatter } from '../src/schedules/file.ts'
import { formatSchedulesText } from '../src/schedules/view.ts'
import { atProblem, normalizeAt, onceWords, parseAtDate } from '../src/calendar/when.ts'
import { describeTrigger } from '../src/calendar/index.ts'
import { blankForm, formFromSource, formProblem, formTarget } from '../src/ui/schedule-form.ts'
import { mkdtemp } from './tmp'

const NOW = new Date(2026, 11, 8, 10, 0, 0) // Tue Dec 8, 2026 10:00 AM local

describe('at: parsing and validation', () => {
  test('accepts local ISO, space-separated, and offset/Z timestamps', () => {
    const d1 = parseAtDate('2026-12-10T08:00')!
    expect(d1.getFullYear()).toBe(2026)
    expect(d1.getMonth()).toBe(11)
    expect(d1.getDate()).toBe(10)
    expect(d1.getHours()).toBe(8)
    expect(d1.getMinutes()).toBe(0)

    const d2 = parseAtDate('2026-12-10 08:00')!
    expect(d2.getTime()).toBe(d1.getTime())
    expect(normalizeAt('2026-12-10 08:00')).toBe('2026-12-10T08:00')

    const dz = parseAtDate('2026-12-10T08:00Z')!
    expect(dz.toISOString()).toBe('2026-12-10T08:00:00.000Z')

    const doff = parseAtDate('2026-12-10T08:00-05:00')!
    expect(doff.toISOString()).toBe('2026-12-10T13:00:00.000Z')

    expect(onceWords(d1)).toBe('once, Thu Dec 10 8:00 AM')
  })

  test('rejects malformed or impossible dates and past times', () => {
    expect(parseAtDate('not-a-date')).toBeNull()
    expect(parseAtDate('2026-02-30T08:00')).toBeNull()
    expect(parseAtDate('2026-12-10T25:00')).toBeNull()
    expect(atProblem('2026-02-30T08:00', NOW)).toMatch(/valid date/)
    expect(atProblem('2026-12-08T09:59', NOW)).toMatch(/past/)
    expect(atProblem('2026-12-10T08:00', NOW)).toBeNull()
  })

  test('describeTrigger flags both cron and at as invalid', () => {
    const t = describeTrigger({ cron: '0 8 * * *', at: '2026-12-10T08:00', ran: null, missed: null, paused: false, now: NOW, nextCount: 3 })
    expect(t.invalid).toMatch(/both/)
    expect(t.next).toEqual([])
  })
})

describe('tickOne with one-time schedules', () => {
  async function setupBot(scheduleText: string, name = 'dentist', failRun = false) {
    const home = await mkdtemp(join(tmpdir(), 'syai-onetime-tick-'))
    const botDir = join(home, 'bots', 'helperbot')
    await mkdir(join(botDir, 'schedules'), { recursive: true })
    await mkdir(join(home, 'bots'), { recursive: true })
    const envPath = join(home, 'bots', 'helperbot.env')
    await writeFile(envPath, `BOT_DIR=${botDir}\nBOT_CMD=claude\n`)
    await writeFile(join(botDir, 'schedules', `${name}.md`), scheduleText)
    const ctx = await resolveBotContext({ selfHarnessDir: home, botEnvPath: envPath, botNameOverride: 'helperbot' })
    const logs: string[] = []
    const fired: string[] = []
    const alerts: string[] = []
    const runAt = async (at: Date) => {
      await tickOne(
        ctx,
        {
          autosync: async () => {},
          log: async m => { logs.push(m) },
          run: async (_c, n) => { fired.push(n); if (failRun) throw new Error('delivery failed'); return true },
          alert: async m => { alerts.push(m); return true },
        },
        at,
      )
    }
    const readSched = () => readFile(join(botDir, 'schedules', `${name}.md`), 'utf8')
    return { home, botDir, logs, fired, alerts, runAt, readSched }
  }

  test('fires once at the scheduled time and never twice', async () => {
    const s = await setupBot('---\nat: "2026-12-10T08:00"\n---\nRemind Alex about the dentist.\n')
    try {
      await s.runAt(new Date(2026, 11, 10, 7, 59))
      expect(s.fired).toEqual([])

      await s.runAt(new Date(2026, 11, 10, 8, 0))
      expect(s.fired).toEqual(['dentist'])
      const afterFirst = await s.readSched()
      expect(parseRanFrontmatter(afterFirst)).toBeTruthy()
      expect(parseMissedFrontmatter(afterFirst)).toBeNull()

      // Subsequent ticks never fire it again
      await s.runAt(new Date(2026, 11, 10, 8, 1))
      await s.runAt(new Date(2026, 11, 10, 9, 0))
      expect(s.fired).toEqual(['dentist'])
      expect(s.alerts).toEqual([])
    } finally {
      await rm(s.home, { recursive: true, force: true })
    }
  })

  test('a one-time run that fails is reported once and never retried', async () => {
    const s = await setupBot('---\nat: "2026-12-10T08:00"\n---\nRemind Alex about the dentist.\n', 'dentist', true)
    try {
      await s.runAt(new Date(2026, 11, 10, 8, 0))
      await s.runAt(new Date(2026, 11, 10, 8, 1))
      await s.runAt(new Date(2026, 11, 10, 8, 2))
      expect(s.fired).toEqual(['dentist'])
      expect(parseRanFrontmatter(await s.readSched())).toBeTruthy()
      expect(s.alerts.length).toBe(1)
      expect(s.alerts[0]).toContain('will not run again')
    } finally {
      await rm(s.home, { recursive: true, force: true })
    }
  })

  test('fires on the next tick when late within the 12h grace window', async () => {
    const s = await setupBot('---\nat: "2026-12-10T08:00"\n---\nRemind Alex.\n')
    try {
      const withinGrace = new Date(2026, 11, 10, 8, 0)
      withinGrace.setTime(withinGrace.getTime() + ONE_TIME_GRACE_MS - 60_000)
      await s.runAt(withinGrace)
      expect(s.fired).toEqual(['dentist'])
      expect(parseRanFrontmatter(await s.readSched())).toBeTruthy()
      expect(s.alerts).toEqual([])
    } finally {
      await rm(s.home, { recursive: true, force: true })
    }
  })

  test('marks missed and alerts the owner when past the 12h grace window', async () => {
    const s = await setupBot('---\nat: "2026-12-10T08:00"\n---\nRemind Alex.\n')
    try {
      const pastGrace = new Date(2026, 11, 10, 8, 0)
      pastGrace.setTime(pastGrace.getTime() + ONE_TIME_GRACE_MS + 60_000)
      await s.runAt(pastGrace)
      expect(s.fired).toEqual([])
      expect(parseMissedFrontmatter(await s.readSched())).toBeTruthy()
      expect(s.alerts.length).toBe(1)
      expect(s.alerts[0]).toContain('dentist')
      expect(s.alerts[0]).toContain('missed')

      // Next tick does not alert again
      await s.runAt(new Date(pastGrace.getTime() + 60_000))
      expect(s.alerts.length).toBe(1)
    } finally {
      await rm(s.home, { recursive: true, force: true })
    }
  })

  test('skips paused or invalid (both cron and at) schedules', async () => {
    const s = await setupBot('---\ncron: "0 8 * * *"\nat: "2026-12-10T08:00"\n---\nBoth.\n')
    try {
      await s.runAt(new Date(2026, 11, 10, 8, 0))
      expect(s.fired).toEqual([])
      expect(s.logs.some(l => l.includes('both cron and at'))).toBe(true)
    } finally {
      await rm(s.home, { recursive: true, force: true })
    }
  })
})

describe('CLI add and list for one-time schedules', () => {
  test('addScheduleCommand creates at: file, refuses past/both/neither, and list formats once/done/missed', async () => {
    const home = await mkdtemp(join(tmpdir(), 'syai-onetime-cli-'))
    const botsDir = join(home, 'bots')
    const bot = join(home, 'folders', 'helperbot')
    await mkdir(join(bot, 'schedules'), { recursive: true })
    await mkdir(botsDir, { recursive: true })
    await writeFile(join(botsDir, 'helperbot.env'), `BOT_DIR=${bot}\nBOT_CMD=claude\n`)

    try {
      // Past at refused
      await expect(addScheduleCommand(bot, { name: 'past', at: '2026-12-08 09:00', prompt: 'hi' }, NOW)).rejects.toThrow(/past/)
      // Both cron and at refused
      await expect(addScheduleCommand(bot, { name: 'both', cron: '0 8 * * *', at: '2026-12-10 08:00', prompt: 'hi' }, NOW)).rejects.toThrow(/not both/)
      // Neither refused
      await expect(addScheduleCommand(bot, { name: 'neither', prompt: 'hi' }, NOW)).rejects.toThrow(/usage/)

      // Positional name + --at works
      const line = await addScheduleCommand(bot, { name: 'dentist', at: '2026-12-10 08:00', prompt: 'Remind Alex about the dentist.' }, NOW)
      expect(line).toContain('schedules/dentist.md')
      expect(line).toContain('once, Thu Dec 10 8:00 AM')
      expect(parseAtFrontmatter(await readFile(join(bot, 'schedules', 'dentist.md'), 'utf8'))).toBe('2026-12-10T08:00')

      // Add a done and a missed schedule to check listing text
      await writeFile(join(bot, 'schedules', 'call-kim.md'), '---\nat: "2026-12-07T15:00"\nran: "2026-12-07T15:00:02.000Z"\n---\nCall.\n')
      await writeFile(join(bot, 'schedules', 'late-check.md'), '---\nat: "2026-12-06T09:00"\nmissed: "2026-12-06T22:00:00.000Z"\n---\nCheck.\n')

      const data = await gatherSchedules({ botsDir, seeyouraiHome: home, includeDeclared: true, hasSession: async () => true, now: NOW })
      const text = formatSchedulesText(data, NOW)
      expect(text).toContain('dentist')
      expect(text).toContain('once, Thu Dec 10 8:00 AM')
      expect(text).toContain('call-kim')
      expect(text).toContain('done')
      expect(text).toContain('late-check')
      expect(text).toContain('missed')
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })
})

describe('scheduleRoutes and form state for one-time schedules', () => {
  test('route create/preview/source with at:, refusing past and both', async () => {
    const home = await mkdtemp(join(tmpdir(), 'syai-onetime-route-'))
    await mkdir(join(home, 'bots'), { recursive: true })
    const dir = join(home, 'folders', 'helperbot')
    await mkdir(join(dir, 'schedules'), { recursive: true })
    await writeFile(join(home, 'bots', 'helperbot.env'), `BOT_DIR=${dir}\nBOT_CMD=true\n`)
    const told: [string, string][] = []
    const o: ScheduleRouteOpts = {
      seeyouraiHome: home,
      botsDir: join(home, 'bots'),
      harnessDir: home,
      now: () => NOW,
      hasSession: async () => true,
      tell: async (b, t) => { told.push([b, t]) },
    }
    const call = async (method: string, path: string, body?: unknown) => {
      const req = new Request(`http://x${path}`, { method, ...(body !== undefined ? { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } } : {}) })
      return (await scheduleRoutes(req, new URL(req.url), { access: 'full' as never }, o))!
    }

    try {
      // Past at refused
      expect((await call('POST', '/api/schedules/change', { bot: 'helperbot', action: 'create', title: 'Past', at: '2026-12-08T09:00', prompt: 'x' })).status).toBe(400)
      // Both cron and at refused
      expect((await call('POST', '/api/schedules/change', { bot: 'helperbot', action: 'create', title: 'Both', cron: '0 8 * * *', at: '2026-12-10T08:00', prompt: 'x' })).status).toBe(400)
      // Neither refused
      expect((await call('POST', '/api/schedules/change', { bot: 'helperbot', action: 'create', title: 'None', prompt: 'x' })).status).toBe(400)

      // Valid create
      const res = await call('POST', '/api/schedules/change', { bot: 'helperbot', action: 'create', title: 'Dentist', at: '2026-12-10T08:00', prompt: 'Go to dentist.' })
      expect(res.status).toBe(200)
      const created = await res.json() as { ok: true; name: string }
      expect(created.name).toBe('dentist')
      expect(told[0]?.[1]).toContain('once, Thu Dec 10 8:00 AM')

      // Preview
      const prev = await call('GET', '/api/schedules/preview?at=2026-12-10T08:00')
      expect(prev.status).toBe(200)
      expect((await prev.json() as { human: string }).human).toBe('once, Thu Dec 10 8:00 AM')

      // Source
      const src = await call('GET', '/api/schedules/source?bot=helperbot&name=dentist')
      expect(src.status).toBe(200)
      expect(await src.json()).toMatchObject({ name: 'dentist', cron: null, at: '2026-12-10T08:00', prompt: 'Go to dentist.' })
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  test('formTarget, formProblem, and formFromSource handle once mode', () => {
    const f = { ...blankForm('helperbot', NOW), title: 'Dentist', repeat: 'once' as const, starts: '2026-12-10', time: '08:00', prompt: 'Go.' }
    expect(formProblem(f, 'create', NOW)).toBeNull()
    expect(formTarget(f, NOW)).toEqual({ at: '2026-12-10T08:00', words: 'once, Thu Dec 10 8:00 AM' })

    const past = { ...f, starts: '2026-12-08', time: '08:00' }
    expect(formProblem(past, 'create', NOW)).toMatch(/past/)

    const loaded = formFromSource(blankForm('helperbot', NOW), { cron: null, at: '2026-12-10T08:00' })
    expect(loaded.repeat).toBe('once')
    expect(loaded.starts).toBe('2026-12-10')
    expect(loaded.time).toBe('08:00')
  })
})
