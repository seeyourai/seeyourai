// Inject delivery to a bot that answers by its final text: one message per turn, and
// the schedules that wait for it (the sandbox: inject-sandbox.ts).
import { expect } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { runSchedule, runWaitingSchedules } from '../src/commands/run-schedule.ts'
import { tickAll } from '../src/commands/tick.ts'
import { capturePane } from '../src/lib/system/tmux.ts'
import { noteRunning } from '../src/lib/bot/provider.ts'
import { giveUpTurn, openTurn, readDropped, readOpenTurn } from '../src/lib/claude/turn.ts'
import { pasteMayStillCome } from '../src/commands/inject.ts'
import { useInjectSandbox, ROOT, home, f, until, declare, TEXT, turns, answers, at, context, upText } from './inject-sandbox.ts'
// Skipped, with the reason, where this computer cannot do it (a job's sandbox): tests/helpers/capabilities.ts.
const { test, describe } = needs('listen', 'tmux')

useInjectSandbox()

describe('a bot that answers by its final text', () => {
  test('gets one message per turn: several threads at once, each its own answer, oldest first', async () => {
    writeFileSync(f('turn-ms'), '700 100') // the first holds the others up; the rest need not
    await upText()
    at('1', 'a1', 1)
    await until(() => turns().length === 1, 'the first turn')
    at('2', 'a2', 2); at('3', 'a3', 4)
    at('p', 'b1', 3, 'other'); at('q', 'b2', 5, 'other')
    await until(() => answers().length === 3 && answers('other').length === 2, 'the answers', 30000)
    expect(turns()).toEqual([['a1'], ['a2'], ['b1'], ['a3'], ['b2']])
    expect(answers()).toEqual(['answer to a1', 'answer to a2', 'answer to a3'])
    expect(answers('other')).toEqual(['answer to b1', 'answer to b2'])
    await until(async () => !existsSync(join(home, 'providers/pip/turn.json')), 'the end of the last turn')
  }, 60000)

  test('a schedule between two messages waits as well, and its text stays in the session', async () => {
    writeFileSync(f('turn-ms'), '1500 50') // only the first one is waited for
    await upText()
    const ctx = await context()
    writeFileSync(join(home, 'bot/schedules/ping.md'), '---\nname: ping\ncron: "0 0 * * *"\n---\nDo the thing.\n')
    const logged: string[] = []
    const log = async (m: string) => void logged.push(m)
    at('1', 'a1', 1)
    await until(() => turns().length === 1, 'the first turn')
    await runSchedule(ctx, 'ping', log)
    await runSchedule(ctx, 'ping', log) // due again meanwhile: still one
    await runWaitingSchedules(ctx, log)
    expect([turns().length, logged.filter(l => l.includes('waits: it is still working')).length, logged.filter(l => l.includes('skipped: the last one was still pending')).length]).toEqual([1, 1, 1])
    await until(() => answers().length === 1 && !existsSync(join(home, 'providers/pip/turn.json')), 'the first answer')
    await runWaitingSchedules(ctx, log)
    expect(logged.at(-1)).toBe('schedule ping delivered after a wait')
    at('2', 'a2', 2)
    await until(() => answers().length === 2, 'the second answer')
    expect(turns()).toEqual([['a1'], ['[scheduled-tick'], ['a2']])
    expect(answers()).toEqual(['answer to a1', 'answer to a2'])
    await runWaitingSchedules(ctx, log)
    expect(turns().length).toBe(3)
  }, 60000)

  test('each tick looks at the schedules that wait', async () => {
    declare(TEXT())
    mkdirSync(join(home, 'providers/pip/waiting'), { recursive: true })
    const waiting = join(home, 'providers/pip/waiting/ping')
    writeFileSync(waiting, String(Date.now() - 61 * 60_000))
    const saved = process.env.SEEYOURAI_HOME
    process.env.SEEYOURAI_HOME = home
    const logged: string[] = []
    try {
      await tickAll(home, ROOT, async m => void logged.push(m))
    } finally {
      if (saved === undefined) delete process.env.SEEYOURAI_HOME
      else process.env.SEEYOURAI_HOME = saved
    }
    // Dropped once, and the owner is told (the operator alert, logged here as it has no channel).
    const ping = logged.filter(l => l.includes('ping'))
    expect([ping.filter(l => l.startsWith('schedule ping NOT delivered')).length, ping.filter(l => l.startsWith('ops-alert')).length, ping.length, existsSync(waiting)]).toEqual([1, 1, 2, false])
  }, 20000)

  test('a launch forgets what the last session was typed and what is open, but not which turns no hook ended', async () => {
    declare(TEXT())
    const ctx = await context()
    const dir = join(home, 'providers/pip')
    openTurn(dir, { web: { id: 'a1', thread: 'main' } })
    giveUpTurn(dir, readOpenTurn(dir)!)
    openTurn(dir, { key: 'x' })
    writeFileSync(join(dir, 'inject.json'), JSON.stringify({ text: 'old', at: Date.now() }))
    noteRunning(ctx)
    expect([readOpenTurn(dir), readDropped(dir)?.web, pasteMayStillCome(dir), existsSync(join(dir, 'inject.json'))]).toEqual([null, [{ id: 'a1', thread: 'main' }], false, false])
    openTurn(dir, { web: { id: 'b1', thread: 'other' }, transcript: '/t' })
    noteRunning(ctx)
    expect([readOpenTurn(dir), readDropped(dir)]).toEqual([null, { web: [{ id: 'a1', thread: 'main' }, { id: 'b1', thread: 'other' }], transcript: '/t' }])
    noteRunning({ ...ctx, provider: undefined }) // Claude again: no hook reads it
    expect(readDropped(dir)).toBeNull()
  })

  test('a waiting schedule stays while the session is not running', async () => {
    declare(TEXT())
    const ctx = await context()
    writeFileSync(join(home, 'bot/schedules/ping.md'), '---\nname: ping\ncron: "0 0 * * *"\n---\nDo the thing.\n')
    mkdirSync(join(home, 'providers/pip/waiting'), { recursive: true })
    const waiting = join(home, 'providers/pip/waiting/ping')
    writeFileSync(waiting, String(Date.now() - 60_000))
    const logged: string[] = []
    await runWaitingSchedules(ctx, async m => void logged.push(m))
    expect([logged, existsSync(waiting)]).toEqual([[], true])
    await upText()
    await until(async () => ((await capturePane('pip')) ?? '').includes('for shortcuts'), 'the box')
    await runWaitingSchedules(ctx, async m => void logged.push(m))
    expect([logged, existsSync(waiting), turns()]).toEqual([['schedule ping delivered after a wait'], false, [['[scheduled-tick']]])
  }, 30000)

  test('a waiting schedule that fails is logged, and holds up none behind it', async () => {
    declare(TEXT())
    const ctx = await context()
    const dir = join(home, 'providers/pip/waiting')
    mkdirSync(join(dir, 'odd'), { recursive: true }) // cannot be read
    for (const [name, min] of [['a', 63], ['b', 62], ['c', 61]] as const) writeFileSync(join(dir, name), String(Date.now() - min * 60_000))
    const logged: string[] = []
    await runWaitingSchedules(ctx, async m => {
      if (m.startsWith('schedule b')) throw new Error('boom')
      logged.push(m.split(':').slice(0, 2).join(':'))
    }, Date.now(), undefined, async () => true)
    const late = (n: string) => `schedule ${n} NOT delivered: the agent was busy, not running, or not at its input box, for an hour`
    expect(logged).toEqual([late('odd'), expect.stringContaining('waiting schedule odd failed'), late('a'), 'waiting schedule b failed: boom', late('c')])
    expect(['a', 'b', 'c'].map(n => existsSync(join(dir, n)))).toEqual([false, true, false])
  })

  test('a schedule that could not go in for an hour is dropped, and logged', async () => {
    declare(TEXT())
    const ctx = await context()
    mkdirSync(join(home, 'providers/pip/waiting'), { recursive: true })
    writeFileSync(join(home, 'providers/pip/waiting/ping'), String(Date.now() - 61 * 60_000))
    const logged: string[] = []
    const told: string[] = []
    await runWaitingSchedules(ctx, async m => void logged.push(m), Date.now(), undefined, async m => void told.push(m))
    expect([logged, existsSync(join(home, 'providers/pip/waiting/ping'))]).toEqual([['schedule ping NOT delivered: the agent was busy, not running, or not at its input box, for an hour'], false])
    expect(told).toEqual([expect.stringContaining('schedule ping NOT delivered')])
  })
})
