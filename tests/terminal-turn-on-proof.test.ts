// Turning Terminal on asks the owner to confirm it is them (a sign-in under 5 minutes old); turning it off does not.

import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { accessRoutes } from '../src/commands/access-routes.ts'
import type { RouteCtx } from '../src/commands/route-kit.ts'
import { authDir, loadAuth, terminalOn } from '../src/lib/access/auth-store.ts'

const NOW = 1_800_000_000_000
const owner: RouteCtx = { access: 'full', via: 'session', signIn: true, scope: 'owner', peerIp: '100.64.0.7', proofAt: NOW - 60_000 }
const old: RouteCtx = { ...owner, proofAt: NOW - 10 * 60_000 }
const dirs: string[] = []
afterEach(async () => { for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true }) })
const call = async (h: string, ctx: RouteCtx, on: boolean) => {
  const req = new Request('http://127.0.0.1:4300/api/access/terminal', { method: 'POST', body: JSON.stringify({ on }), headers: { 'content-type': 'application/json' } })
  return (await accessRoutes(req, new URL(req.url), ctx, { seeyouraiHome: h, log: () => {}, now: () => NOW }))!
}

describe('POST /api/access/terminal', () => {
  test('an old Owner session from another device is asked to confirm, and nothing changes', async () => {
    const h = await mkdtemp(join(tmpdir(), 'sya-term-')); dirs.push(h)
    await call(h, owner, false)
    const r = await call(h, old, true)
    expect(r.status).toBe(403)
    expect(await r.json()).toMatchObject({ reason: 'confirm-it-is-you', error: expect.stringContaining('turn Terminal on') })
    expect(terminalOn(await loadAuth(authDir(h)))).toBe(false)
  })
  test('a fresh sign-in turns it on', async () => {
    const h = await mkdtemp(join(tmpdir(), 'sya-term-')); dirs.push(h)
    await call(h, owner, false)
    expect((await call(h, owner, true)).status).toBe(200)
    expect(terminalOn(await loadAuth(authDir(h)))).toBe(true)
  })
  test('turning it off needs no fresh proof', async () => {
    const h = await mkdtemp(join(tmpdir(), 'sya-term-')); dirs.push(h)
    expect((await call(h, old, false)).status).toBe(200)
    expect(terminalOn(await loadAuth(authDir(h)))).toBe(false)
  })
})
