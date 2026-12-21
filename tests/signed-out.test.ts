// Signing a browser out ends what it has open: a chat socket is judged when it opens
// and again every few seconds, so a revoked, expired or logged-out session does not
// keep a live line. A real daemon, a real socket, a sweep every 50 ms.

import { expect } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import { authLogoutAll, authRequire } from '../src/access/auth-cli.ts'
import { DEVICE, get, post, signIn, withDaemon } from './fixtures/live-daemon.ts'
// Skipped, with the reason, where this computer cannot do it (a job's sandbox): tests/helpers/capabilities.ts.
const { test, describe } = needs('listen')

const SWEEP = { socketSweepMs: 50, ...DEVICE }

/** An open socket, and what its close said. */
const dial = (url: string, headers: Record<string, string> = {}) => new Promise<{ ws: WebSocket; closed: Promise<number> }>((ready, fail) => {
  const ws = new WebSocket(url, { headers } as unknown as string[])
  const closed = new Promise<number>(done => { ws.onclose = e => done(e.code) })
  ws.onopen = () => ready({ ws, closed })
  ws.onerror = () => fail(new Error('did not open'))
})
const CHAT = (ws: string) => `${ws}/ws/chat/alphabot/voice`

describe('an open chat socket', () => {
  test('is closed when its own session signs out, and the other one stays', async () => {
    await withDaemon({ mode: 'on', ...SWEEP }, async h => {
      const keep = await signIn(h.http)
      const leave = await signIn(h.http)
      // Opened in this order, so a pass over them judges `keep` before it closes `leave`.
      const a = await dial(CHAT(h.ws), keep)
      const b = await dial(CHAT(h.ws), leave)
      expect((await post(`${h.http}/auth/logout`, {}, leave)).status).toBe(200)
      expect(await b.closed).toBe(4401)
      expect(a.ws.readyState).toBe(WebSocket.OPEN)
      a.ws.close()
    })
  }, 30_000)

  test('is closed by logout-all', async () => {
    await withDaemon({ mode: 'on', ...SWEEP }, async h => {
      const c = await signIn(h.http)
      const s = await dial(CHAT(h.ws), c)
      await authLogoutAll({ seeyouraiHome: h.home })
      expect(await s.closed).toBe(4401)
      expect((await get(`${h.http}/api/fleet`, { headers: c })).status).toBe(401)
    })
  }, 30_000)

  test('is closed when sign-in is turned on after it opened', async () => {
    await withDaemon({ ...SWEEP }, async h => {
      const s = await dial(CHAT(h.ws))
      await authRequire('on', { seeyouraiHome: h.home })
      expect(await s.closed).toBe(4401)
    })
  }, 30_000)
})
