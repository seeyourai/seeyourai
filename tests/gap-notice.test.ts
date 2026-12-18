// The one note about a long gap with no tick (lib/system/gap-notice.ts, commands/tick.ts): what it records, when it
// shows, and who may read it. Clocks are set, never waited on.

import { describe, expect, setSystemTime, test } from 'bun:test'
import { mkdir, writeFile, utimes } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gatherActivity } from '../src/commands/activity.ts'
import { gapNoticeRoutes } from '../src/commands/gap-notice-routes.ts'
import { tickAll } from '../src/commands/tick.ts'
import { dismissGap, gapNotice, recordGap, skippedGaps } from '../src/lib/system/gap-notice.ts'
import { gapText, GAP_NOTICE_MS, type GapRecord } from '../src/lib/system/gap-text.ts'
import { mkdtemp } from './tmp'

const at = (h: number, m = 0, day = 2) => new Date(2030, 0, day, h, m, 1)

async function home(schedules: Record<string, string>): Promise<string> {
  const h = await mkdtemp(join(tmpdir(), 'syai-gap-'))
  await mkdir(join(h, 'bots'))
  await mkdir(join(h, 'helperbot', 'schedules'), { recursive: true })
  await writeFile(join(h, 'bots', 'helperbot.env'), `BOT_DIR=${h}/helperbot\nBOT_CMD=claude\nGIT_SYNC=off\nTMUX_SESSION=syai-no-such-helperbot\n`)
  for (const [name, fm] of Object.entries(schedules)) {
    const f = join(h, 'helperbot', 'schedules', `${name}.md`)
    await writeFile(f, `---\n${fm}\n---\nx\n`)
    await utimes(f, new Date(2029, 0, 1), new Date(2029, 0, 1)) // made long before
  }
  return h
}

async function run(h: string, ticks: Date[], bootTime: () => number | null = () => null): Promise<void> {
  const saved = process.env.SEEYOURAI_HOME
  process.env.SEEYOURAI_HOME = h
  try {
    for (const t of ticks) {
      setSystemTime(t)
      await tickAll(h, process.cwd(), async () => {}, undefined, { bootTime })
    }
  } finally {
    setSystemTime()
    if (saved === undefined) delete process.env.SEEYOURAI_HOME
    else process.env.SEEYOURAI_HOME = saved
  }
}

const gaps = (h: string) => skippedGaps(h)

describe('the gap record', () => {
  test('a short gap (20 minutes) makes no record', async () => {
    const h = await home({ hourly: 'cron: "0 * * * *"' })
    await run(h, [at(0, 29), at(0, 49)])
    expect(gapNotice(h, at(0, 50).getTime())).toBeNull()
    expect(gaps(h)).toEqual([])
  })

  test('a long gap with nothing due shows nothing', async () => {
    const h = await home({ nightly: 'cron: "0 3 * * *"' })
    await run(h, [at(0, 29), at(1, 40)])
    expect(gapNotice(h, at(1, 41).getTime())).toBeNull()
    expect(gaps(h)).toEqual([])
  })

  test('skipped and caught-up runs are counted, once per schedule', async () => {
    const h = await home({
      nightly: 'cron: "0 3 * * *"', // caught up
      hourly: 'cron: "0 * * * *"', // 01:00 to 06:00: six runs, one entry
      paused: 'cron: "0 4 * * *"\nenabled: false',
      ended: 'cron: "0 5 * * *"\nends: 2020-01-01',
    })
    await run(h, [at(0, 29), at(6, 40)], () => at(0, 35).getTime())
    const g = gapNotice(h, at(6, 41).getTime())!
    expect(g.cause).toBe('off')
    expect(g.late).toBe(1)
    // (the agent's own heartbeat schedule is provisioned by the tick and counts too)
    expect(g.skipped.filter(r => r.name !== 'heartbeat')).toEqual([{ agent: 'helperbot', name: 'hourly', count: 6, first: new Date(2030, 0, 2, 1, 0).getTime() }])
    expect(g.skipped.map(r => r.name)).not.toContain('paused')
    expect(g.skipped.map(r => r.name)).not.toContain('ended')
    expect(g.skipped.map(r => r.name)).not.toContain('nightly')
    expect(gapText(g)).toStartWith('This computer was off from 12:29 AM to 6:40 AM (6 h). ')
    expect(gapText(g)).toContain('helperbot hourly (6 times)')
    expect(gapText(g)).toEndWith('1 was run late.')
  })

  test('a laptop that sleeps every night says nothing about an hourly schedule, or a nightly one that was caught up', async () => {
    const h = await home({ hourly: 'cron: "0 * * * *"', often: 'repeat: every 2 hours', nightly: 'cron: "0 3 * * *"' })
    await run(h, [at(0, 29), at(6, 40)], () => new Date(2029, 11, 20).getTime())
    expect(gapNotice(h, at(6, 41).getTime())).toBeNull()
    expect(gaps(h)).toEqual([])
  })

  test('asleep for days: a daily run that was missed shows, though its last one was caught up', async () => {
    const h = await home({ nightly: 'cron: "0 3 * * *"' })
    await run(h, [at(0, 29), at(6, 40, 5)]) // 3:00 on the 2nd, 3rd and 4th missed, the 5th caught up
    const g = gapNotice(h, at(6, 41, 5).getTime())!
    expect(g.missed).toBe(3)
    expect(g.late).toBe(1)
    expect(gapText(g)).toContain('helperbot nightly (3 times)')
  })

  test('after a restart, runs that were all caught up still get a line', async () => {
    const h = await home({})
    recordGap(h, { from: at(0, 29).getTime(), to: at(6, 40).getTime(), bootAt: at(0, 32).getTime(), collected: { skipped: [], skippedRuns: 0, skippedNames: 0, late: 2, missed: 0 } })
    expect(gapText(gapNotice(h, at(6, 41).getTime())!)).toBe('This computer was off from 12:29 AM to 6:40 AM (6 h). 2 runs were run late, none skipped.')
  })

  test('a gap across midnight says both days', async () => {
    const h = await home({ hourly: 'cron: "30 * * * *"', once: 'at: 2030-01-02T01:00' })
    await run(h, [new Date(2030, 0, 1, 23, 20), at(14, 40)]) // 1:00 is past the 12 hours a one-time run may be late
    const g = gapNotice(h, at(14, 41).getTime())!
    expect(g.skippedRuns).toBeGreaterThan(5)
    expect(gapText(g)).toContain('Jan 1, 11:20 PM to Jan 2, 2:40 PM (15 h)')
    expect(gapText(g)).toContain('Schedules were not running on this computer')
  })

  test('the cause is "off" only when the OS booted inside the gap', async () => {
    const mk = async (boot: number | null) => {
      const h = await home({ hourly: 'cron: "0 * * * *"', once: 'at: 2030-01-02T01:00' })
      await run(h, [at(0, 29), at(14, 40)], () => boot)
      return gapNotice(h, at(14, 41).getTime())!.cause
    }
    expect(await mk(at(3, 0).getTime())).toBe('off')
    expect(await mk(at(0, 10).getTime())).toBe('not-running') // booted before the last tick: asleep or stopped, not told apart
    expect(await mk(null)).toBe('not-running')
  })

  test('a clock that goes back makes no record', async () => {
    const h = await home({ hourly: 'cron: "0 * * * *"' })
    await run(h, [at(6, 40), at(3, 40)])
    expect(gaps(h)).toEqual([])
  })

  test('two ticks that start together make one record', async () => {
    const h = await home({ hourly: 'cron: "0 * * * *"', once: 'at: 2030-01-02T01:00' })
    await run(h, [at(0, 29)])
    const saved = process.env.SEEYOURAI_HOME
    process.env.SEEYOURAI_HOME = h
    try {
      setSystemTime(at(14, 40))
      await Promise.all([tickAll(h, process.cwd(), async () => {}), tickAll(h, process.cwd(), async () => {})])
    } finally {
      setSystemTime()
      if (saved === undefined) delete process.env.SEEYOURAI_HOME
      else process.env.SEEYOURAI_HOME = saved
    }
    expect(gaps(h)).toHaveLength(1)
    // the same gap recorded again is refused
    const g = gaps(h)[0]!
    expect(recordGap(h, { from: g.from, to: g.to, bootAt: null, collected: { skipped: [], skippedRuns: 0, skippedNames: 0, late: 0, missed: 0 } })).toBeNull()
  })

  test('only the last 20 gaps are kept, and the list names 5 then "and N more"', async () => {
    const h = await mkdtemp(join(tmpdir(), 'syai-gap-cap-'))
    const none = { skipped: [], skippedRuns: 0, skippedNames: 0, late: 0, missed: 1 }
    for (let i = 1; i <= 25; i++) recordGap(h, { from: i * 10_000_000, to: i * 10_000_000 + 3_600_000, bootAt: null, collected: { ...none, skippedRuns: 1 } })
    expect(skippedGaps(h)).toHaveLength(20)
    const runs = Array.from({ length: 5 }, (_, i) => ({ agent: 'helperbot', name: `job${i}`, count: 1, first: at(3, i).getTime() }))
    const g: GapRecord = { id: 1, from: at(0).getTime(), to: at(6).getTime(), cause: 'off', skipped: runs, skippedRuns: 8, skippedNames: 8, late: 0, missed: 8 }
    expect(gapText(g)).toContain('job4 (3:04 AM) and 3 more.')
  })
})

describe('showing it', () => {
  const rec = (h: string, from: number, to: number) =>
    recordGap(h, { from, to, bootAt: null, collected: { skipped: [{ agent: 'helperbot', name: 'brief', count: 1, first: from + 60_000 }], skippedRuns: 1, skippedNames: 1, late: 0, missed: 1 } })!

  test('dismissed stays dismissed, and a newer gap shows again', async () => {
    const h = await mkdtemp(join(tmpdir(), 'syai-gap-dismiss-'))
    const a = rec(h, at(0).getTime(), at(6).getTime())
    expect(gapNotice(h, at(7).getTime())?.id).toBe(a.id)
    dismissGap(h, a.id)
    expect(gapNotice(h, at(7).getTime())).toBeNull()
    expect(gapNotice(h, at(8).getTime())).toBeNull()
    const b = rec(h, at(9).getTime(), at(12).getTime())
    expect(gapNotice(h, at(13).getTime())?.id).toBe(b.id)
  })

  test('only the newest gap shows, and it is gone 24 hours after it ended', async () => {
    const h = await mkdtemp(join(tmpdir(), 'syai-gap-24-'))
    rec(h, at(0).getTime(), at(6).getTime())
    const b = rec(h, at(9).getTime(), at(12).getTime())
    expect(gapNotice(h, b.to + GAP_NOTICE_MS - 60_000)?.id).toBe(b.id)
    expect(gapNotice(h, b.to + GAP_NOTICE_MS + 60_000)).toBeNull()
  })

  test('Activity has one line for it, and none inside an agent\'s own list', async () => {
    const h = await home({})
    const g = rec(h, at(0).getTime(), at(6).getTime())
    const all = await gatherActivity({ seeyouraiHome: h, botsDir: join(h, 'bots'), hasSession: async () => false, now: at(7) })
    expect(all.events.filter(e => e.text.includes('skipped'))).toEqual([{ ts: new Date(g.to).toISOString(), bot: '', kind: 'system', text: gapText(g) }])
    const own = await gatherActivity({ seeyouraiHome: h, botsDir: join(h, 'bots'), hasSession: async () => false, now: at(7), bot: 'helperbot' })
    expect(own.events.some(e => e.text.includes('skipped'))).toBe(false)
  })
})

describe('who may read it', () => {
  const ask = (ctx: object, h: string, path = '/api/gap-notice', init?: RequestInit) =>
    gapNoticeRoutes(new Request(`http://localhost:4000${path}`, init), new URL(`http://localhost:4000${path}`), ctx, { seeyouraiHome: h, now: () => at(7).getTime() })

  test('this computer, full access only', async () => {
    const h = await mkdtemp(join(tmpdir(), 'syai-gap-route-'))
    recordGap(h, { from: at(0).getTime(), to: at(6).getTime(), bootAt: null, collected: { skipped: [{ agent: 'helperbot', name: 'brief', count: 1, first: at(3).getTime() }], skippedRuns: 1, skippedNames: 1, late: 0, missed: 1 } })
    const ok = await ask({ via: 'loopback', access: 'full' }, h)
    expect(ok!.status).toBe(200)
    expect(((await ok!.json()) as { notice: GapRecord }).notice.skippedRuns).toBe(1)
    expect((await ask({ via: 'host', access: 'full' }, h))!.status).toBe(403) // another computer
    expect((await ask({ via: 'session', scope: 'member', person: { id: 'p', agents: [] } }, h))!.status).toBe(403)
    expect((await ask({ via: 'loopback', access: 'limited' as never }, h))!.status).toBe(403)
    expect(await ask({}, h, '/api/other')).toBeNull()
  })
})
