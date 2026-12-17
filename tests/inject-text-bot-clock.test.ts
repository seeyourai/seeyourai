// Inject delivery to a bot that answers by its final text: when an open turn counts as
// over, by which clock (the sandbox: inject-sandbox.ts).
import { expect } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import { existsSync, mkdirSync, rmSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { uptime } from 'node:os'
import { join } from 'node:path'
import { idleClear } from '../src/commands/idle-clear.ts'
import { noteRunning } from '../src/lib/bot/provider.ts'
import { endTurn, giveUpTurn, hash, openTurn, readOpenTurn, turnSeemsOver } from '../src/lib/claude/turn.ts'
import { pastedSince, pasteMayStillCome } from '../src/commands/inject.ts'
import { useInjectSandbox, home, f, read, submitted, until, declare, up, TEXT, turns, answers, at, context, upText, seems } from './inject-sandbox.ts'
// Skipped, with the reason, where this computer cannot do it (a job's sandbox): tests/helpers/capabilities.ts.
const { test, describe } = needs('listen', 'tmux')

useInjectSandbox()

describe('a bot that answers by its final text', () => {
  test('is not sent /clear in the middle of a turn', async () => {
    writeFileSync(f('turn-ms'), '4000')
    writeFileSync(f('plain'), '')
    await upText()
    declare([...TEXT(), 'IDLE_CLEAR_MINUTES=1'])
    const ctx = await context()
    await idleClear(ctx, async () => {}) // starts its clock
    at('1', 'a1', 1)
    await until(() => turns().length === 1, 'the turn')
    expect(await idleClear(ctx, async () => {}, Date.now() + 120_000)).toEqual({ clear: false, reason: 'busy' }) // the turn hooks say a turn is open
    await until(() => answers().length === 1 && !existsSync(join(home, 'providers/pip/turn.json')), 'the answer')
    const notes = join(home, 'providers/pip/inject.json')
    const before = read(notes)
    writeFileSync(notes, JSON.stringify({ text: 'x', at: Date.now() })) // a paste that may still land
    expect(await idleClear(ctx, async () => {}, Date.now() + 180_000)).toEqual({ clear: false, reason: 'blocked' })
    writeFileSync(notes, before)
    expect(await idleClear(ctx, async () => {}, Date.now() + 240_000)).toEqual({ clear: true, reason: 'idle', action: 'clear' })
  }, 60000)

  test('while one with a reply tool alone still gets them as they come', async () => {
    await up()
    expect(read(join(home, 'providers/pip/running'))).toBe('ollama tiny\n')
    openTurn(join(home, 'providers/pip'), {})
    at('1', 'a1', 1); at('2', 'a2', 2)
    await until(() => submitted().length === 2, 'both')
  }, 40000)

  test('a turn the screen shows running is not ended by the clock, unless that screen is frozen', () => {
    const dir = join(home, 'providers/pip')
    openTurn(dir, {})
    const t = readOpenTurn(dir)!
    const min = 60_000
    for (const busy of ['x\n  ⏸ manual mode on · esc to interrupt', '\x1b[31m✻\x1b[39m Working… (3s)\n  ? for shortcuts', '✢ Baking… (2h 3m 4s · ↓ 1.2k tokens)']) {
      expect([busy, seems(dir, t, busy, t.at + 16 * min)]).toEqual([busy, false])
      expect(seems(dir, t, busy, t.at + 17 * min)).toBe(false) // the same for a while
      expect(seems(dir, t, `${busy} `, t.at + 18 * min)).toBe(false) // and moving
      expect(seems(dir, t, `${busy} `, t.at + 300 * min)).toBe(false) // unseen, or asleep
    }
    const frozen = 'the model wrote: esc to interrupt'
    for (let i = 400; i < 415; i++) expect(seems(dir, t, frozen, t.at + i * min)).toBe(false)
    writeFileSync(join(dir, 't'), '') // its transcript moves
    utimesSync(join(dir, 't'), (t.at + 401 * min) / 1000, (t.at + 401 * min) / 1000)
    expect(seems(dir, { ...t, transcript: join(dir, 't') }, frozen, t.at + 415 * min)).toBe(false)
    expect(seems(dir, t, frozen, t.at + 415 * min)).toBe(true)
    expect(seems(dir, t, '✻ Baked for 12s… no', t.at + 500 * min)).toBe(false)
  })

  test('one that only looks running (its words, a ticking clock) ends after 30 minutes watched without a sign of life', () => {
    const dir = join(home, 'providers/pip')
    const file = join(home, 'sess.jsonl')
    writeFileSync(file, '')
    openTurn(dir, { transcript: file })
    const t = readOpenTurn(dir)!
    const min = 60_000
    const old = (p: string, at: number) => utimesSync(p, at / 1000, at / 1000)
    old(file, t.at)
    const screen = (i: number) => `the model wrote: esc to interrupt\n  ⏵⏵ ${i}:00 pm`
    for (let i = 0; i < 30; i++) expect([i, seems(dir, t, screen(i), t.at + i * min)]).toEqual([i, false])
    expect(seems(dir, t, screen(30), t.at + 30 * min)).toBe(true)

    // A sign of life in its transcript, or in a sub-agent's, starts it again.
    rmSync(join(dir, 'still.json'))
    old(file, t.at + 20 * min)
    for (let i = 0; i < 50; i++) expect([i, seems(dir, t, screen(i), t.at + i * min)]).toEqual([i, false])
    mkdirSync(join(home, 'sess', 'subagents'), { recursive: true })
    writeFileSync(join(home, 'sess', 'subagents', 'agent-1.jsonl'), '')
    old(join(home, 'sess', 'subagents', 'agent-1.jsonl'), t.at + 45 * min)
    expect(seems(dir, t, screen(50), t.at + 50 * min)).toBe(false)
    expect(seems(dir, t, screen(75), t.at + 75 * min)).toBe(false) // not looked at in between
    for (let i = 76; i < 105; i++) expect([i, seems(dir, t, screen(i), t.at + i * min)]).toEqual([i, false])
    expect(seems(dir, t, screen(105), t.at + 105 * min)).toBe(true)
  })

  test('one that only looks running is given the bot\'s own limit, and each turn ended by it is logged', async () => {
    declare([...TEXT(), 'BOT_TURN_LOOKS_RUNNING_MS=2700000'])
    noteRunning(await context())
    const dir = join(home, 'providers/pip')
    const file = join(home, 'sess.jsonl')
    writeFileSync(file, '')
    openTurn(dir, { transcript: file })
    const t = readOpenTurn(dir)!
    const min = 60_000
    utimesSync(file, t.at / 1000, t.at / 1000)
    const screen = (i: number) => `the model wrote: esc to interrupt\n  ⏵⏵ ${i}:00 pm`
    for (let i = 0; i < 45; i++) expect([i, seems(dir, t, screen(i), t.at + i * min)]).toEqual([i, false])
    expect(seems(dir, t, screen(45), t.at + 45 * min)).toBe(true)
    expect(existsSync(join(dir, 'turns.log'))).toBe(false) // not ended yet: the caller may not
    giveUpTurn(dir, t)
    const lines = () => read(join(dir, 'turns.log')).split('\n').filter(Boolean)
    expect(lines()).toEqual([expect.stringMatching(/ pip: ended a turn that only looked running: watched 45 min, 45 min without a sign of life \(limit 45 min\)$/)])
    // One ended by a still screen is not.
    openTurn(dir, {})
    const u = readOpenTurn(dir)!
    expect(seems(dir, u, 'a', u.at)).toBe(false)
    expect(seems(dir, u, 'a', u.at + 21_000)).toBe(true)
    giveUpTurn(dir, u)
    expect(lines().length).toBe(1)
    // A launch without the key: the default 30.
    declare(TEXT())
    noteRunning(await context())
    expect(existsSync(join(dir, 'looks-running-ms'))).toBe(false)
  })

  test('how long is measured by the monotonic clock: setting the wall clock changes nothing', () => {
    const dir = join(home, 'providers/pip')
    openTurn(dir, {})
    expect(readOpenTurn(dir)!.mono).toBeNumber()
    const [W, m, min, day] = [Date.now(), 5_000_000, 60_000, 86_400_000]
    // Set back by a day since the turn was opened: there was no clock at all for it.
    const t = { ...readOpenTurn(dir)!, at: W + day, mono: m }
    const tick = (i: number) => `the model wrote: esc to interrupt\n  ⏵⏵ ${i}:00 pm`
    for (let i = 0; i < 30; i++) expect([i, turnSeemsOver(dir, t, tick(i), { wall: W + i * min, mono: m + i * min })]).toEqual([i, false])
    expect(turnSeemsOver(dir, t, tick(30), { wall: W + 30 * min, mono: m + 30 * min })).toBe(true)
    // A still screen: 20 s of it, whatever the wall clock does meanwhile.
    const u = { ...t, at: W }
    expect(turnSeemsOver(dir, u, 'a', { wall: W + day, mono: m + 1000 })).toBe(false) // forward: not a day without a sign of life
    expect(turnSeemsOver(dir, u, 'a', { wall: W - day, mono: m + 11_000 })).toBe(false)
    expect(turnSeemsOver(dir, u, 'a', { wall: W - day, mono: m + 21_000 })).toBe(true) // and back
  })

  test('a paste may still come, and where its line starts, by the same clock', () => {
    const dir = join(home, 'providers/pip')
    mkdirSync(dir, { recursive: true })
    const [W, up, hour] = [Date.now(), Math.round(uptime() * 1000), 3_600_000]
    for (const at of [W + hour, W - hour]) { // the clock was set back, or forward, since
      writeFileSync(join(dir, 'inject.json'), JSON.stringify({ text: 'x', at, mono: up - 2000 }))
      expect([at, pasteMayStillCome(dir)]).toEqual([at, true])
    }
    writeFileSync(join(dir, 'inject.json'), JSON.stringify({ text: 'x', at: W, mono: up - hour }))
    expect(pasteMayStillCome(dir)).toBe(false)
    const M = 5_000_000
    expect(pastedSince({ at: W, mono: M }, { wall: W + 5000, mono: M + 5000 })).toBe(W)
    // Set back by 30 s just after: a line it writes 2 s later reads W - 28 s.
    expect(pastedSince({ at: W, mono: M }, { wall: W - 20_000, mono: M + 10_000 })).toBe(W - 30_000)
    expect(pastedSince({ at: W, mono: M }, { wall: W + hour + 10_000, mono: M + 10_000 })).toBe(W)
    // Without one of this boot, as before.
    expect(pastedSince({ at: W }, { wall: W - 20_000, mono: M })).toBe(W - 20_000)
    expect(pastedSince({ at: W, mono: M + 1 }, { wall: W + 5000, mono: M })).toBe(W)
  })

  test('a turn that is still running after a prompt was left open takes in no other message', async () => {
    writeFileSync(f('turn-ms'), '6000 50') // the second one need not be long
    await upText()
    at('secret question', 'a1', 1)
    await until(() => turns().length === 1 && !!readOpenTurn(join(home, 'providers/pip'))?.transcript, 'the turn')
    writeFileSync(f('dialog'), '') // a permission prompt, left open for 16 minutes
    const file = join(home, 'providers/pip/turn.json')
    const t = JSON.parse(read(file))
    const old = Date.now() - 16 * 60_000
    writeFileSync(file, JSON.stringify({ ...t, at: old, since: old, mono: t.mono - 16 * 60_000 }))
    utimesSync(t.transcript, old / 1000, old / 1000)
    at('other question', 'b1', 2, 'other')
    // The channel has tried it once with the turn looking 16 minutes old: refused, or typed (wrong).
    await until(() => /(NOT DELIVERED|typed) id=b1/.test(read(f('mcp.err'))), 'a try at the other message')
    unlinkSync(f('dialog')) // approved: the turn goes on
    await until(() => answers('other').length === 1, 'both answers', 30000)
    expect([answers(), answers('other')]).toEqual([['answer to a1'], ['answer to b1']])
    expect(turns()).toEqual([['a1'], ['b1']])
  }, 60000)

  test('an open turn is over when nothing moves, or after a long time without a sign of life', () => {
    const dir = join(home, 'providers/pip')
    openTurn(dir, { transcript: join(home, 't') })
    const t = readOpenTurn(dir)!
    const now = t.at
    expect(seems(dir, t, 'a', now)).toBe(false)
    expect(seems(dir, t, 'a', now + 19_000)).toBe(false)
    expect(seems(dir, t, '\x1b[2ma\x1b[0m', now + 21_000)).toBe(true)
    expect(seems(dir, t, 'b', now + 22_000)).toBe(false)
    expect(seems(dir, t, 'b', now + 41_000)).toBe(false)
    expect(seems(dir, t, 'c', now + 16 * 60_000)).toBe(true) // a clock in the status line
    writeFileSync(join(home, 't'), '') // written to just now
    expect(seems(dir, { ...t, at: now - 20 * 60_000 }, 'd', now + 60_000)).toBe(false)
    endTurn(dir)
    expect(readOpenTurn(dir)).toBeNull()
  })

  test('a time in the future, from before the clock was set back, counts as none', () => {
    const dir = join(home, 'providers/pip')
    const now = Date.now()
    const day = 86_400_000
    const file = join(home, 't')
    writeFileSync(file, '')
    utimesSync(file, (now + day) / 1000, (now + day) / 1000)
    openTurn(dir, { transcript: file })
    const t = { ...readOpenTurn(dir)!, at: now + day }
    expect(seems(dir, t, 'a', now)).toBe(false) // not by the clock alone
    expect(seems(dir, t, 'a', now + 21_000)).toBe(true)
    writeFileSync(join(dir, 'still.json'), JSON.stringify({ at: t.at, screen: hash('b'), since: { wall: now + day, mono: now + day }, seen: { wall: now + day, mono: now + day } }))
    expect(seems(dir, t, 'b', now + 30_000)).toBe(false)
    expect(seems(dir, t, 'b', now + 51_000)).toBe(true)
    for (let i = 1; i < 16; i++) expect(seems(dir, t, 'esc to interrupt', now + i * 60_000)).toBe(false)
    expect(seems(dir, t, 'esc to interrupt', now + 17 * 60_000)).toBe(true)
    for (const at of [now + day, now]) {
      writeFileSync(join(dir, 'inject.json'), JSON.stringify({ text: 'x', at }))
      expect(pasteMayStillCome(dir)).toBe(at === now)
    }
  })
})
