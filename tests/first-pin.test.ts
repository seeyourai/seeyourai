// The installer's PIN question: asked only while nothing can sign in, set without being shown.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { chmod, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authPin } from '../src/access/auth-cli.ts'
import { askFirstPin, needsFirstPin } from '../src/access/first-pin.ts'
import { authDir, loadAuth, updateAuth, verifyPassword } from '../src/access/auth-store.ts'
import { mkdtemp } from './tmp.ts'

let home: string
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'sya-firstpin-'))
  await updateAuth(authDir(home), s => ({ ...s, profile: 'locked' })) // as a new install is
})
afterEach(() => rm(home, { recursive: true, force: true }))

const PIN = '739204'
function terminal(answers: string[], o: { isTTY?: boolean; env?: Record<string, string> } = {}) {
  const said: string[] = []
  const t = { isTTY: o.isTTY ?? true, env: o.env ?? {}, ask: async () => answers.shift() ?? '' }
  return { run: () => askFirstPin(home, t, l => said.push(l)), said, left: answers }
}
const pinHash = async () => (await loadAuth(authDir(home))).pinHash

describe('the first PIN', () => {
  test('asked twice, set, and never said back', async () => {
    const t = terminal([PIN, PIN])
    expect(await t.run()).toBe('set')
    expect(await verifyPassword(PIN, await pinHash())).toBe(true)
    expect(t.said.join('\n')).not.toContain(PIN)
    expect(await needsFirstPin(home, {})).toBe(false)
  })

  test('a weak one or a mismatch is asked again; Return skips', async () => {
    const t = terminal(['111111', PIN, '739205', ''])
    expect(await t.run()).toBe('skipped')
    expect(t.left).toEqual([])
    expect(await pinHash()).toBe(null)
  })

  test('not without a terminal, not in an agent\'s session, not over one that is set', async () => {
    for (const o of [{ isTTY: false }, { env: { CLAUDECODE: '1' } }]) {
      const t = terminal([PIN, PIN], o)
      expect(await t.run()).toBe('skipped')
      expect(t.left.length).toBe(2)
    }
    await updateAuth(authDir(home), s => ({ ...s, passwordHash: 'x' }))
    expect(await needsFirstPin(home, {})).toBe(false)
    expect(await terminal([PIN, PIN]).run()).toBe('skipped')
    expect(await pinHash()).toBe(null)
  })

  test('a Home computer (sign-in off) is not asked', async () => {
    await updateAuth(authDir(home), s => ({ ...s, profile: 'home' }))
    const t = terminal([PIN, PIN])
    expect(await needsFirstPin(home, {})).toBe(false)
    expect(await t.run()).toBe('skipped')
    expect(t.said).toEqual([])
    expect(await pinHash()).toBe(null)
  })

  test('one set elsewhere while the question was open is kept', async () => {
    const said: string[] = []
    let asked = 0
    const ask = async () => {
      if (++asked === 2) await authPin('582047', { seeyouraiHome: home }) // another terminal
      return PIN
    }
    expect(await askFirstPin(home, { isTTY: true, env: {}, ask }, l => said.push(l))).toBe('kept')
    expect(await verifyPassword('582047', await pinHash())).toBe(true)
    expect(said).toContain('A way to sign in was set meanwhile; kept that one.')
    expect(said).not.toContain('PIN set.')
  })

  test('Ctrl-C at either question skips; one that cannot be saved is an error, not a skip', async () => {
    const at = (n: number) => { let asked = 0; return async () => { if (++asked === n) throw new Error('cancelled; nothing changed'); return PIN } }
    for (const n of [1, 2]) expect(await askFirstPin(home, { isTTY: true, env: {}, ask: at(n) }, () => {})).toBe('skipped')
    expect(await pinHash()).toBe(null)
    if (process.getuid?.() === 0) return // root writes anywhere
    await chmod(authDir(home), 0o500)
    try { await expect(askFirstPin(home, { isTTY: true, env: {}, ask: async () => PIN }, () => {})).rejects.toThrow() }
    finally { await chmod(authDir(home), 0o700) }
  })
})
