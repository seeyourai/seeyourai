// The network perimeter that fronts the daemon. Unit tests for the predicate,
// plus a real end-to-end refusal through Bun.serve — because the whole point of
// this gate is that it sits ABOVE the router, and a predicate that is correct in
// isolation but wired in the wrong place protects nothing.

import { describe, expect, test } from 'bun:test'
import { needs } from './helpers/capabilities.ts'
import { inCidr, judgePeer, parseTrustedCidrs, peerAccessFromEnv } from '../src/lib/access/peer-access.ts'
import { startDaemon, type DaemonServer } from '../src/commands/daemon.ts'
import { mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtemp } from './tmp'

describe('judgePeer', () => {
  test('trusts loopback in every spelling Bun might report', () => {
    for (const ip of ['127.0.0.1', '127.1.2.3', '::1', '::ffff:127.0.0.1']) {
      expect(judgePeer(ip).trusted).toBe(true)
    }
  })

  test('trusts the tailnet CGNAT range and the Tailscale IPv6 ULA', () => {
    // Addresses in the tailnet range, plus its edges.
    for (const ip of ['100.101.102.103', '100.101.102.105', '100.64.0.0', '100.127.255.255', 'fd7a:115c:a1e0::1']) {
      expect(judgePeer(ip).trusted).toBe(true)
    }
  })

  test('refuses the LAN — the address class that must not read a bot token', () => {
    for (const ip of ['192.168.0.35', '192.168.1.10', '10.0.0.5', '172.16.4.4', '8.8.8.8']) {
      const v = judgePeer(ip)
      expect(v.trusted).toBe(false)
      expect(v.reason).toBe('untrusted')
    }
  })

  test('100.x outside /10 is NOT the tailnet — the off-by-one that would open the gate', () => {
    // 100.64.0.0/10 stops at 100.127.x. 100.128.x and 100.63.x are public
    // internet space; treating the whole 100/8 as trusted would be a real hole.
    expect(judgePeer('100.63.255.255').trusted).toBe(false)
    expect(judgePeer('100.128.0.1').trusted).toBe(false)
  })

  test('fails closed when the source address is unknown', () => {
    expect(judgePeer(undefined).trusted).toBe(false)
    expect(judgePeer(undefined).reason).toBe('unknown-peer')
    expect(judgePeer('').trusted).toBe(false)
    expect(judgePeer('not-an-ip').trusted).toBe(false)
  })

  test('rejects malformed dotted-quads rather than coercing them', () => {
    // A permissive Number() parse would read "100.064.0.1" as octal-ish or
    // "100.64.0.1extra" as a match; both must be refused, not normalized.
    expect(judgePeer('100.064.0.1').trusted).toBe(false)
    expect(judgePeer('100.64.0.1.5').trusted).toBe(false)
    expect(judgePeer('100.999.0.1').trusted).toBe(false)
  })

  test('extra CIDRs open exactly what they name and nothing more', () => {
    const opts = { extraCidrs: '192.168.1.0/24' }
    expect(judgePeer('192.168.1.35', opts).reason).toBe('configured')
    expect(judgePeer('192.168.2.35', opts).trusted).toBe(false)
  })

  test('the allow-any escape hatch is explicit and total', () => {
    expect(judgePeer('8.8.8.8', { allowAny: true }).trusted).toBe(true)
    expect(judgePeer(undefined, { allowAny: true }).trusted).toBe(true)
  })

  test('reads its configuration from the environment', () => {
    expect(peerAccessFromEnv({}).allowAny).toBe(false)
    expect(peerAccessFromEnv({ SEEYOURAI_ALLOW_ANY_PEER: '1' }).allowAny).toBe(true)
    // Only the exact string "1" — a stray "0"/"false" must not disable the gate.
    expect(peerAccessFromEnv({ SEEYOURAI_ALLOW_ANY_PEER: 'false' }).allowAny).toBe(false)
    expect(peerAccessFromEnv({ SEEYOURAI_TRUSTED_CIDRS: '10.0.0.0/8' }).extraCidrs).toBe('10.0.0.0/8')
    // Loopback trust is opt-OUT: absent config must leave on-host tooling working.
    expect(peerAccessFromEnv({}).trustLoopback).toBe(true)
    expect(peerAccessFromEnv({ SEEYOURAI_TRUST_LOOPBACK: '0' }).trustLoopback).toBe(false)
  })
})

describe('inCidr', () => {
  test('matches on prefix length, including the /0 and /32 edges', () => {
    expect(inCidr('10.1.2.3', '10.0.0.0/8')).toBe(true)
    expect(inCidr('11.1.2.3', '10.0.0.0/8')).toBe(false)
    expect(inCidr('10.1.2.3', '10.1.2.3/32')).toBe(true)
    expect(inCidr('10.1.2.4', '10.1.2.3/32')).toBe(false)
    expect(inCidr('1.2.3.4', '0.0.0.0/0')).toBe(true)
    expect(inCidr('10.1.2.3', '10.0.0.0')).toBe(false) // bare address == /32
  })

  test('ignores garbage instead of throwing', () => {
    expect(inCidr('10.1.2.3', 'nonsense')).toBe(false)
    expect(inCidr('10.1.2.3', '10.0.0.0/99')).toBe(false)
  })
})

needs('listen').describe('the gate as actually wired into the daemon', () => {
  async function daemon(peerAccess: Parameters<typeof startDaemon>[0]['peerAccess']): Promise<DaemonServer> {
    const base = await mkdtemp(join(tmpdir(), 'syai-peer-'))
    await mkdir(join(base, 'bots', 'weatherbot'), { recursive: true })
    await writeFile(join(base, 'bots', 'weatherbot', 'CLAUDE.md'), '# weatherbot\n')
    return startDaemon({
      port: 0,
      hostname: '127.0.0.1',
      botsDir: join(base, 'bots'),
      seeyouraiHome: base,
      hasSession: async () => false,
      version: 'test-peer',
      peerAccess,
    })
  }

  test('loopback still reaches the API — the gate must not lock the operator out', async () => {
    const s = await daemon({})
    try {
      const r = await fetch(`${s.url}/api/schedules`)
      expect(r.status).toBe(200)
    } finally {
      s.stop()
    }
  })

  test('/healthz answers even to a refused caller, so "blocked" and "dead" stay distinguishable', async () => {
    const s = await daemon({ trustLoopback: false })
    try {
      const health = await fetch(`${s.url}/healthz`)
      expect(health.status).toBe(200)
      expect(((await health.json()) as { ok: boolean }).ok).toBe(true)
    } finally {
      s.stop()
    }
  })

  test('an off-perimeter caller gets 403 and NO token from the config-reveal route', async () => {
    // trustLoopback:false makes this local request genuinely untrusted, so the
    // real Bun.serve path runs the real gate. The assertion that matters is not
    // the status code but the body: this route can reveal a
    // live Telegram bot token.
    const s = await daemon({ trustLoopback: false })
    try {
      const r = await fetch(`${s.url}/api/bot/weatherbot/config?reveal=1`)
      expect(r.status).toBe(403)
      const body = await r.text()
      expect(body).not.toContain('TELEGRAM')
      expect(body).not.toContain('entries')
    } finally {
      s.stop()
    }
  })

  test('the gate covers the surfaces that bypass the HTTP router', async () => {
    // /mcp and the two WebSocket upgrades are matched in daemon.ts BEFORE web()
    // is called. A gate installed in the router would leave all three open, so
    // these assertions are the ones that would catch it being wired too low.
    const s = await daemon({ trustLoopback: false })
    try {
      for (const path of ['/mcp', '/ws/chat/weatherbot/main', '/ws/chat/weatherbot@otherhost/main']) {
        const r = await fetch(`${s.url}${path}`, { method: path === '/mcp' ? 'POST' : 'GET' })
        expect(r.status).toBe(403)
      }
    } finally {
      s.stop()
    }
  })

  test('a write to BOT_CMD is refused — the path from "reachable" to "shell as the operator"', async () => {
    const s = await daemon({ trustLoopback: false })
    try {
      const r = await fetch(`${s.url}/api/bot/weatherbot/config`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ key: 'BOT_CMD', value: 'touch /tmp/pwned' }),
      })
      expect(r.status).toBe(403)
    } finally {
      s.stop()
    }
  })
})

describe('trusted-CIDR entries carry labels', () => {
  // An allowlist you cannot annotate is one you cannot audit: six months on,
  // "192.0.2.30/32" is an address, not a decision.
  test('a # label is stripped, and the address still matches', () => {
    const raw = '192.0.2.30/32 # laptop\n192.0.2.55/32 # phone'
    expect(parseTrustedCidrs(raw).cidrs).toEqual(['192.0.2.30/32', '192.0.2.55/32'])
    expect(judgePeer('192.0.2.55', { extraCidrs: raw })).toEqual({ trusted: true, reason: 'configured' })
    expect(judgePeer('192.0.2.31', { extraCidrs: raw }).trusted).toBe(false)
  })

  // A label is prose and prose has commas, so
  // a comment that stopped at the next comma turned "# laptop, temporary"
  // into a bogus entry. The comment must run to end of LINE.
  test('a comma inside a label stays inside the label', () => {
    const { cidrs, invalid } = parseTrustedCidrs('192.0.2.30/32 # laptop, temporary, remove later')
    expect(cidrs).toEqual(['192.0.2.30/32'])
    expect(invalid).toEqual([])
  })

  test('newlines separate entries too, and a whole-line comment is not an entry', () => {
    const { cidrs, invalid } = parseTrustedCidrs('# devices\n192.168.1.5/32\n\n192.168.2.0/24 # guest net')
    expect(cidrs).toEqual(['192.168.1.5/32', '192.168.2.0/24'])
    expect(invalid).toEqual([])
  })

  test('an unlabelled comma-separated list still works — nobody has to relearn the format', () => {
    expect(parseTrustedCidrs('192.168.1.5/32, 10.0.0.0/8').cidrs).toEqual(['192.168.1.5/32', '10.0.0.0/8'])
  })

  // A parser that does .filter(Boolean)
  // drops anything unparseable without a word, so a typo revokes a device's
  // access invisibly. Unparseable entries must come back so the daemon can shout.
  test('an unparseable entry is reported, not silently swallowed', () => {
    const { cidrs, invalid } = parseTrustedCidrs('192.168.1.5/32, 192.168.1.999/32, not-an-ip, 10.0.0.0/33')
    expect(cidrs).toEqual(['192.168.1.5/32'])
    expect(invalid).toEqual(['192.168.1.999/32', 'not-an-ip', '10.0.0.0/33'])
  })

  test('a labelled entry does not accidentally widen the perimeter', () => {
    // "# 0.0.0.0/0" in a comment must stay a comment.
    const raw = '192.0.2.55/32 # was 0.0.0.0/0 before we locked it down'
    expect(judgePeer('8.8.8.8', { extraCidrs: raw }).trusted).toBe(false)
  })
})
