// The installer's PIN question: asked only while nothing can sign in, set without being shown.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { askFirstPin, needsFirstPin } from '../src/access/first-pin.ts'
import { authDir, loadAuth, updateAuth, verifyPassword } from '../src/access/auth-store.ts'
import { mkdtemp } from './tmp.ts'

let home: string
beforeEach(async () => { home = await mkdtemp(join(tmpdir(), 'sya-firstpin-')) })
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
    expect(await t.run()).toBe(true)
    expect(await verifyPassword(PIN, await pinHash())).toBe(true)
    expect(t.said.join('\n')).not.toContain(PIN)
    expect(await needsFirstPin(home, {})).toBe(false)
  })

  test('a weak one or a mismatch is asked again; Return skips', async () => {
    const t = terminal(['111111', PIN, '739205', ''])
    expect(await t.run()).toBe(false)
    expect(t.left).toEqual([])
    expect(await pinHash()).toBe(null)
  })

  test('not without a terminal, not in an agent\'s session, not over one that is set', async () => {
    for (const o of [{ isTTY: false }, { env: { CLAUDECODE: '1' } }]) {
      const t = terminal([PIN, PIN], o)
      expect(await t.run()).toBe(false)
      expect(t.left.length).toBe(2)
    }
    await updateAuth(authDir(home), s => ({ ...s, passwordHash: 'x' }))
    expect(await needsFirstPin(home, {})).toBe(false)
    expect(await terminal([PIN, PIN]).run()).toBe(false)
    expect(await pinHash()).toBe(null)
  })
})
