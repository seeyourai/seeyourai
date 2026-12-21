// The agent browser's live view, opened from this computer's own browser, is not cut when its
// sign-in turns 5 minutes old; sign-out still closes it, and a new one is asked to confirm.
// A real daemon, a real socket, a sweep every 50 ms. The daemon reads the real clock, so the
// session's record is aged by 5 minutes and a second instead of waiting.

import { describe, expect, test } from 'bun:test'
import { mkdtemp } from './tmp.ts'
import { needs } from './helpers/capabilities.ts'
import { authDir, updateAuth } from '../src/access/auth-store.ts'
import { digest } from '../src/lib/core/secrets.ts'
import { FRESH_PROOF_MS } from '../src/access/scope-policy.ts'
import { requireFullDevice, requireOwner } from '../src/access/require.ts'
import { createGate } from '../src/access/gate.ts'
import { createSession, hashPassword, loadAuth, saveAuth } from '../src/access/auth-store.ts'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEVICE, get, post, signIn, withDaemon } from './fixtures/live-daemon.ts'

const dial = (url: string, headers: Record<string, string> = {}) => new Promise<{ ws: WebSocket; closed: Promise<number> }>((ready, fail) => {
  const ws = new WebSocket(url, { headers } as unknown as string[])
  const closed = new Promise<number>(done => { ws.onclose = e => done(e.code) })
  ws.onopen = () => ready({ ws, closed })
  ws.onerror = () => fail(new Error('did not open'))
})

const age = (home: string, cookie: string) => async () => {
  const key = await digest(cookie.split('=')[1]!)
  await updateAuth(authDir(home), s => ({ ...s, sessions: { ...s.sessions, [key]: { ...s.sessions[key]!, createdAt: Date.now() - FRESH_PROOF_MS - 1000 } } }))
}
const pause = (ms: number) => new Promise(r => setTimeout(r, ms))

needs('listen').describe('the live view from this computer', () => {
  test('stays open at 5 minutes and a second, and sign-out closes it', async () => {
    await withDaemon({ mode: 'on', socketSweepMs: 50, ...DEVICE }, async h => {
      const c = await signIn(h.http)
      const o = { ...c, origin: h.http }
      const view = await dial(`${h.ws}/ws/browser/alphabot`, o)
      await age(h.home, c.cookie)()
      await pause(600) // a dozen sweeps
      expect(view.ws.readyState).toBe(WebSocket.OPEN)
      // A new one, from the same stale session, is asked to confirm and not opened.
      await expect(dial(`${h.ws}/ws/browser/alphabot`, o)).rejects.toThrow('did not open')
      const refused = await get(`${h.http}/ws/browser/alphabot`, { headers: { ...o, connection: 'Upgrade', upgrade: 'websocket', 'sec-websocket-version': '13', 'sec-websocket-key': btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16)))) } })
      expect(refused.status).toBe(403)
      expect(((await refused.json()) as { reason: string }).reason).toBe('confirm-it-is-you')
      // Signing out closes it.
      expect((await post(`${h.http}/auth/logout`, {}, c)).status).toBe(200)
      expect(await view.closed).toBe(4401)
    })
  }, 30_000)
})

describe('the refusal that comes after the real gate', () => {
  const T0 = 1_800_000_000_000
  const through = async (meta: { scope?: 'owner' | 'full' }, ageMs: number) => {
    const dir = await mkdtemp(join(tmpdir(), 'sya-held-'))
    try {
      await saveAuth(dir, { ...(await loadAuth(dir)), enforce: true, pinHash: await hashPassword('482913') })
      const cookie = (await createSession(dir, 'PIN', { now: T0, ttlMs: 12 * 3600_000, meta: { method: 'PIN', local: true, ...meta } }))!
      const gate = createGate({ authDirPath: dir, peerAccess: { trustLoopback: false } as never, loginOnly: { cidrs: [] }, tokenOf: () => cookie, verifyHost: async () => ({ kind: 'unknown' }), logRefusal: () => {}, log: () => {}, now: () => T0 + ageMs })
      // A route chat-level may reach, so the gate admits it and the route's own check runs.
      const r = new Request('http://localhost:4300/healthz', { headers: { host: 'localhost:4300' } })
      const g = await gate(r, new URL(r.url), '127.0.0.1')
      if ('response' in g) throw new Error('the gate refused a chat route')
      return g
    } finally { await rm(dir, { recursive: true, force: true }) }
  }
  const reasonOf = async (r: Response | null) => (r === null ? null : ((await r.json()) as { reason: string }).reason)

  test('a stale local session, made chat-level by the gate, is asked to confirm by requireFullDevice and requireOwner', async () => {
    const g = await through({}, FRESH_PROOF_MS + 1000)
    expect(g.scope).toBe('chat')
    expect(await reasonOf(requireFullDevice(g, {}))).toBe('confirm-it-is-you')
    expect(await reasonOf(requireOwner(g))).toBe('confirm-it-is-you')
  })

  test('a fresh local session below Owner is owner-only, not a confirm it cannot satisfy; a fresh Owner passes', async () => {
    // Date.now() in the checks is the real clock, so the proof is made now.
    const dir = await mkdtemp(join(tmpdir(), 'sya-held-'))
    try {
      await saveAuth(dir, { ...(await loadAuth(dir)), enforce: true, pinHash: await hashPassword('482913') })
      const mk = async (scope?: 'full') => {
        const cookie = (await createSession(dir, 'PIN', { ttlMs: 12 * 3600_000, meta: { method: 'PIN', local: true, ...(scope ? { scope } : {}) } }))!
        const gate = createGate({ authDirPath: dir, peerAccess: { trustLoopback: false } as never, loginOnly: { cidrs: [] }, tokenOf: () => cookie, verifyHost: async () => ({ kind: 'unknown' }), logRefusal: () => {}, log: () => {} })
        const r = new Request('http://localhost:4300/healthz', { headers: { host: 'localhost:4300' } })
        const g = await gate(r, new URL(r.url), '127.0.0.1')
        if ('response' in g) throw new Error('the gate refused')
        return g
      }
      const full = await mk('full')
      expect(await reasonOf(requireOwner(full))).toBe('owner-only')
      expect(requireFullDevice(full)).toBeNull()
      const owner = await mk()
      expect(requireOwner(owner)).toBeNull()
    } finally { await rm(dir, { recursive: true, force: true }) }
  })
})
