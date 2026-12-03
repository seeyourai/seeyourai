// Tests for the pure tailnet-parsing half of `seeyourai discover`. The
// network probe (fetch /healthz) isn't exercised here — parseTailscaleStatus is
// where the shape-handling risk lives.

import { describe, expect, test } from 'bun:test'
import { parseTailscaleStatus, formatDiscoverText, type DiscoverResult } from '../src/commands/discover.ts'

describe('parseTailscaleStatus', () => {
  const sample = {
    Self: {
      HostName: 'linuxbox',
      DNSName: 'linuxbox.tail1234.ts.net.',
      TailscaleIPs: ['100.101.102.104', 'fd7a:115c:a1e0::1:2'],
      OS: 'linux',
      Online: true,
    },
    Peer: {
      keyA: {
        HostName: 'Mia’s desktop',
        DNSName: 'alphabot.tail1234.ts.net.',
        TailscaleIPs: ['100.101.102.103', 'fd7a:115c:a1e0::1:3'],
        OS: 'macOS',
        Online: true,
      },
      keyB: {
        HostName: 'Phone',
        DNSName: 'phone.tail1234.ts.net.',
        TailscaleIPs: ['100.101.102.105'],
        OS: 'android',
        Online: false,
      },
    },
  }

  test('includes Self and every Peer, IPv4 only', () => {
    const nodes = parseTailscaleStatus(sample)
    expect(nodes.map(n => n.ip)).toEqual(['100.101.102.104', '100.101.102.103', '100.101.102.105'])
  })

  test('prefers the MagicDNS short label over the raw device hostname', () => {
    const nodes = parseTailscaleStatus(sample)
    // "Mia’s desktop" -> "alphabot" (first DNS label), not the HostName.
    expect(nodes.find(n => n.ip === '100.101.102.103')?.name).toBe('alphabot')
  })

  test('carries OS and online through', () => {
    const mini = parseTailscaleStatus(sample).find(n => n.ip === '100.101.102.103')
    expect(mini).toMatchObject({ os: 'macOS', online: true })
  })

  test('falls back to HostName when DNSName is absent', () => {
    const nodes = parseTailscaleStatus({ Self: { HostName: 'bare-host', TailscaleIPs: ['100.1.2.3'], OS: 'linux' } })
    expect(nodes[0]?.name).toBe('bare-host')
  })

  test('drops nodes with no IPv4 address', () => {
    const nodes = parseTailscaleStatus({ Peer: { k: { HostName: 'v6only', TailscaleIPs: ['fd7a::1'], OS: 'linux' } } })
    expect(nodes).toEqual([])
  })

  test('tolerates garbage input', () => {
    expect(parseTailscaleStatus(null)).toEqual([])
    expect(parseTailscaleStatus('nope')).toEqual([])
    expect(parseTailscaleStatus({})).toEqual([])
  })
})

describe('formatDiscoverText', () => {
  test('summarizes reachable instances and pluralizes correctly', () => {
    const results: DiscoverResult[] = [
      { name: 'linuxbox', ip: '100.101.102.104', os: 'linux', online: true, port: 4300, reachable: true, version: '0.1.0-dev', rttMs: 3 },
      { name: 'alphabot', ip: '100.101.102.103', os: 'macOS', online: true, port: 4300, reachable: true, version: '0.1.0-dev', rttMs: 82 },
    ]
    const out = formatDiscoverText(results, 4300)
    expect(out).toContain('2 seeyourai instances up on :4300')
    expect(out).toContain('http://100.101.102.103:4300/')
  })

  test('reports nothing found', () => {
    expect(formatDiscoverText([], 4300)).toContain('no seeyourai instances found')
  })
})
