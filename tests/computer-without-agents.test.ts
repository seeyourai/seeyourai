// A computer on the network that answers but does not share its agents: GET /api/peers has it without `bots`
// (commands/discover.ts, fetchIdentity null). One such computer must not take the Computers page down.

import { afterEach, expect, test } from 'bun:test'

import { discoverPeers, parseTailscaleStatus, type PeerNode } from '../src/commands/discover.ts'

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

const node = (name: string, ip: string, extra: Partial<PeerNode> = {}): PeerNode => ({ name, ip, os: 'macOS', online: true, ...extra })

/** discoverPeers over one made-up computer whose /api/identity answers with `identity`. */
async function ask(identity: () => Response, extra: Partial<PeerNode> = {}) {
  globalThis.fetch = (async (url: string) => String(url).endsWith('/healthz') ? Response.json({ service: 'seeyourai' }) : identity()) as unknown as typeof fetch
  const [peer] = await discoverPeers({ port: 4300, seeyouraiHome: '/nonexistent-example-home', nodes: async () => [node('demo-mac', '192.0.2.2', extra)] })
  return peer!
}

test('discovery keeps why a computer gave no agents, as a fixed word and never its text', async () => {
  const no = (status: number) => () => Response.json({ error: 'text from the other computer' }, { status })
  const said = console.error
  console.error = () => {}
  try {
    const refused = await ask(no(401))
    expect(refused.notSharing).toBe('not-listed')
    expect('bots' in refused).toBe(false)
    expect(JSON.stringify(refused)).not.toContain('text from')
    expect((await ask(no(401), { cannotList: 'other-account' })).notSharing).toBe('other-account')
    expect((await ask(no(401), { cannotList: 'tagged' })).notSharing).toBe('tagged')
    expect((await ask(no(403))).notSharing).toBe('no-answer')
    expect((await ask(no(404))).notSharing).toBe('no-answer')
    expect((await ask(() => { throw new Error('timed out') })).notSharing).toBe('no-answer')
  } finally {
    console.error = said
  }
})

test('a computer that shares its agents has no reason, and no account fact leaks into its record', async () => {
  const peer = await ask(() => Response.json({ service: 'seeyourai', bots: [{ name: 'helperbot', status: 'RUNNING' }] }), { cannotList: 'other-account' })
  expect(peer.bots?.map(b => b.name)).toEqual(['helperbot'])
  expect('notSharing' in peer).toBe(false)
  expect('cannotList' in peer).toBe(false)
})

test("Tailscale's status says which computers could not list this one", () => {
  const n = (name: string, UserID: number, Tags?: string[]) => ({ HostName: name, TailscaleIPs: ['192.0.2.9'], UserID, ...(Tags ? { Tags } : {}) })
  const nodes = parseTailscaleStatus({ Self: n('demo-host', 1), Peer: { a: n('demo-mac', 1), b: n('demo-linux', 2), c: n('demo-box', 1, ['tag:demo']) } })
  expect(nodes.map(x => x.cannotList)).toEqual([undefined, undefined, 'other-account', 'tagged'])
})

test('the card line names the next step, and says nothing for a computer that shares', async () => {
  const { sharingLine } = await import(OVERVIEW)
  const peer = { name: 'demo-mac', reachable: true, self: false }
  expect(sharingLine({ ...peer, notSharing: 'not-listed' }, 'demo-host')).toContain('On demo-mac, run: seeyourai auth hosts add demo-host')
  expect(sharingLine({ ...peer, notSharing: 'not-listed' }, undefined)).toContain("hosts add <this computer's name>")
  expect(sharingLine({ ...peer, notSharing: 'other-account' }, 'demo-host')).toContain('working as a worker is')
  expect(sharingLine({ ...peer, notSharing: 'other-account' }, 'demo-host')).not.toContain('hosts add')
  expect(sharingLine({ ...peer, notSharing: 'tagged' }, 'demo-host')).not.toContain('hosts add')
  expect(sharingLine({ ...peer, notSharing: 'no-answer' }, 'demo-host')).toBeNull()
  expect(sharingLine(peer, 'demo-host')).toBeNull()
  expect(sharingLine({ ...peer, reachable: false, notSharing: 'not-listed' }, 'demo-host')).toBeNull()
})
