// The minute tick when a tick runs long: launchd skips the next firing while one runs, cron starts a
// second one. No schedule may fire twice or be lost, and one agent's slow save (commit and push) must
// not hold the other agents' schedules. Clocks are set, never waited on.

import { describe, expect, setSystemTime, test } from 'bun:test'
import { chmod, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { tickAll } from '../src/commands/tick.ts'
import { minutesToFire, tickLockPath } from '../src/clock/minutes.ts'
import { pushQuiet } from '../src/lib/core/git.ts'
import { tryMachineLock } from '../src/lib/core/machine-lock.ts'
import type { BotContext } from '../src/agents/config.ts'
import { mkdtemp } from './tmp'

const at = (m: number, s = 1) => new Date(2030, 0, 1, 12, m, s)

/** Agents with a schedule for each of the minutes 12:00 to 12:04 (`<agent>-<minute>`). */
async function home(names: string[]): Promise<string> {
  const h = await mkdtemp(join(tmpdir(), 'syai-tick-overlap-'))
  await mkdir(join(h, 'bots'))
  for (const n of names) {
    await mkdir(join(h, n, 'schedules'), { recursive: true })
    await writeFile(join(h, 'bots', `${n}.env`), `BOT_DIR=${h}/${n}\nBOT_CMD=claude\nGIT_SYNC=off\nTMUX_SESSION=syai-no-such-${n}\n`)
    for (const m of [0, 1, 2, 3, 4]) await writeFile(join(h, n, 'schedules', `${n}-${m}.md`), `---\ncron: "${m} 12 * * *"\n---\nx\n`)
  }
  return h
}

async function withHome<T>(h: string, fn: () => Promise<T>): Promise<T> {
  const saved = process.env.SEEYOURAI_HOME
  process.env.SEEYOURAI_HOME = h
  try {
    return await fn()
  } finally {
    setSystemTime()
    if (saved === undefined) delete process.env.SEEYOURAI_HOME
    else process.env.SEEYOURAI_HOME = saved
  }
}

function firings() {
  const fired: string[] = []
  const log = async (m: string) => void (m.startsWith('firing: ') && fired.push(m.split(' ')[1]!))
  return { fired, log, take: () => fired.splice(0).sort() }
}

describe('minutesToFire', () => {
  const t = (m: number) => at(m, 0).getTime()
  test('the first tick fires its own minute', () => {
    expect(minutesToFire(null, at(0)).map(d => d.getMinutes())).toEqual([0])
  })
  test('the minute after the last one: only it', () => {
    expect(minutesToFire(t(0), at(1)).map(d => d.getMinutes())).toEqual([1])
  })
  test('a minute already fired is not fired again', () => {
    expect(minutesToFire(t(3), at(3, 50))).toEqual([])
  })
  test('minutes skipped since the last tick are caught up, oldest first, the last at the real time', () => {
    const got = minutesToFire(t(0), at(4, 7))
    expect(got.map(d => d.getMinutes())).toEqual([1, 2, 3, 4])
    expect(got.at(-1)!.getTime()).toBe(at(4, 7).getTime())
  })
  test('no further back than the catch-up limit', () => {
    expect(minutesToFire(t(0), at(30), 3).map(d => d.getMinutes())).toEqual([28, 29, 30])
  })
  test('a clock that went back a long way starts over at the current minute', () => {
    expect(minutesToFire(t(30), at(2)).map(d => d.getMinutes())).toEqual([2])
  })
  test('a late tick, a minute or two behind the minute already fired, fires nothing', () => {
    expect(minutesToFire(t(5), at(4, 59))).toEqual([])
    expect(minutesToFire(t(10), at(2))).toEqual([])
  })
})

describe('tickAll when ticks run long or overlap', () => {
  test('a second tick in the same minute fires nothing twice', async () => {
    const h = await home(['a'])
    const f = firings()
    await withHome(h, async () => {
      setSystemTime(at(0, 1))
      await tickAll(h, process.cwd(), f.log)
      setSystemTime(at(0, 40))
      await tickAll(h, process.cwd(), f.log)
    })
    expect(f.take()).toEqual(['a-0'])
  })

  test('the daemon and the background job tick the same minute at once: each schedule fires once', async () => {
    const h = await home(['a', 'b'])
    const f = firings()
    await withHome(h, async () => {
      setSystemTime(at(0, 1))
      await Promise.all([tickAll(h, process.cwd(), f.log), tickAll(h, process.cwd(), f.log)])
    })
    expect(f.take()).toEqual(['a-0', 'b-0'])
  })

  test('a minute launchd skipped (the tick before ran long) is fired late, not lost', async () => {
    const h = await home(['a'])
    const f = firings()
    await withHome(h, async () => {
      setSystemTime(at(0, 1))
      await tickAll(h, process.cwd(), f.log)
      expect(f.take()).toEqual(['a-0'])
      setSystemTime(at(2, 1)) // 12:01 never ticked
      await tickAll(h, process.cwd(), f.log)
    })
    expect(f.take()).toEqual(['a-1', 'a-2'])
  })

  test("one agent's slow save comes after every agent's schedules", async () => {
    const h = await home(['a', 'b'])
    const f = firings()
    let firedBeforeSaveOfA: string[] | null = null
    await withHome(h, async () => {
      setSystemTime(at(0, 1))
      await tickAll(h, process.cwd(), f.log, async ctx => {
        if (ctx.botName === 'a') firedBeforeSaveOfA = [...f.fired].sort()
      })
    })
    expect(firedBeforeSaveOfA as string[] | null).toEqual(['a-0', 'b-0'])
  })

  test('a tick that starts while the last one is still saving fires its own minute, and does not save the same agent at once', async () => {
    const h = await home(['a', 'b'])
    const f = firings()
    const saving: string[] = []
    let finishA!: () => void
    const slowA = new Promise<void>(r => (finishA = r))
    let reachedA!: () => void
    const atA = new Promise<void>(r => (reachedA = r))
    await withHome(h, async () => {
      setSystemTime(at(0, 1))
      const first = tickAll(h, process.cwd(), f.log, async ctx => {
        saving.push(`1:${ctx.botName}`)
        if (ctx.botName === 'a') {
          reachedA()
          await slowA
        }
      })
      // Let the first tick reach a's save, where it hangs.
      await Promise.race([atA, first])
      expect(saving).toContain('1:a')
      expect(f.take()).toEqual(['a-0', 'b-0'])

      setSystemTime(at(1, 1)) // cron starts the next tick: the first is still pushing a
      await tickAll(h, process.cwd(), f.log, async ctx => void saving.push(`2:${ctx.botName}`))
      expect(f.take()).toEqual(['a-1', 'b-1'])
      expect(saving.filter(s => s.endsWith(':a'))).toEqual(['1:a']) // not saved twice at once
      finishA()
      await first
    })
  })

  test('a tick that is still firing schedules keeps the next one off them; the minute is caught up after', async () => {
    const h = await home(['a'])
    const f = firings()
    await withHome(h, async () => {
      setSystemTime(at(0, 1))
      await tickAll(h, process.cwd(), f.log)
      expect(f.take()).toEqual(['a-0'])
      const release = tryMachineLock(tickLockPath(h))! // as if another tick were busy firing
      expect(release).not.toBeNull()
      setSystemTime(at(1, 1))
      await tickAll(h, process.cwd(), f.log)
      expect(f.take()).toEqual([])
      release()
      setSystemTime(at(2, 1))
      await tickAll(h, process.cwd(), f.log)
      expect(f.take()).toEqual(['a-1', 'a-2'])
    })
  })

  test('a tick that crashed holding the lock does not stop later ticks', async () => {
    const h = await home(['a'])
    const f = firings()
    const lock = tickLockPath(h)
    const lib = join(import.meta.dir, '..', 'src', 'lib', 'core', 'machine-lock.ts')
    // A process takes the tick lock and dies without letting go of it.
    const child = Bun.spawnSync(['bun', '-e', `const { tryMachineLock } = await import(${JSON.stringify(lib)}); if (!tryMachineLock(${JSON.stringify(lock)})) process.exit(3); process.exit(0)`])
    expect(child.exitCode).toBe(0)
    await withHome(h, async () => {
      setSystemTime(at(0, 1))
      await tickAll(h, process.cwd(), f.log)
    })
    expect(f.take()).toEqual(['a-0'])
  })

  test('a tick stuck on the schedules for longer than the catch-up limit is reported', async () => {
    const h = await home(['a'])
    const f = firings()
    await withHome(h, async () => {
      setSystemTime(at(0, 1))
      await tickAll(h, process.cwd(), f.log)
      const release = tryMachineLock(tickLockPath(h))!
      try {
        setSystemTime(at(5, 1))
        await tickAll(h, process.cwd(), f.log) // within the limit: quiet
        setSystemTime(new Date(2030, 0, 1, 12, 20, 1))
        await expect(tickAll(h, process.cwd(), f.log)).rejects.toThrow(/still firing schedules/)
      } finally {
        release()
      }
    })
  })

  test('agents that share a repo are saved one after another, others alongside', async () => {
    const h = await home(['a', 'b', 'c'])
    const repo = (name: string) => (name === 'c' ? 'repo-2' : 'repo-1')
    // Whatever minute it is (the saves start at another agent each minute): every agent once, one repo's
    // agents never at the same time, two repos at once.
    for (const m of [0, 1]) {
      const order: string[] = []
      const openIn = new Map<string, number>()
      let open = 0
      let most = 0
      let mostInOneRepo = 0
      await withHome(h, async () => {
        setSystemTime(at(m, 1))
        await tickAll(h, process.cwd(), async () => {}, async (ctx: BotContext) => {
          const r = repo(ctx.botName)
          open++
          openIn.set(r, (openIn.get(r) ?? 0) + 1)
          most = Math.max(most, open)
          mostInOneRepo = Math.max(mostInOneRepo, openIn.get(r)!)
          order.push(ctx.botName)
          await new Promise(res => setImmediate(res))
          await new Promise(res => setImmediate(res))
          openIn.set(r, openIn.get(r)! - 1)
          open--
        }, { syncKey: async ctx => repo(ctx.botName) })
      })
      expect([...order].sort()).toEqual(['a', 'b', 'c'])
      expect(mostInOneRepo).toBe(1)
      expect(most).toBe(2)
    }
  })
})

describe('a save whose network hangs', () => {
  test('the saves start at another agent each minute, so running out of time never skips the same ones', async () => {
    const h = await home(['a', 'b', 'c'])
    const seen = new Set<string>()
    await withHome(h, async () => {
      for (const m of [0, 1, 2]) {
        setSystemTime(at(m, 1))
        let t = at(m, 1).getTime()
        const saved: string[] = []
        // One repo, and the first save uses up all the time.
        await tickAll(h, process.cwd(), async () => {}, async ctx => { saved.push(ctx.botName); t += 60_000 }, { now: () => t, syncKey: async () => 'one-repo' })
        expect(saved).toHaveLength(1)
        seen.add(saved[0]!)
      }
    })
    expect([...seen].sort()).toEqual(['a', 'b', 'c'])
  })

  test('when the lock and the fired minute cannot be written, each tick still fires its own minute, once, and saves', async () => {
    const h = await home(['a'])
    await writeFile(join(h, '.watchdog'), 'a file where the folder should be')
    const f = firings()
    const saved: string[] = []
    await withHome(h, async () => {
      for (const m of [0, 1]) {
        setSystemTime(at(m, 1))
        await tickAll(h, process.cwd(), f.log, async ctx => void saved.push(ctx.botName))
        expect(f.take()).toEqual([`a-${m}`])
      }
    })
    expect(saved).toEqual(['a', 'a'])
  })

  test('when only the fired minute cannot be written, old minutes are not fired again on every tick', async () => {
    const h = await home(['a'])
    const f = firings()
    await withHome(h, async () => {
      setSystemTime(at(0, 1))
      await tickAll(h, process.cwd(), f.log)
      f.take()
      await chmod(join(h, '.watchdog', 'tick-minute'), 0o400)
      for (const m of [2, 3]) {
        setSystemTime(at(m, 1))
        await tickAll(h, process.cwd(), f.log)
        expect(f.take()).toEqual([`a-${m}`])
      }
    })
  })

  test('a push that hangs is given up after its time limit, not waited on', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'syai-push-hang-'))
    const run = (args: string[]) => Bun.spawnSync(['git', '-C', dir, ...args]).exitCode
    expect(run(['init', '-q', '-b', 'main'])).toBe(0)
    expect(run(['-c', 'user.email=helperbot@example.com', '-c', 'user.name=helperbot', 'commit', '-q', '--allow-empty', '-m', 'x'])).toBe(0)
    expect(run(['remote', 'add', 'origin', 'demo-host:brain.git'])).toBe(0)
    const saved = process.env.GIT_SSH_COMMAND
    process.env.GIT_SSH_COMMAND = 'sleep 30 #' // a remote that never answers
    try {
      const started = performance.now()
      expect(await pushQuiet(dir, 'origin', 'main', 300)).toBe(false)
      expect(performance.now() - started).toBeLessThan(10_000)
    } finally {
      if (saved === undefined) delete process.env.GIT_SSH_COMMAND
      else process.env.GIT_SSH_COMMAND = saved
    }
  })
})
