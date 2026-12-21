// After a long gap with no tick (sleep, an outage), a daily-or-slower schedule is caught up once; an hourly one is not
// replayed. Clocks are set, never waited on.

import { describe, expect, setSystemTime, test } from 'bun:test'
import { mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { tickAll } from '../src/commands/tick.ts'
import { catchUpSlot } from '../src/schedules/fire.ts'
import { mkdtemp } from './tmp'

const at = (h: number, m = 0, s = 1) => new Date(2030, 0, 2, h, m, s)

async function home(schedules: Record<string, string>): Promise<string> {
  const h = await mkdtemp(join(tmpdir(), 'syai-tick-catchup-'))
  await mkdir(join(h, 'bots'))
  await mkdir(join(h, 'helperbot', 'schedules'), { recursive: true })
  await writeFile(join(h, 'bots', 'helperbot.env'), `BOT_DIR=${h}/helperbot\nBOT_CMD=claude\nGIT_SYNC=off\nTMUX_SESSION=syai-no-such-helperbot\n`)
  for (const [name, fm] of Object.entries(schedules)) await writeFile(join(h, 'helperbot', 'schedules', `${name}.md`), `---\n${fm}\n---\nx\n`)
  return h
}

async function run(h: string, ticks: Date[]): Promise<string[]> {
  const saved = process.env.SEEYOURAI_HOME
  process.env.SEEYOURAI_HOME = h
  const lines: string[] = []
  try {
    for (const t of ticks) {
      setSystemTime(t)
      await tickAll(h, process.cwd(), async m => void lines.push(m))
    }
  } finally {
    setSystemTime()
    if (saved === undefined) delete process.env.SEEYOURAI_HOME
    else process.env.SEEYOURAI_HOME = saved
  }
  return lines
}

const fired = (lines: string[]) => lines.filter(l => l.startsWith('firing: ')).map(l => l.split(' ')[1]!)

describe('catch-up after a long gap', () => {
  test('a 6h gap catches up a daily 03:00 once, and a second tick does not fire it again', async () => {
    const h = await home({ nightly: 'cron: "0 3 * * *"' })
    const lines = await run(h, [at(0, 29), at(6, 40), at(6, 41)])
    expect(fired(lines)).toEqual(['nightly'])
    expect(lines.some(l => l.includes('caught up nightly (missed 03:00 during a 6.2h gap)'))).toBe(true)
  })

  test('an hourly schedule is not replayed after the gap', async () => {
    const h = await home({ hourly: 'cron: "0 * * * *"' })
    const lines = await run(h, [at(0, 29), at(6, 40)])
    expect(fired(lines)).toEqual([])
  })

  test('a slot older than 12 hours is not caught up', async () => {
    const h = await home({ nightly: 'cron: "0 3 * * *"' })
    const lines = await run(h, [at(0, 29), at(16, 40)])
    expect(fired(lines)).toEqual([])
  })

  test('a paused schedule is not caught up', async () => {
    const h = await home({ nightly: 'cron: "0 3 * * *"\nenabled: false' })
    const lines = await run(h, [at(0, 29), at(6, 40)])
    expect(fired(lines)).toEqual([])
  })

  test('a schedule that fired after the missed slot is left alone', async () => {
    const h = await home({ nightly: 'cron: "0 3 * * *"' })
    const lines = await run(h, [at(0, 29), at(3, 0), at(6, 40)])
    expect(fired(lines)).toEqual(['nightly'])
  })
})

describe('catchUpSlot', () => {
  test('daily and weekly give the most recent slot; more than daily gives none', () => {
    const now = at(6, 40)
    const gap = at(0, 29).getTime()
    expect(catchUpSlot('0 3 * * *', now, gap)?.getHours()).toBe(3)
    expect(catchUpSlot('0 3 * * 3', now, gap)?.getHours()).toBe(3) // 2030-01-02 is a Wednesday
    expect(catchUpSlot('0 * * * *', now, gap)).toBeNull()
    expect(catchUpSlot('*/15 * * * *', now, gap)).toBeNull()
    expect(catchUpSlot('0 3,15 * * *', now, gap)).toBeNull()
  })
})
