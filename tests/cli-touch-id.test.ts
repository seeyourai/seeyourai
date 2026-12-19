// Touch ID at the CLI owner check (commands/auth ownerAtTerminal). The authenticator is injected:
// no test ever shows a real system sheet. Invented PIN only, temp home only.

import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authDir, hashPassword, loadAuth, saveAuth } from '../src/lib/access/auth-store.ts'
import { ownerAsk, ownerAtTerminal } from '../src/commands/auth.ts'
import { agentAbove, touchIdAvailable } from '../src/lib/system/touch-id.ts'

const dirs: string[] = []
afterEach(async () => { for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true }) })
const home = async (pin: string | null) => {
  const h = await mkdtemp(join(tmpdir(), 'syai-touch-'))
  dirs.push(h)
  if (pin) await saveAuth(authDir(h), { ...(await loadAuth(authDir(h))), pinHash: await hashPassword(pin) })
  return h
}

describe('ownerAtTerminal with Touch ID', () => {
  test('Return alone asks the system sheet, naming the action; a pass grants what a right PIN grants', async () => {
    const h = await home('482913')
    const waits: number[] = []
    const seen: string[] = []
    const t = { isTTY: true, env: {}, returned: () => true, ask: async () => '', wait: async (ms: number) => { waits.push(ms) }, touchId: async (what: string) => { seen.push(what); return true } }
    expect(await ownerAtTerminal({ seeyouraiHome: h }, t, 'approve a device')).toBeNull()
    expect(seen).toEqual(['approve a device'])
    expect(waits).toEqual([])
  })

  test('cancel or failure: refused, with the same 2 s wait as a wrong PIN', async () => {
    const h = await home('482913')
    const waits: number[] = []
    const t = { isTTY: true, env: {}, returned: () => true, ask: async () => '', wait: async (ms: number) => { waits.push(ms) }, touchId: async () => false }
    expect(await ownerAtTerminal({ seeyouraiHome: h }, t, 'approve a device')).toContain('Not changed')
    expect(waits).toEqual([2000])
    const wrong = { isTTY: true, env: {}, returned: () => true, ask: async () => '000000', wait: async (ms: number) => { waits.push(ms) }, touchId: async () => true }
    expect(await ownerAtTerminal({ seeyouraiHome: h }, wrong, 'approve a device')).toContain('Not changed')
    expect(waits).toEqual([2000, 2000])
    const boom = { ...t, touchId: async () => { throw new Error('no sheet') } }
    expect(await ownerAtTerminal({ seeyouraiHome: h }, boom, 'approve a device')).toContain('Not changed')
  })

  test('a typed PIN still works and never opens the sheet; asked again each time (nothing cached)', async () => {
    const h = await home('482913')
    let sheets = 0
    const t = { isTTY: true, env: {}, returned: () => true, ask: async () => '482913', wait: async () => {}, touchId: async () => { sheets++; return true } }
    expect(await ownerAtTerminal({ seeyouraiHome: h }, t, 'approve a device')).toBeNull()
    expect(sheets).toBe(0)
    const ret = { ...t, ask: async () => '' }
    await ownerAtTerminal({ seeyouraiHome: h }, ret, 'approve a device')
    await ownerAtTerminal({ seeyouraiHome: h }, ret, 'approve a device')
    expect(sheets).toBe(2)
  })

  test('no terminal: refused and the sheet is never shown', async () => {
    const h = await home('482913')
    let sheets = 0
    const why = await ownerAtTerminal({ seeyouraiHome: h }, { isTTY: false, env: {}, returned: () => true, ask: async () => '', wait: async () => {}, touchId: async () => { sheets++; return true } })
    expect(why).toContain('Refusing')
    expect(sheets).toBe(0)
  })

  test('without it (Linux, or a Mac without it): an empty answer is refused as before', async () => {
    const h = await home('482913')
    expect(await ownerAtTerminal({ seeyouraiHome: h }, { isTTY: true, env: {}, ask: async () => '', wait: async () => {} }, 'approve a device')).toContain('Not changed')
  })

  test('the prompt says what this Mac has', () => {
    const said = ownerAsk({ pinHash: null, passwordHash: 'x', recoveryHash: 'y' }, true).said
    expect(said).toContain('This Mac has no PIN. Use Touch ID, password or recovery code')
    expect(ownerAsk({ pinHash: null, passwordHash: 'x', recoveryHash: 'y' }).said).toStartWith('No PIN is set on this computer.')
  })

  test('an agent session is refused, PIN path included, and the sheet never shown', async () => {
    const h = await home('482913')
    for (const env of [{ BOT_NAME: 'helperbot' }, { CLAUDECODE: '1' }, { CLAUDE_CODE_ENTRYPOINT: 'cli' }]) {
      let sheets = 0
      const t = { isTTY: true, env, returned: () => true, ask: async () => '482913', wait: async () => {}, touchId: async () => { sheets++; return true } }
      expect(await ownerAtTerminal({ seeyouraiHome: h }, t, 'approve a device')).toContain('Refusing')
      expect(await ownerAtTerminal({ seeyouraiHome: h }, { ...t, ask: async () => '' }, 'approve a device')).toContain('Refusing')
      expect(sheets).toBe(0)
    }
  })

  test('only Return opens the sheet: Ctrl-D or a closed input does not', async () => {
    const h = await home('482913')
    let sheets = 0
    const t = { isTTY: true, env: {}, returned: () => false, ask: async () => '', wait: async () => {}, touchId: async () => { sheets++; return true } }
    expect(await ownerAtTerminal({ seeyouraiHome: h }, t, 'approve a device')).toContain('Not changed')
    expect(await ownerAtTerminal({ seeyouraiHome: h }, { isTTY: true, env: {}, ask: async () => '', wait: async () => {}, touchId: async () => { sheets++; return true } }, 'approve a device')).toContain('Not changed')
    expect(sheets).toBe(0)
  })

  test('commands that set or loosen secrets (action null) never offer the sheet', async () => {
    const h = await home('482913')
    let sheets = 0
    const t = { isTTY: true, env: {}, returned: () => true, ask: async () => '', wait: async () => {}, touchId: async () => { sheets++; return true } }
    expect(await ownerAtTerminal({ seeyouraiHome: h }, t, null)).toContain('Not changed')
    expect(sheets).toBe(0)
    expect(await ownerAtTerminal({ seeyouraiHome: h }, { ...t, ask: async () => '482913' }, null)).toBeNull()
  })

  test('an agent program above this process is found in the parent chain', () => {
    const rows: Record<number, [number, string]> = { 10: [9, 'seeyourai auth devices approve X'], 9: [8, '-zsh'], 8: [7, '/opt/tools/claude --resume'], 7: [1, 'launchd'] }
    expect(agentAbove(10, p => rows[p] ?? null)).toBe(true)
    const calm: Record<number, [number, string]> = { 10: [9, 'seeyourai auth'], 9: [8, '-zsh'], 8: [1, '/usr/libexec/sshd'] }
    expect(agentAbove(10, p => calm[p] ?? null)).toBe(false)
  })

  test('a ps that fails or cannot be read counts as an agent (typed secret only)', () => {
    expect(agentAbove(10, () => null)).toBe(true)
    const broken: Record<number, [number, string]> = { 10: [9, 'seeyourai auth'] }
    expect(agentAbove(10, p => broken[p] ?? null)).toBe(true)
  })

  test('inside tmux (where the fleet runs its agents) Touch ID is never available', () => {
    expect(touchIdAvailable({ TMUX: '/tmp/tmux-501/default,123,0' })).toBe(false)
  })

  test('the sheet names the scope before the self-declared name', async () => {
    const { createDeviceRequestStore } = await import('../src/lib/access/device-requests.ts')
    const h = await home('482913')
    const store = createDeviceRequestStore(authDir(h))
    const made = await store.request({ ip: '192.0.2.5', userAgent: 'Mozilla/5.0 (X11; Linux x86_64) Chrome/120', name: 'full access' } as never)
    if (made.kind !== 'created') throw new Error('no request')
    const code = made.request.code
    const { touchIdActionFor } = await import('../src/cli/auth.ts')
    const phrase = await touchIdActionFor('devices', ['devices', 'approve', code], 'chat', { seeyouraiHome: h })
    expect(phrase!.indexOf('chat')).toBeLessThan(phrase!.indexOf('full access'))
    expect(phrase).toContain('its own name for itself')
  })
})
