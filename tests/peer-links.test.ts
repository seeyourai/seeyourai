// Links from the other computers: merged beside this host's own, each pointed at the host it
// lives on, and a peer that is slow, old or broken is named and skipped.

import { describe, expect, test } from 'bun:test'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { webRoute } from '../src/commands/web-routes.ts'
import { HOST_CALL, hostRoute } from '../src/lib/access/host-credential.ts'
import { createPeerLinks, parsePeerLinks, pointLinkAtHost } from '../src/lib/bot/peer-links.ts'
import { mkdtempSync } from './tmp'

const peer = (name: string, ip: string) => ({ name, ip, port: 4300, reachable: true, self: false, bots: [] })
const demo = peer('demo-host', '100.64.0.7')

const answer = (bots: unknown) => async () => Response.json({ bots })
const helperBot = {
  bot: 'helperbot', path: '/home/x/helperbot/links.json', present: true, problems: [],
  links: [
    { label: 'Preview', url: 'http://demo-host.example:5173/app', hostRelative: true, probeUrl: 'http://127.0.0.1:5173/app', ok: true, status: 200, embed: 'http://demo-host.example:5173/app', height: 400, image: '/api/bot-asset?bot=helperbot&path=shot.png' },
    { label: 'Docs', url: 'http://192.0.2.50:8080/', hostRelative: false, ok: null },
    { label: 'Evil', url: 'javascript:alert(1)', hostRelative: false },
  ],
}

describe('pointing a link at its host', () => {
  test('a host-relative link takes the address we reached the peer on; the embed moves with it', () => {
    const l = pointLinkAtHost(helperBot.links[0], '100.64.0.7')!
    expect(l.url).toBe('http://100.64.0.7:5173/app')
    expect(l.embed).toBe('http://100.64.0.7:5173/app')
    // Absolute for the page: the viewer's own hostname must not be swapped in.
    expect(l.hostRelative).toBe(false)
    expect(l.ok).toBe(true)
    expect(l.height).toBe(400)
    // A path in the peer's own folder is not served from here.
    expect(l.image).toBeNull()
  })

  test('a link with a full URL of its own is left as declared, and a non-http one is dropped', () => {
    expect(pointLinkAtHost(helperBot.links[1], '100.64.0.7')!.url).toBe('http://192.0.2.50:8080/')
    expect(pointLinkAtHost(helperBot.links[2], '100.64.0.7')).toBeNull()
    expect(pointLinkAtHost('nope', '100.64.0.7')).toBeNull()
  })

  test('bad bot names and empty bots are dropped, local paths never come through', () => {
    const out = parsePeerLinks({ bots: [helperBot, { bot: 'x@evil', links: helperBot.links }, { bot: 'quietbot', links: [] }] }, 'demo-host', '100.64.0.7')!
    expect(out.map(b => b.bot)).toEqual(['helperbot'])
    expect(out[0]!.host).toBe('demo-host')
    expect(out[0]!.path).toBe('')
    expect(out[0]!.links.map(l => l.label)).toEqual(['Preview', 'Docs'])
    expect(parsePeerLinks({ error: 'x' }, 'demo-host', '100.64.0.7')).toBeNull()
  })
})

describe('asking the other computers', () => {
  test('merges every answering peer, with the host-call header and local=1', async () => {
    const seen: { url: string; call: string | null }[] = []
    const links = createPeerLinks({
      peers: async () => [demo, peer('other-host', '100.64.0.8')],
      fetch: async (url, init) => {
        seen.push({ url, call: new Headers(init?.headers).get(Object.keys(HOST_CALL)[0]!) })
        return Response.json({ bots: [url.includes('100.64.0.7') ? helperBot : { ...helperBot, bot: 'otherbot' }] })
      },
    })
    const r = await links.get({ probe: true })
    expect(r.bots.map(b => `${b.bot}@${b.host}`)).toEqual(['helperbot@demo-host', 'otherbot@other-host'])
    expect(r.hosts).toEqual([{ host: 'demo-host', reachable: true }, { host: 'other-host', reachable: true }])
    expect(seen.map(s => s.url)).toEqual(['http://100.64.0.7:4300/api/links?local=1&probe=1', 'http://100.64.0.8:4300/api/links?local=1&probe=1'])
    expect(seen.every(s => s.call === 'host')).toBe(true)
  })

  test('a timeout, an old peer and a broken answer are named, never thrown, and leave the others', async () => {
    const links = createPeerLinks({
      peers: async () => [peer('slow-host', '100.64.0.9'), peer('old-host', '100.64.0.10'), peer('odd-host', '100.64.0.11'), demo, { ...peer('gone-host', '100.64.0.12'), reachable: false }, { ...peer('self-host', '100.64.0.13'), self: true }],
      fetch: async url => {
        if (url.includes('100.64.0.9')) throw Object.assign(new Error('aborted'), { name: 'TimeoutError' })
        if (url.includes('100.64.0.10')) return new Response('{"error":"sign-in is required"}', { status: 401 })
        if (url.includes('100.64.0.11')) return new Response('not json')
        return answer([helperBot])()
      },
    })
    const r = await links.get()
    expect(r.bots.map(b => b.bot)).toEqual(['helperbot'])
    expect(r.hosts).toEqual([
      { host: 'slow-host', reachable: false, error: 'did not answer in time' },
      { host: 'old-host', reachable: false, error: 'does not share its links (older version?)' },
      { host: 'odd-host', reachable: false, error: 'does not share its links (older version?)' },
      { host: 'demo-host', reachable: true },
    ])
  })

  test('peer discovery failing gives no links and no error', async () => {
    const links = createPeerLinks({ peers: async () => { throw new Error('no tailscale') } })
    expect(await links.get()).toEqual({ bots: [], hosts: [] })
  })
})

describe('the route', () => {
  test('/api/links?fleet=1 adds the peers; without it, or from a peer (local=1), it does not ask', async () => {
    const home = mkdtempSync(join(tmpdir(), 'syai-peer-links-'))
    try {
      mkdirSync(join(home, 'bots'))
      mkdirSync(join(home, 'brains', 'alpha'), { recursive: true })
      writeFileSync(join(home, 'brains', 'alpha', 'AGENTS.md'), '# alpha\n')
      writeFileSync(join(home, 'brains', 'alpha', 'links.json'), JSON.stringify([{ label: 'Site', port: 5173 }]))
      writeFileSync(join(home, 'bots', 'alpha.env'), `BOT_DIR=${home}/brains/alpha\n`)
      let asked = 0
      const route = webRoute({
        port: 0, seeyouraiHome: home, botsDir: join(home, 'bots'), hasSession: () => false,
        remotePeers: async () => [demo], remoteFetch: async () => { asked++; return answer([helperBot])() },
      } as never)
      const get = async (q: string) => (await route(new Request(`http://127.0.0.1:4300/api/links${q}`, { headers: { host: '127.0.0.1:4300' } }), { peerIp: '127.0.0.1' } as never))!.json() as Promise<Record<string, unknown>>
      const plain = await get('')
      expect(plain.remote).toBeUndefined()
      expect(asked).toBe(0)
      expect(await get('?local=1&fleet=1')).not.toHaveProperty('remote')
      expect(asked).toBe(0)
      const fleet = await get('?fleet=1')
      expect((fleet.remote as { bot: string; host: string }[]).map(b => `${b.bot}@${b.host}`)).toEqual(['helperbot@demo-host'])
      expect((fleet.bots as { bot: string }[]).map(b => b.bot)).toEqual(['alpha'])
      expect(asked).toBe(1)
    } finally { rmSync(home, { recursive: true, force: true }) }
  })

  test('another computer may read /api/links?local=1 and nothing wider', () => {
    const r = (q: string, m = 'GET') => hostRoute(m, new URL(`http://x/api/links${q}`))
    expect(r('?local=1')).toBe('describe')
    expect(r('?local=1&probe=1')).toBe('describe')
    expect([r(''), r('?fleet=1'), r('?local=1&bot=helperbot'), r('?local=1', 'POST')]).toEqual([null, null, null, null])
  })
})
