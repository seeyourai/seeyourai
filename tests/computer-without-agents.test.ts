// A computer on the network that answers but does not share its agents: GET /api/peers has it without `bots`
// (commands/discover.ts, fetchIdentity null). One such computer must not take the Computers page down.

import { afterEach, expect, test } from 'bun:test'

const realFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = realFetch })

// By a computed path: the page's code is typechecked by its own tsconfig.
const API: string = '../src/ui/api.ts'
const OVERVIEW: string = '../src/ui/computer-overview.ts'
const base = { os: 'macOS', online: true, reachable: true, port: 4300, version: '1.0.0', rttMs: 5 }

test('a computer that shares no agents is listed with none, next to the others', async () => {
  const { api } = await import(API)
  const { summarize } = await import(OVERVIEW)
  globalThis.fetch = (async () => Response.json({ peers: [
    { ...base, name: 'demo-host', ip: '192.0.2.1', self: true, hostname: 'demo-host.local', bots: [{ name: 'helperbot', status: 'RUNNING' }] },
    { ...base, name: 'demo-new', ip: '192.0.2.2', self: false },
  ] })) as unknown as typeof fetch
  const { peers } = await api.peers()
  expect(peers.map((p: { bots: { name: string }[] }) => p.bots.map(b => b.name))).toEqual([['helperbot'], []])
  expect(summarize(peers, [], [], [], Date.now()).length).toBe(2)
})
