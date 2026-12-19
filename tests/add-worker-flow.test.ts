// Add worker from the dashboard: requiring sign-in in place (owner only, with a way to sign in), the
// steps the dialog shows, and the one command for the worker. Temp homes; no tmux, launchd or Tailscale.

import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { accessRoutes } from '../src/commands/access-routes.ts'
import type { RouteCtx } from '../src/commands/route-kit.ts'
import { authDir, hashPassword, loadAuth, signInMode, updateAuth } from '../src/lib/access/auth-store.ts'
import { workerEndpoint } from '../src/lib/jobs/worker-invite.ts'

const ui = (f: string) => import(`../src/ui/${f}`)
// Browser files, imported by a computed name: they are outside the test tsconfig's libs.
const { addWorkerStep, workerInstallCommand, workerJoinCommand } = (await ui('add-worker.ts')) as {
  workerJoinCommand(o: { address: string; code: string; fingerprint: string }): string
  addWorkerStep(a: never): { kind: string; command?: string }
  workerInstallCommand(v?: string): string
}
const { SignInStepView, JoinStepView } = (await ui('components/AddWorker.tsx')) as {
  SignInStepView: (p: { step: never; busy: boolean; error: string | null; onRequire(): void; onSignIn(): void; onRecheck(): void }) => ReactElement
  JoinStepView: (p: { made: { ok: true; name: string; expiresAt: number; link: string; command: string; warnings: string[]; version?: string; code: string; address: string; fingerprint: string }; joined: boolean; expired: boolean }) => ReactElement
}

const dirs: string[] = []
afterEach(async () => { await Promise.all(dirs.splice(0).map(d => rm(d, { recursive: true, force: true }))) })
const NOW = 1_700_000_000_000

async function home(opts: { pin?: boolean; enforce?: boolean } = {}) {
  const h = await mkdtemp(join(tmpdir(), 'sya-addworker-'))
  dirs.push(h)
  await updateAuth(authDir(h), async s => ({ ...s, enforce: opts.enforce === true, pinHash: opts.pin === false ? null : await hashPassword('482917') }))
  return h
}
const owner: RouteCtx = { access: 'full', via: 'session', signIn: false, scope: 'owner', peerIp: '100.64.0.7', proofAt: NOW }
const require = (h: string, ctx: RouteCtx, body: unknown = { on: true }) => {
  const req = new Request('http://127.0.0.1:4300/api/access/require-signin', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } })
  return accessRoutes(req, new URL(req.url), ctx, { seeyouraiHome: h, log: () => {}, now: () => NOW })
}

describe('POST /api/access/require-signin', () => {
  test('the owner, with a PIN set, turns sign-in on', async () => {
    const h = await home()
    expect(signInMode(await loadAuth(authDir(h)))).toBe('off')
    const r = (await require(h, owner))!
    expect(r.status).toBe(200)
    expect(((await r.json()) as { signIn: string }).signIn).toBe('on')
    expect(signInMode(await loadAuth(authDir(h)))).toBe('on')
  })

  test('refused for every other caller, and nothing changes', async () => {
    const h = await home()
    const callers: [string, RouteCtx][] = [
      ['full, not owner', { ...owner, scope: 'full' }],
      ['no-terminal device', { ...owner, scope: 'no-terminal' }],
      ['chat device', { ...owner, scope: 'chat' }],
      ['a program on this machine', { access: 'full', via: 'loopback', signIn: false }],
      ['another computer', { access: 'host', via: 'host', signIn: true }],
      ['the network alone', { access: 'full', via: 'perimeter', signIn: false }],
    ]
    for (const [who, ctx] of callers) {
      const r = (await require(h, ctx))!
      expect([who, r.status]).toEqual([who, 403])
    }
    expect(signInMode(await loadAuth(authDir(h)))).toBe('off')
  })

  test('a sign-in older than 5 minutes is asked again, with the reason the sheet opens on', async () => {
    const h = await home()
    const r = (await require(h, { ...owner, proofAt: NOW - 6 * 60_000 }))!
    expect(r.status).toBe(403)
    expect(((await r.json()) as { reason: string }).reason).toBe('confirm-it-is-you')
    expect(signInMode(await loadAuth(authDir(h)))).toBe('off')
  })

  test('never locks the owner out: no way to sign in, or only one passkey, is refused', async () => {
    const none = await home({ pin: false })
    const r = (await require(none, owner))!
    expect(r.status).toBe(409)
    expect(((await r.json()) as { reason: string }).reason).toBe('no-credential')
    const passkey = await home({ pin: false })
    await updateAuth(authDir(passkey), s => ({ ...s, credentials: [{ id: 'c1', publicKeySpki: 'x', algorithm: -7, label: 'phone', createdAt: NOW, lastUsedAt: null, signCount: 0 }] }))
    const p = (await require(passkey, owner))!
    expect(p.status).toBe(409)
    expect(((await p.json()) as { reason: string }).reason).toBe('passkey-only')
    for (const h of [none, passkey]) expect(signInMode(await loadAuth(authDir(h)))).toBe('off')
  })

  test('a body that is not JSON is refused with 415', async () => {
    const h = await home()
    const req = new Request('http://127.0.0.1:4300/api/access/require-signin', { method: 'POST', body: 'on=true', headers: { 'content-type': 'text/plain' } })
    const r = (await accessRoutes(req, new URL(req.url), owner, { seeyouraiHome: h, log: () => {}, now: () => NOW }))!
    expect(r.status).toBe(415)
    expect(signInMode(await loadAuth(authDir(h)))).toBe('off')
  })

  test('an owner session with no sign-in time at all (an approved device) is asked to confirm it is them', async () => {
    const h = await home()
    const { proofAt: _p, ...noProof } = owner
    const r = (await require(h, noProof))!
    expect(r.status).toBe(403)
    expect(((await r.json()) as { reason: string }).reason).toBe('confirm-it-is-you')
    expect(signInMode(await loadAuth(authDir(h)))).toBe('off')
  })

  test('already on is a no-op: 200 with no fresh sign-in, and the file is not rewritten', async () => {
    const h = await home({ enforce: true })
    const before = JSON.stringify(await loadAuth(authDir(h)))
    const { proofAt: _p, ...noProof } = owner
    const r = (await require(h, noProof))!
    expect(r.status).toBe(200)
    expect(((await r.json()) as { signIn: string }).signIn).toBe('on')
    expect(JSON.stringify(await loadAuth(authDir(h)))).toBe(before)
  })

  test('only ON is possible here; turning it off stays at the computer', async () => {
    const h = await home({ enforce: true })
    expect((await require(h, owner, { on: false }))!.status).toBe(400)
    expect((await require(h, owner, {}))!.status).toBe(400)
    expect(signInMode(await loadAuth(authDir(h)))).toBe('on')
  })
})

describe('Tailscale missing', () => {
  test('the worker address says plainly what to install, with a reason the dialog keys on', async () => {
    const at = await workerEndpoint({ authDirPath: '/nonexistent-sya-test', tailnet: { whois: async () => null, status: async () => null }, port: 4303 })()
    expect(at).toMatchObject({ reason: 'no-tailscale', error: expect.stringContaining('Install Tailscale') })
  })
})

const access = (over: Record<string, unknown> = {}) => ({ profile: 'home', signIn: 'off', terminal: false, configured: true, pin: true, password: false, passkeys: 0, owner: false, widened: [], ignored: [], ...over }) as never

describe('the dialog steps', () => {
  test('which step: ready, sign in, require, or set a PIN at the terminal', () => {
    expect(addWorkerStep(access({ signIn: 'on' })).kind).toBe('ready')
    expect(addWorkerStep(access({ signIn: 'watch', owner: false })).kind).toBe('sign-in')
    expect(addWorkerStep(access({ owner: true })).kind).toBe('require')
    expect(addWorkerStep(access({ configured: false, pin: false, owner: true }))).toEqual({ kind: 'set-pin', command: 'seeyourai auth pin' })
    expect(addWorkerStep(access({ pin: false, passkeys: 1, owner: true })).kind).toBe('set-pin')
    // A recovery code is a way in too (the route's requireBlocker agrees).
    expect(addWorkerStep(access({ pin: false, passkeys: 1, recovery: true, owner: true })).kind).toBe('require')
    expect(addWorkerStep(access({ signIn: 'on', damaged: true, owner: true })).kind).toBe('require')
  })

  test('each step says why, and offers the one action', () => {
    const html = (step: never) => renderToStaticMarkup(createElement(SignInStepView, { step, busy: false, error: null, onRequire() {}, onSignIn() {}, onRecheck() {} }))
    const req = html({ kind: 'require' } as never)
    expect(req).toContain('every computer on your network can already use all of it')
    expect(req).toContain('Require sign-in')
    const si = html({ kind: 'sign-in' } as never)
    expect(si).toContain('>Sign in<')
    expect(si).not.toContain('Require sign-in</button>')
    const pin = html({ kind: 'set-pin', command: 'seeyourai auth pin' } as never)
    expect(pin).toContain('seeyourai auth pin')
    expect(pin).toContain('Check again')
    expect(pin).not.toContain('Set a PIN</button>')
    const here = renderToStaticMarkup(createElement(SignInStepView, { step: { kind: 'set-pin', command: 'seeyourai auth pin' } as never, busy: false, error: null, onRequire() {}, onSignIn() {}, onRecheck() {}, atComputer: true } as never))
    expect(here).toContain('Set a PIN</button>')
  })

  test('the join step: the short code big, the two ways to start the worker, no QR, and waiting, joined or expired', () => {
    const made = { ok: true as const, name: 'demo-linux', expiresAt: NOW, link: 'seeyourai://join?x', command: "seeyourai worker join 'seeyourai://join?x'", warnings: [], version: '2026.12.40', code: 'K7P-4QX', address: '100.64.0.1:4303', fingerprint: '1A2B3-C4D5E' }
    const draw = (joined: boolean, expired: boolean) => renderToStaticMarkup(createElement(JoinStepView, { made, joined, expired }))
    const waiting = draw(false, false)
    expect(waiting).toContain('Waiting for demo-linux to join')
    expect(waiting).toContain('K7P-4QX')
    expect(waiting).toContain('100.64.0.1:4303')
    expect(waiting).toContain('1A2B3-C4D5E')
    expect(waiting).toContain('Already have seeyourai there?')
    expect(waiting).toContain('seeyourai worker join 100.64.0.1:4303 K7P-4QX --fingerprint 1A2B3-C4D5E')
    expect(workerJoinCommand(made)).toBe('seeyourai worker join 100.64.0.1:4303 K7P-4QX --fingerprint 1A2B3-C4D5E')
    expect(waiting.indexOf('seeyourai worker join')).toBeLessThan(waiting.indexOf('Not installed yet?'))
    expect(waiting).toContain('/releases/download/v2026.12.40/install.sh | bash -s -- --worker')
    expect(waiting).not.toContain('syaj_')
    expect(waiting).not.toContain('add-worker-qr')
    expect(draw(true, false)).toContain('demo-linux joined')
    expect(draw(false, true)).toContain('ran out')
  })

  test('the install command is pinned to this computer\'s release, and holds no secret', () => {
    expect(workerInstallCommand('2026.12.40')).toBe('curl -fsSL https://github.com/seeyourai/seeyourai/releases/download/v2026.12.40/install.sh | bash -s -- --worker')
    expect(workerInstallCommand('0.0.0-dev+abc')).toContain('/releases/latest/download/install.sh')
    expect(workerInstallCommand()).toContain('/releases/latest/download/install.sh')
  })
})
