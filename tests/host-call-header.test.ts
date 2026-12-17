// Every call one host makes to another says so (HOST_CALL): without it the other
// side takes it for somebody's browser.

import { expect } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import { fetchIdentity } from '../src/commands/discover.ts'
import { messageBotRemote } from '../src/commands/mail.ts'
import { HOST_CALL } from '../src/lib/access/host-credential.ts'
import { createRemoteChatProxy } from '../src/lib/channels/remote-chat-proxy.ts'
import { createRemoteFleet } from '../src/lib/channels/remote-fleet.ts'
// Skipped, with the reason, where this computer cannot do it (a job's sandbox): tests/helpers/capabilities.ts.
const { test } = needs('listen')

test('identity, mail, fleet and chat', async () => {
  const seen: [string, string | null][] = []
  const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: req => {
    seen.push([new URL(req.url).pathname, req.headers.get(Object.keys(HOST_CALL)[0]!)])
    return Response.json({})
  } })
  try {
    const peer = { name: 'hostb', ip: '127.0.0.1', port: server.port!, reachable: true, self: false, version: 'x', bots: [] }
    const port = server.port!
    await fetchIdentity('127.0.0.1', port, 2000).catch(() => null)
    await messageBotRemote('127.0.0.1', 'betabot', 'hi', { from: 'alphabot', port }).catch(() => null)
    await createRemoteFleet({ peers: async () => [peer as never] }).get()
    const proxy = createRemoteChatProxy({ resolvePeer: async () => peer as never })
    const url = (p: string) => new URL(`http://here/api/chat/betabot@hostb/${p}`)
    for (const [method, p] of [['GET', 'threads'], ['POST', 'threads'], ['GET', 'threads/voice'], ['POST', 'threads/voice/send'], ['GET', 'attachments/a.png']] as const) {
      await proxy.handle(new Request(url(p).href, { method, ...(method === 'POST' ? { body: '{"text":"x"}', headers: { 'content-type': 'application/json' } } : {}) }), url(p), { bot: 'betabot', host: 'hostb', address: 'betabot@hostb' }, p)
    }
  } finally { server.stop(true) }
  for (const p of ['/api/identity', '/api/mail', '/api/fleet', '/api/chat/betabot/threads', '/api/chat/betabot/threads/voice', '/api/chat/betabot/threads/voice/send']) expect([p, seen.some(([at]) => at === p)]).toEqual([p, true])
  expect(seen.filter(([, h]) => h !== 'host')).toEqual([])
})
