// The sign-in page offers a saved passkey first when this address can hold one, and says why when it cannot.

import { afterEach, describe, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { authRoutes } from '../src/commands/auth-routes.ts'
import { loginPage } from '../src/commands/login-page.ts'
import { authDir, updateAuth } from '../src/lib/access/auth-store.ts'
import { mkdtemp } from './tmp.ts'

const dirs: string[] = []
afterEach(async () => { await Promise.all(dirs.splice(0).map(d => rm(d, { recursive: true, force: true }))) })

async function stateAt(origin: string, passkeys: number, name: string | null) {
  const dir = authDir(await mkdtemp(join(tmpdir(), 'sya-pkfirst-')))
  dirs.push(dir)
  await updateAuth(dir, s => ({ ...s, credentials: Array.from({ length: passkeys }, (_, i) => ({ id: `c${i}`, publicKeySpki: 'x', algorithm: -7, label: 'Phone', createdAt: 1, lastUsedAt: null, signCount: 0 })) }))
  const req = new Request(`${origin}/auth/state`, { headers: { host: new URL(origin).host } })
  const res = await authRoutes(req, new URL(req.url), { peerIp: '203.0.113.5' }, { authDirPath: dir, origin, peerIp: '203.0.113.5', passkeyHost: async () => name })
  return (await res!.json()) as Record<string, unknown>
}

describe('/auth/state passkeyUrl', () => {
  test('capable address: no link needed', async () => {
    const s = await stateAt('https://demo-host.example.com:4301', 1, 'demo-host.example.com')
    expect(s).toMatchObject({ passkeyCapable: true, passkeys: 1, passkeyUrl: null })
  })
  test('IP address with passkeys: the name-based https address', async () => {
    const s = await stateAt('http://192.0.2.7:4300', 1, 'demo-host.example.com')
    expect(s).toMatchObject({ passkeyCapable: false, passkeyUrl: 'https://demo-host.example.com:4301' })
  })
  test('no name known: no link', async () => {
    expect((await stateAt('http://192.0.2.7:4300', 2, null)).passkeyUrl).toBeNull()
  })
  test('no passkeys saved: unchanged, no link', async () => {
    expect(await stateAt('http://192.0.2.7:4300', 0, 'demo-host.example.com')).toMatchObject({ passkeys: 0, passkeyUrl: null })
  })
  test('a hostile name is never offered', async () => {
    expect((await stateAt('http://192.0.2.7:4300', 1, 'x"><script>')).passkeyUrl).toBeNull()
  })
})

describe('the sign-in page script', () => {
  const html = loginPage()
  test('opens on the passkey view when passkeys are saved and usable, with the PIN one tap away', () => {
    const i = html.indexOf('passkeyHere && state.passkeyCapable && (canPin || canPw)')
    expect(i).toBeGreaterThan(0)
    expect(i).toBeLessThan(html.indexOf('if (canPin) {'))
    expect(html).toContain('id="signinToPin"')
    expect(html).toContain('Unlock with passkey')
    // At localhost only this Mac's own passkey counts.
    expect(html).toContain('onLoopback ? !!state.localPasskey : hasPasskeys')
  })
  test('explains a passkey this address cannot use, built with textContent (no HTML from the host)', () => {
    expect(html).toContain("Your passkey works at this computer's name, not at this address.")
    expect(html).toContain('Open the dashboard by its name to use your passkey.')
    expect(html).toContain('a.textContent')
    expect(html).not.toContain('passkeyUrl}<')
  })
})
