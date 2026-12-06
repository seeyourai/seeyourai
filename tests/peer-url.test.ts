// The https address a computer reports for its dashboard is accepted in one shape only
// (lib/access/peer-url.ts), and a bad one is dropped on the way through discovery.

import { describe, expect, test } from 'bun:test'
import { PEER_URL_MAX, peerDashboardUrl, peerUrlFor } from '../src/lib/access/peer-url.ts'
import { discoverPeers, parseTailscaleStatus, type PeerRecord } from '../src/commands/discover.ts'
import { createRemoteServices } from '../src/commands/remote-services.ts'
import { webRoute } from '../src/commands/web-routes.ts'
import type { VoiceService } from '../src/lib/voice/voice.ts'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

describe('peerDashboardUrl', () => {
  const ok: [unknown, string][] = [
    ['https://demo.example.ts.net', 'https://demo.example.ts.net'],
    ['https://demo.example.ts.net/', 'https://demo.example.ts.net'],
    ['https://demo.example.ts.net:4301', 'https://demo.example.ts.net:4301'],
    ['https://demo.example.ts.net:4301/', 'https://demo.example.ts.net:4301'],
    ['https://a-b.c1.example.com', 'https://a-b.c1.example.com'],
  ]
  for (const [raw, want] of ok) test(`accepts ${String(raw)}`, () => expect(peerDashboardUrl(raw)).toBe(want))

  const bad: [string, unknown][] = [
    ['http scheme', 'http://demo.example.ts.net'],
    ['other scheme', 'javascript:alert(1)'],
    ['no scheme', 'demo.example.ts.net'],
    ['IPv4 host', 'https://10.0.0.7:4300'],
    ['IPv4 in hex', 'https://0x7f.1'],
    ['IPv6 host', 'https://[::1]'],
    ['bare name', 'https://localhost'],
    ['credentials', 'https://user:pw@demo.example.ts.net'],
    ['user only', 'https://user@demo.example.ts.net'],
    ['path', 'https://demo.example.ts.net/login'],
    ['query', 'https://demo.example.ts.net?x=1'],
    ['fragment', 'https://demo.example.ts.net#x'],
    ['upper case', 'https://Demo.Example.ts.net'],
    ['space', 'https://demo.example.ts.net '],
    ['backslash', 'https://demo.example.ts.net\\@evil.example.com'],
    ['default port spelled out', 'https://demo.example.ts.net:443'],
    ['empty', ''],
    ['number', 42],
    ['object', { toString: () => 'https://demo.example.ts.net' }],
    ['null', null],
    ['undefined', undefined],
    ['over long', `https://${'a'.repeat(PEER_URL_MAX)}.example.com`],
  ]
  for (const [why, raw] of bad) test(`drops ${why}`, () => expect(peerDashboardUrl(raw)).toBeNull())
})

describe('peerUrlFor', () => {
  const host = 'demo.example.ts.net'
  test('the computer\'s own name is accepted, in any case, with or without a trailing dot', () => {
    expect(peerUrlFor('https://demo.example.ts.net:4301', host)).toBe('https://demo.example.ts.net:4301')
    expect(peerUrlFor('https://demo.example.ts.net', 'Demo.Example.ts.net.')).toBe('https://demo.example.ts.net')
  })
  test('another name, a sub-domain, a parent or a look-alike is not', () => {
    expect(peerUrlFor('https://other.example.ts.net', host)).toBeNull()
    expect(peerUrlFor('https://x.demo.example.ts.net', host)).toBeNull()
    expect(peerUrlFor('https://example.ts.net', host)).toBeNull()
    expect(peerUrlFor('https://demo.example.ts.net.evil.example.com', host)).toBeNull()
  })
  test('with no name expected there is nothing to hold it to', () => {
    for (const none of [undefined, null, '', '.']) expect(peerUrlFor('https://demo.example.ts.net', none)).toBeNull()
  })
  test('a bad shape is still refused', () => {
    expect(peerUrlFor('http://demo.example.ts.net', host)).toBeNull()
    expect(peerUrlFor('https://demo.example.ts.net/x', host)).toBeNull()
  })
})

describe('discoverPeers', () => {
  test('keeps a good url and drops a bad one, from what the peer said', async () => {
    const said: Record<string, unknown> = { '10.0.0.1': 'https://one.example.ts.net', '10.0.0.2': 'http://10.0.0.2:4300', '10.0.0.3': undefined, '10.0.0.4': 'https://elsewhere.example.com', '10.0.0.5': 'https://five.example.ts.net' }
    const real = globalThis.fetch
    globalThis.fetch = (async (input: string | URL | Request) => {
      const u = new URL(String(input))
      if (u.pathname === '/healthz') return Response.json({ service: 'seeyourai', version: '1.0.0' })
      return Response.json({ service: 'seeyourai', version: '1.0.0', hostname: u.hostname, bots: [], url: said[u.hostname] })
    }) as typeof fetch
    try {
      const peers = await discoverPeers({
        port: 4300,
        seeyouraiHome: mkdtempSync(join(tmpdir(), 'peer-url-')),
        // Node 5 has no tailnet name from Tailscale, so what it says cannot be held to anything.
        nodes: async () => Object.keys(said).map(ip => ({ name: `n${ip.slice(-1)}`, ip, os: 'linux', ...(ip.endsWith('5') ? {} : { dns: `${['', 'one', 'two', 'three', 'four'][Number(ip.slice(-1))]}.example.ts.net` }) })),
      })
      const byIp = Object.fromEntries(peers.map(p => [p.ip, p.url]))
      expect(byIp).toEqual({ '10.0.0.1': 'https://one.example.ts.net', '10.0.0.2': undefined, '10.0.0.3': undefined, '10.0.0.4': undefined, '10.0.0.5': undefined })
    } finally {
      globalThis.fetch = real
    }
  })
})

describe('the routes', () => {
  const voice = { availability: () => ({ transcribe: { ok: false, missing: [] }, speak: { ok: false, voices: [] } }), pending: 0, close: async () => {} } as unknown as VoiceService
  const peer = (name: string, url?: unknown, dns = `${name}.example.ts.net`): PeerRecord => ({ name, dns, ip: '100.64.0.9', os: 'linux', port: 4300, reachable: true, version: '1', bots: [], ...(url === undefined ? {} : { url }) } as PeerRecord)

  test('/api/peers passes a good url through and drops a bad one', async () => {
    const home = mkdtempSync(join(tmpdir(), 'peer-url-'))
    const remote = createRemoteServices({
      port: 4300, seeyouraiHome: home, now: () => 0, remotePeers: async () => [],
      findComputers: async () => [peer('good', 'https://good.example.ts.net'), peer('http', 'http://good.example.ts.net'), peer('ip', 'https://100.64.0.9:4301'), peer('other', 'https://good.example.ts.net'), peer('noname', 'https://noname.example.ts.net', ''), peer('none')],
    })
    const web = webRoute({ port: 0, seeyouraiHome: home, hasSession: async () => false, voice, remote })
    const body = (await (await web(new Request('http://h/api/peers')))!.json()) as { peers: { name: string; url?: string }[] }
    expect(Object.fromEntries(body.peers.map(p => [p.name, p.url]))).toEqual({ good: 'https://good.example.ts.net', http: undefined, ip: undefined, other: undefined, noname: undefined, none: undefined })
  })

  test('/api/identity reports this computer\'s address when it has one, and no field when it has none', async () => {
    const home = mkdtempSync(join(tmpdir(), 'peer-url-'))
    const remote = createRemoteServices({ port: 4300, seeyouraiHome: home, findComputers: async () => [], now: () => 0, remotePeers: async () => [] })
    const ask = async (ownUrl: (() => string | null) | undefined) => {
      const web = webRoute({ port: 0, seeyouraiHome: home, hasSession: async () => false, voice, remote, ownUrl })
      return (await (await web(new Request('http://localhost/api/identity', { headers: { host: 'localhost' } }), { peerIp: '127.0.0.1' }))!.json()) as Record<string, unknown>
    }
    expect((await ask(() => 'https://me.example.ts.net')).url).toBe('https://me.example.ts.net')
    expect('url' in (await ask(() => null))).toBe(false)
    expect('url' in (await ask(undefined))).toBe(false)
  })
})

describe('parseTailscaleStatus', () => {
  test('carries each node\'s own tailnet name, lower case, no trailing dot; none when Tailscale gave none', () => {
    const nodes = parseTailscaleStatus({
      Self: { HostName: 'a', DNSName: 'Alpha.Example.ts.net.', TailscaleIPs: ['100.64.0.1'] },
      Peer: { k: { HostName: 'b', TailscaleIPs: ['100.64.0.2'] } },
    })
    expect(nodes.map(n => n.dns)).toEqual(['alpha.example.ts.net', undefined])
  })
})
