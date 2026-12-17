import { test, expect, describe, setSystemTime } from 'bun:test'
import { mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cronMatches } from '../src/lib/bot/cron.ts'
import { tickAll } from '../src/commands/tick.ts'
import { parseCronFrontmatter } from '../src/lib/bot/schedule-file.ts'
import { mkdtemp } from './tmp'

describe('cronMatches edge cases', () => {
  test('wildcard everything matches any minute', () => {
    expect(cronMatches('* * * * *', new Date(2026, 0, 1, 3, 17))).toBe(true)
  })

  test('step values (*/15)', () => {
    const d = new Date(2026, 0, 1, 3, 30)
    expect(cronMatches('*/15 * * * *', d)).toBe(true)
    expect(cronMatches('*/15 * * * *', new Date(2026, 0, 1, 3, 31))).toBe(false)
  })

  test('list values (1,2,3)', () => {
    expect(cronMatches('1,2,3 * * * *', new Date(2026, 0, 1, 0, 2))).toBe(true)
    expect(cronMatches('1,2,3 * * * *', new Date(2026, 0, 1, 0, 4))).toBe(false)
  })

  test('range values (0-30/10)', () => {
    expect(cronMatches('0-30/10 * * * *', new Date(2026, 0, 1, 0, 20))).toBe(true)
    expect(cronMatches('0-30/10 * * * *', new Date(2026, 0, 1, 0, 25))).toBe(false)
  })

  test('day-of-week 7 aliases to Sunday (0)', () => {
    // 2026-01-04 is a Sunday.
    const sunday = new Date(2026, 0, 4, 6, 0)
    expect(cronMatches('0 6 * 1 7', sunday)).toBe(true)
    expect(cronMatches('0 6 * 1 0', sunday)).toBe(true)
  })

  test('DOM and DOW both restricted: matches on EITHER (standard cron OR semantics)', () => {
    // 2026-01-15 is a Thursday (dow=4). DOM restricted to 15th (matches),
    // DOW restricted to Monday (1, does not match) -> still true via DOM.
    const d = new Date(2026, 0, 15, 9, 0)
    expect(cronMatches('0 9 15 * 1', d)).toBe(true)
    // Neither DOM(20) nor DOW(1/Monday) matches -> false.
    expect(cronMatches('0 9 20 * 1', d)).toBe(false)
  })

  test('malformed expression (wrong field count) never matches', () => {
    expect(cronMatches('* * * *', new Date())).toBe(false)
    expect(cronMatches('* * * * * *', new Date())).toBe(false)
  })

  test('month field restricts correctly', () => {
    expect(cronMatches('0 0 1 6 *', new Date(2026, 5, 1, 0, 0))).toBe(true)
    expect(cronMatches('0 0 1 6 *', new Date(2026, 6, 1, 0, 0))).toBe(false)
  })
})

describe('parseCronFrontmatter', () => {
  test('unquoted cron value', () => {
    const text = ['---', 'name: morning-ping', 'cron: 0 7 * * *', '---', 'body here'].join('\n')
    expect(parseCronFrontmatter(text)).toBe('0 7 * * *')
  })

  test('double-quoted cron value', () => {
    const text = ['---', 'cron: "0 7 * * *"', '---', 'body'].join('\n')
    expect(parseCronFrontmatter(text)).toBe('0 7 * * *')
  })

  test('single-quoted cron value', () => {
    const text = ["---", "cron: '*/5 * * * *'", '---', 'body'].join('\n')
    expect(parseCronFrontmatter(text)).toBe('*/5 * * * *')
  })

  test('no frontmatter -> null', () => {
    expect(parseCronFrontmatter('just a plain markdown file\nno frontmatter here')).toBeNull()
  })

  test('frontmatter present but no cron field -> null', () => {
    const text = ['---', 'name: no-cron-here', '---', 'body'].join('\n')
    expect(parseCronFrontmatter(text)).toBeNull()
  })

  test('cron field outside the first frontmatter block is ignored', () => {
    const text = ['---', 'name: x', '---', 'cron: 0 7 * * *', 'body text'].join('\n')
    expect(parseCronFrontmatter(text)).toBeNull()
  })

  test('only the first cron: line in the block is used', () => {
    const text = ['---', 'cron: 0 7 * * *', 'cron: 0 8 * * *', '---', 'body'].join('\n')
    expect(parseCronFrontmatter(text)).toBe('0 7 * * *')
  })
})

describe('tickAll', () => {
  async function bots(names: string[]) {
    const home = await mkdtemp(join(tmpdir(), 'syai-tick-'))
    await mkdir(join(home, 'bots'))
    for (const n of names) {
      await mkdir(join(home, n, 'schedules'), { recursive: true })
      await writeFile(join(home, 'bots', `${n}.env`), `BOT_DIR=${home}/${n}\nBOT_CMD=claude\nTMUX_SESSION=syai-no-such-${n}\nHEARTBEAT=off\n`)
      for (const m of [0, 1, 2]) await writeFile(join(home, n, 'schedules', `${n}-${m}.md`), `---\ncron: "${m} 12 * * *"\n---\nx\n`)
    }
    return home
  }
  const at = (m: number, s: number) => new Date(2030, 0, 1, 12, m, s)

  test('a schedule that fails is logged, and costs no other one', async () => {
    const home = await bots(['a'])
    await writeFile(join(home, 'a', 'schedules', 'z.md'), '---\ncron: "0 12 * * *"\n---\nx\n')
    const saved = process.env.SEEYOURAI_HOME
    process.env.SEEYOURAI_HOME = home
    const logged: string[] = []
    setSystemTime(at(0, 1))
    try {
      await tickAll(home, process.cwd(), async m => {
        if (m.includes("skipping a-0")) throw new Error('boom')
        logged.push(m)
      })
      expect(logged.filter(m => m.includes('FAILED'))).toEqual(['schedule a-0 FAILED: boom'])
      expect(logged.some(m => m.includes('skipping z'))).toBe(true)
    } finally {
      setSystemTime()
      if (saved === undefined) delete process.env.SEEYOURAI_HOME
      else process.env.SEEYOURAI_HOME = saved
      await rm(home, { recursive: true, force: true })
    }
  })

  test('a slow bot neither costs a later one its schedules nor fires any twice', async () => {
    const home = await bots(['a', 'b'])
    const saved = process.env.SEEYOURAI_HOME
    process.env.SEEYOURAI_HOME = home
    const fired: string[] = []
    const log = async (m: string) => void (m.startsWith('firing: ') && fired.push(m.split(' ')[1]!))
    const tick = async (m: number, slow: string, until: Date) => {
      setSystemTime(at(m, 1))
      await tickAll(home, process.cwd(), log, async ctx => { if (ctx.botName === slow) setSystemTime(until) })
      return fired.splice(0).sort()
    }
    try {
      // Whether the slow one comes first or last, and whatever it crosses.
      expect(await tick(0, 'a', at(1, 10))).toEqual(['a-0', 'b-0'])
      expect(await tick(1, 'b', at(2, 30))).toEqual(['a-1', 'b-1'])
      expect(await tick(2, 'a', at(5, 0))).toEqual(['a-2', 'b-2'])
      expect(await tick(3, '', at(3, 0))).toEqual([])
    } finally {
      setSystemTime()
      if (saved === undefined) delete process.env.SEEYOURAI_HOME
      else process.env.SEEYOURAI_HOME = saved
      await rm(home, { recursive: true, force: true })
    }
  })
})
