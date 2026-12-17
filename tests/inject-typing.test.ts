// Typing into a session: the paste and its Enter, against a stand-in for Claude Code
// in a private tmux server (the sandbox: inject-sandbox.ts).
import { expect } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import { unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { injectText, pasteMayStillCome } from '../src/commands/inject.ts'
import { inputBox } from '../src/lib/bot/prompt-detect.ts'
import { WAKE_LINE } from '../src/lib/harness/antigravity.ts'
import { useInjectSandbox, f, read, submitted, until, dir, MSG, screen, start, unseen } from './inject-sandbox.ts'
// Skipped, with the reason, where this computer cannot do it (a job's sandbox): tests/helpers/capabilities.ts.
const { test, describe } = needs('listen', 'tmux')

useInjectSandbox()

describe('typing into a session', () => {
  test('short, long and several at once all arrive whole, one at a time', async () => {
    await start()
    const all = ['short', 'two\nlines', `${'long '.repeat(150)}end`, MSG, 'é 👍 `x` _y_', 'a\nb\nc\nd\ne']
    expect(await Promise.all(all.map(t => injectText('pip', t, dir())))).toEqual(all.map(() => ({ ok: true })))
    expect(submitted().sort()).toEqual([...all].sort())
    expect(JSON.parse(read(join(dir(), 'inject.json')))).toEqual({ done: [] })
  }, 40000)

  test('an Enter swallowed during the paste is pressed again', async () => {
    await start()
    writeFileSync(f('on-enter'), 'swallow')
    expect(await injectText('pip', MSG, dir())).toEqual({ ok: true })
    expect(submitted()).toEqual([MSG])
  }, 20000)

  test('a guarded wake retries a swallowed Enter without repasting', async () => {
    await start()
    writeFileSync(f('on-enter'), 'swallow')
    const guard = { inputBox, canType: async () => true }
    expect(await injectText('pip', WAKE_LINE, dir(), undefined, guard)).toEqual({ ok: true })
    expect(submitted()).toEqual([WAKE_LINE])
    expect(JSON.parse(read(join(dir(), 'inject.json')))).toEqual({ done: [] })
  }, 20000)

  test('a guarded wake that turned busy after the Enter counts as submitted and leaves no record', async () => {
    await start()
    writeFileSync(f('on-enter'), 'swallow')
    // Busy from the moment our Enter is on record, as a hook would say.
    const guard = { inputBox, canType: async () => !read(join(dir(), 'inject.json')).includes('"entered":true') }
    expect(await injectText('pip', WAKE_LINE, dir(), undefined, guard)).toEqual({ ok: true })
    expect(JSON.parse(read(join(dir(), 'inject.json')))).toEqual({ done: [] })
  }, 20000)

  test('what a person types between two Enters gets no second one', async () => {
    await start()
    writeFileSync(f('on-enter'), 'typed')
    expect(await injectText('pip', 'one\ntwo', dir())).toEqual({ ok: false, reason: 'the input box holds something else as well; not submitted' })
    expect(submitted()).toEqual([])
  }, 20000)

  test('a dialog that opens on the paste never gets the Enter', async () => {
    await start()
    writeFileSync(f('on-paste'), 'dialog')
    expect((await injectText('pip', MSG, dir())).ok).toBe(false)
    expect([read(f('keys')), submitted()]).toEqual(['', []])
    // The text is still in the box behind it: submitted as it is, not pasted again.
    unlinkSync(f('dialog'))
    await until(async () => (await screen()).includes('for shortcuts'), 'the box')
    expect(await injectText('pip', MSG, dir())).toEqual({ ok: true })
    expect(submitted()).toEqual([MSG])
  }, 20000)

  test('a dialog right after the Enter is not a success, gets no second one, and nothing arrives twice', async () => {
    await start()
    writeFileSync(f('on-enter'), 'dialog')
    expect(await injectText('pip', MSG, dir())).toEqual({ ok: false, reason: 'a dialog is open, so Enter was not pressed' })
    expect(read(f('keys'))).toBe('')
    unlinkSync(f('dialog'))
    await until(async () => (await screen()).includes('for shortcuts'), 'the box')
    expect(await injectText('pip', MSG, dir())).toEqual({ ok: true })
    expect(submitted()).toEqual([MSG])
  }, 20000)

  test('what a person types behind the paste keeps it unsent', async () => {
    await start()
    writeFileSync(f('on-paste'), ' wait')
    expect((await injectText('pip', 'one\ntwo', dir())).ok).toBe(false)
    expect(await injectText('pip', 'one\ntwo', dir())).toEqual({ ok: false, reason: 'there is unsent text in the input box (send or clear it in its terminal, or restart the agent)' })
    expect(submitted()).toEqual([])
  }, 20000)

  test('a paste that shows up late is recognised, also by the next message', async () => {
    await start()
    writeFileSync(f('slow'), '3000')
    expect((await injectText('pip', MSG, dir())).ok).toBe(false)
    await until(async () => (await screen()).includes('two') || (await screen()).includes('[Pasted'), 'the late paste')
    unlinkSync(f('slow'))
    expect(await injectText('pip', 'next', dir())).toEqual({ ok: true })
    expect(submitted()).toEqual([MSG, 'next'])
    expect(await injectText('pip', MSG, dir())).toEqual({ ok: true }) // its own retry
    expect(submitted()).toEqual([MSG, 'next'])
  }, 30000)


  test('a paste that takes long is never pasted twice, and holds up nothing once it is there', async () => {
    await start()
    writeFileSync(f('slow'), '3000') // 3x the 1s that the paste is given to show
    expect((await injectText('pip', MSG, dir())).ok).toBe(false)
    expect(await injectText('pip', MSG, dir())).toEqual(unseen)
    expect(await injectText('pip', 'a schedule', dir())).toEqual(unseen)
    expect(pasteMayStillCome(dir())).toBe(true) // and no /clear, either
    unlinkSync(f('slow'))
    await until(async () => (await screen()).includes('two') || (await screen()).includes('[Pasted'), 'the late paste')
    expect(await injectText('pip', 'a schedule', dir())).toEqual({ ok: true })
    expect(await injectText('pip', MSG, dir())).toEqual({ ok: true })
    expect(await injectText('pip', 'next', dir())).toEqual({ ok: true })
    expect(submitted()).toEqual([MSG, 'a schedule', 'next'])
  }, 40000)

  test('a paste that never comes is given up after a while, and pasted again', async () => {
    await start()
    writeFileSync(f('on-paste'), 'lose')
    expect((await injectText('pip', MSG, dir())).ok).toBe(false)
    expect(await injectText('pip', MSG, dir())).toEqual(unseen)
    process.env.BOT_PASTE_LATE_MS = '1000'
    try {
      expect(pasteMayStillCome(dir())).toBe(false)
      expect(await injectText('pip', MSG, dir())).toEqual({ ok: true })
    } finally {
      delete process.env.BOT_PASTE_LATE_MS
    }
    expect(submitted()).toEqual([MSG])
  }, 40000)
})
