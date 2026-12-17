// Typing into a session: what an earlier paste left behind, and its retries (the
// sandbox: inject-sandbox.ts).
import { expect } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import { appendFileSync, mkdirSync, rmdirSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { sendEnter } from '../src/lib/system/tmux.ts'
import { endTurn, hash, openTurn, readOpenTurn } from '../src/lib/claude/turn.ts'
import { inputBox } from '../src/lib/bot/prompt-detect.ts'
import { lockClock } from '../src/commands/reply-fallback.ts'
import { boxHolds, injectText, withInputLock } from '../src/commands/inject.ts'
import { useInjectSandbox, ROOT, home, f, read, submitted, thread, say, until, cliEnv, dir, MSG, screen, start, SHORT, toldOf, unsureOf } from './inject-sandbox.ts'
// Skipped, with the reason, where this computer cannot do it (a job's sandbox): tests/helpers/capabilities.ts.
const { test, describe } = needs('listen', 'tmux')

useInjectSandbox()

describe('typing into a session', () => {
  test('a paste someone typed behind goes in as soon as they have emptied the box, never with their words', async () => {
    await start()
    writeFileSync(f('on-paste'), ' wait')
    expect((await injectText('pip', 'one\ntwo', dir())).ok).toBe(false)
    // `empty` is taken once, at the stand-in's next redraw. On a slow machine the injection can
    // give up before the paste has shown, and an `empty` taken before it lands would leave their
    // words in the box for good: wait until they are on the screen.
    await until(async () => (await screen()).includes('wait'), 'their words')
    writeFileSync(f('empty'), '1')
    await until(async () => !(await screen()).includes('wait'), 'the empty box')
    expect(await injectText('pip', 'one\ntwo', dir())).toEqual({ ok: true })
    expect(submitted()).toEqual(['one\ntwo'])
  }, 20000)

  test('one whose Enter was not seen to work, with a schedule typed before its retry, is not typed twice', async () => {
    say('hello', 'm1')
    await start()
    writeFileSync(f('on-enter'), 'dialog')
    expect((await injectText('pip', MSG, dir())).ok).toBe(false)
    unlinkSync(f('dialog'))
    await until(async () => (await screen()).includes('for shortcuts'), 'the box')
    expect(await injectText('pip', 'a schedule', dir())).toEqual({ ok: true })
    expect(await injectText('pip', MSG, dir())).toEqual({ ok: true })
    expect(submitted()).toEqual([MSG, 'a schedule'])
    expect(toldOf()).toEqual([]) // its transcript has it
    expect(JSON.parse(read(join(dir(), 'inject.json')))).toEqual({ done: [] })
  }, 30000)

  for (const then of ['its own retry', 'a schedule'] as const) test(`one that someone cleared away after the Enter is told in its thread (found by ${then})`, async () => {
    say('hello', 'm1')
    await start()
    writeFileSync(f('on-enter'), 'typed')
    expect((await injectText('pip', SHORT, dir())).ok).toBe(false)
    writeFileSync(f('empty'), '1')
    await until(async () => !(await screen()).includes('wait'), 'the empty box')
    if (then === 'a schedule') expect(await injectText('pip', 'a schedule', dir())).toEqual({ ok: true })
    expect(await injectText('pip', SHORT, dir())).toEqual({ ok: true })
    expect([submitted(), unsureOf(), toldOf()]).toEqual([then === 'a schedule' ? ['a schedule'] : [], ['m1'], []])
    expect(read(thread())).toContain('please send it again')
  }, 30000)

  test('one that someone sent together with their own words counts as sent, and is told where its answer would be posted', async () => {
    say('hello', 'm1')
    await start()
    mkdirSync(dir(), { recursive: true })
    writeFileSync(join(dir(), 'running'), 'ollama tiny one-at-a-time\n')
    writeFileSync(f('on-paste'), ' wait')
    expect((await injectText('pip', SHORT, dir())).ok).toBe(false)
    await sendEnter('pip')
    await until(() => submitted().length === 1, 'their Enter')
    // The stand-in writes what it took before it redraws (up to a frame later): until the screen
    // has been emptied, the box still shows the words and reads as a draft someone is typing.
    await until(async () => !(await screen()).includes('wait'), 'the emptied box')
    expect(await injectText('pip', SHORT, dir())).toEqual({ ok: true })
    expect([submitted(), toldOf()]).toEqual([[`${SHORT} wait`], ['m1']])
  }, 30000)

  test('a notice that cannot be written keeps the message', async () => {
    say('hello', 'm1')
    await start()
    writeFileSync(f('on-enter'), 'typed')
    expect((await injectText('pip', SHORT, dir())).ok).toBe(false)
    writeFileSync(f('empty'), '1')
    await until(async () => !(await screen()).includes('wait'), 'the empty box')
    const lock = join(home, 'channels/pip/web/.reply-fallback.lock')
    mkdirSync(lock)
    const real = lockClock.sleep
    lockClock.sleep = async () => {} // its wait for the lock runs out at once (reply-fallback.test.ts times it)
    try {
      expect(await injectText('pip', SHORT, dir())).toEqual({ ok: false, reason: expect.stringContaining('is held') })
    } finally {
      lockClock.sleep = real
    }
    utimesSync(lock, new Date(0), new Date(0)) // a run that was killed
    expect(await injectText('pip', SHORT, dir())).toEqual({ ok: true })
    expect([unsureOf(), toldOf()]).toEqual([['m1'], []])
  }, 40000)

  test('what is typed while a turn is given up keeps the paste out', async () => {
    say('hello', 'm0')
    await start()
    mkdirSync(dir(), { recursive: true })
    writeFileSync(join(dir(), 'running'), 'ollama tiny one-at-a-time\n')
    openTurn(dir(), { web: { id: 'm0', thread: 'main' } })
    const old = Date.now() - 16 * 60_000
    const t = readOpenTurn(dir())!
    writeFileSync(join(dir(), 'turn.json'), JSON.stringify({ ...t, at: old, since: old, mono: t.mono! - 16 * 60_000 }))
    const lock = join(home, 'channels/pip/web/.reply-fallback.lock')
    mkdirSync(lock) // the notice takes a while
    const real = lockClock.sleep
    let waiting!: () => void
    const atLock = new Promise<void>(r => { waiting = r })
    lockClock.sleep = ms => { waiting(); return real(ms) } // says when the notice waits for the lock
    let r: ReturnType<typeof injectText>
    try {
      r = injectText('pip', SHORT, dir())
      await atLock
      writeFileSync(f('draft'), 'a person')
      await until(async () => (await screen()).includes('a person'), 'the draft')
      rmdirSync(lock)
      expect(await r).toEqual({ ok: false, reason: 'something else was typed, or a dialog opened, right before the paste' })
    } finally {
      lockClock.sleep = real
    }
    expect([toldOf(), readOpenTurn(dir())]).toEqual([['m0'], null])
    unlinkSync(f('draft'))
    await until(async () => !(await screen()).includes('a person'), 'the empty box')
    expect(await screen()).not.toContain('channel source')
  }, 20000)

  test('a prompt that is the same each time is not taken for an earlier one of it', async () => {
    await start()
    const ping = 'the same each time'
    expect(await injectText('pip', ping, dir())).toEqual({ ok: true })
    // Wall time on purpose: the next paste's time is compared with this prompt's in the transcript,
    // which another process writes by the real clock, and the monotonic clock counts whole seconds.
    // A paste less than a second later could be taken for this one; that is not what this tests.
    await Bun.sleep(1500)
    writeFileSync(f('on-paste'), 'lose')
    expect((await injectText('pip', ping, dir())).ok).toBe(false)
    appendFileSync(join(dir(), 'claude/projects/p/s.jsonl'), JSON.stringify({ type: 'last-prompt', lastPrompt: ping }) + '\n') // repeated without a time
    process.env.BOT_PASTE_LATE_MS = '1000'
    try {
      expect(await injectText('pip', ping, dir())).toEqual({ ok: true })
    } finally {
      delete process.env.BOT_PASTE_LATE_MS
    }
    expect(submitted()).toEqual([ping, ping])
  }, 30000)

  test('what went wrong in the harness is not shown in a thread', async () => {
    await start()
    mkdirSync(join(dir(), 'inject.json'), { recursive: true }) // cannot be written
    const r = await injectText('pip', 'x', dir())
    expect(r).toMatchObject({ ok: false, reason: expect.stringMatching(/^something went wrong while typing it: .*inject\.json/) })
  }, 20000)

  test('in a bot that takes one per turn, text left in the box is submitted alone, and after the turn before it', async () => {
    await start()
    mkdirSync(dir(), { recursive: true })
    writeFileSync(join(dir(), 'running'), 'ollama tiny one-at-a-time\n')
    writeFileSync(f('on-paste'), 'dialog')
    expect((await injectText('pip', MSG, dir())).ok).toBe(false)
    unlinkSync(f('dialog'))
    await until(async () => (await screen()).includes('for shortcuts'), 'the box')
    openTurn(dir(), { key: 'of another' })
    const wait = { ok: false, reason: 'it is still working on an earlier message', wait: true } as const
    expect(await injectText('pip', MSG, dir())).toEqual(wait)
    expect(submitted()).toEqual([])
    endTurn(dir())
    expect(await injectText('pip', 'next', dir())).toEqual(wait)
    expect(submitted()).toEqual([MSG])
    expect(readOpenTurn(dir())?.web).toEqual([{ id: 'm1', thread: 'main', at: expect.any(Number) }])
    endTurn(dir())
    expect(await injectText('pip', MSG, dir())).toEqual({ ok: true }) // its own retry
    expect(await injectText('pip', 'next', dir())).toEqual({ ok: true })
    expect(submitted()).toEqual([MSG, 'next'])

    // Its own turn, opened for an Enter that never went through, does not hold it up.
    endTurn(dir())
    writeFileSync(f('on-paste'), 'dialog')
    expect((await injectText('pip', 'third', dir())).ok).toBe(false)
    unlinkSync(f('dialog'))
    await until(async () => (await screen()).includes('for shortcuts'), 'the box')
    openTurn(dir(), { key: hash('third') })
    expect(await injectText('pip', 'third', dir())).toEqual({ ok: true })
  }, 30000)

  test('so is one whose run was killed before Enter', async () => {
    await start()
    const p = Bun.spawn(['bun', '-e', `import { injectText } from '${ROOT}/src/commands/inject.ts'; await injectText('pip', ${JSON.stringify(MSG)}, '${dir()}')`], { env: cliEnv() })
    writeFileSync(f('slow'), '1200')
    await until(() => read(f('pastes')).includes('arrived'), 'the paste') // in the pane; it shows 1.2s later
    p.kill('SIGKILL') // the lock goes with it
    await p.exited
    unlinkSync(f('slow'))
    await until(() => read(f('pastes')).includes('landed'), 'the paste in the box')
    expect(await injectText('pip', MSG, dir())).toEqual({ ok: true })
    expect(submitted()).toEqual([MSG])
  }, 30000)

  test('the lock is waited for, then given up', async () => {
    let release!: () => void
    const held = withInputLock(dir(), () => new Promise<void>(r => { release = r }))
    expect(await withInputLock(dir(), async () => 1, 100)).toBeNull() // (its 100ms poll: one look, then gives up)
    let got = 0
    const after = withInputLock(dir(), async () => (got = 1))
    await withInputLock(dir(), async () => 0, 150) // a while later, still held
    expect(got).toBe(0)
    release()
    expect(await after).toBe(1)
    await held
  })

  test('what counts as our own text in the box', () => {
    const rule = '─'.repeat(40)
    const holds = (box: string, text: string, top = rule) => boxHolds(inputBox([top, box, rule, '  ? for shortcuts'].join('\n')), text)
    expect(holds('❯ hello wor\n  ld _', 'hello world é')).toBe(true)
    expect(holds('❯ [Pasted text #3 +2 lines]', 'a\nb\nc')).toBe(true)
    expect(holds('❯ [Pasted text #3]', 'x'.repeat(900))).toBe(true)
    expect(holds('  c\n  d', 'a\nb\nc\nd', `── ↑ 2 more ${rule}`)).toBe(true)
    for (const [box, text] of [['❯ hello', 'hello world'], ['❯ my hello', 'hello'], ['❯ [Pasted text #3 +2 lines]', 'a\nb'], ['❯ [Pasted text #3 +2 lines] hm', 'a\nb\nc'], ['! ls', 'ls'], ['❯ ', 'x']] as const) expect([box, holds(box, text)]).toEqual([box, false])
  })
})
