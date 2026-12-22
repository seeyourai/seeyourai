// The owner's sign-in at the terminal (workers/worker-cli.ts asOwner) counts for a few minutes; `renew` asks for the PIN
// again and goes on with a new session. A stand-in dashboard, invented PIN, temp home.

import { afterAll, expect, test } from 'bun:test'
import { rmSync } from 'node:fs'
import { mkdtempSync } from './tmp.ts'
import { authPin } from '../src/access/auth-cli.ts'
import { authDir } from '../src/access/auth-store.ts'
import { asOwner } from '../src/workers/worker-cli.ts'

const home = mkdtempSync('owner-renew-')
afterAll(() => rmSync(home, { recursive: true, force: true }))

test('a new PIN gives a new session and closes the old one; a wrong one keeps the old', async () => {
  await authPin('482913', { seeyouraiHome: home })
  const seen: string[] = []
  let n = 0
  const answers = ['482913', '111111', '482913']
  const r = await asOwner({
    home, port: 4300, env: {}, write: () => {}, owner: async () => 'ours', tailnet: { whois: async () => null, status: async () => ({ self: null as never, peers: [] }) },
    terminal: { isTTY: true, ask: async () => answers.shift()! },
    fetch: async (url, init) => {
      const path = new URL(url).pathname
      seen.push(`${path} ${new Headers(init?.headers).get('cookie') ?? '-'}`)
      if (path !== '/auth/pin') return Response.json({})
      return String(init?.body).includes('482913') ? new Response('{}', { headers: { 'set-cookie': `sya_session=s${++n}; Path=/` } }) : Response.json({}, { status: 403 })
    },
  }, authDir(home), 'try this', async (call, renew) => {
    const wrong = await renew()
    await call('/api/one')
    const right = await renew()
    await call('/api/two')
    return [wrong, right]
  })
  expect(r).toEqual({ ok: true, value: [{ ok: false, error: 'dashboard sign-in was refused' }, { ok: true }] })
  expect(seen).toEqual(['/auth/pin -', '/auth/pin -', '/api/one sya_session=s1', '/auth/pin -', '/auth/logout sya_session=s1', '/api/two sya_session=s2', '/auth/logout sya_session=s2'])
})
