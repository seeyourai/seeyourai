// Tests for IPv4 address extraction across the tools the harness falls back
// through — iproute2 (`ip`), net-tools/BSD (`ifconfig`), and `hostname -I`.

import { describe, expect, test } from 'bun:test'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { bhBotHeadModelChannels, parseInetAddrs } from '../src/lib/system/system-info.ts'
import { mkdtemp } from './tmp'

describe('parseInetAddrs', () => {
  test('parses `ip -o -4 addr show`, stripping the CIDR and ignoring broadcast', () => {
    const out = [
      '1: lo    inet 127.0.0.1/8 scope host lo\\       valid_lft forever preferred_lft forever',
      '2: wlp3s0    inet 192.0.2.52/24 brd 192.0.2.255 scope global dynamic wlp3s0\\       valid_lft 49289sec',
      '5: tailscale0    inet 100.101.102.104/32 scope global tailscale0\\       valid_lft forever',
    ].join('\n')
    // 192.0.2.255 is a broadcast (brd), not a host address — must not appear.
    expect(parseInetAddrs(out)).toEqual(['127.0.0.1', '192.0.2.52', '100.101.102.104'])
  })

  test('parses BSD/macOS ifconfig "inet 1.2.3.4 netmask …"', () => {
    const out = [
      'lo0: flags=8049<UP,LOOPBACK> mtu 16384',
      '\tinet 127.0.0.1 netmask 0xff000000',
      'en0: flags=8863<UP,BROADCAST> mtu 1500',
      '\tinet 192.168.1.20 netmask 0xffffff00 broadcast 192.168.1.255',
    ].join('\n')
    expect(parseInetAddrs(out)).toEqual(['127.0.0.1', '192.168.1.20'])
  })

  test('parses old-style Linux ifconfig "inet addr:1.2.3.4"', () => {
    const out = 'eth0      Link encap:Ethernet\n          inet addr:10.0.0.5  Bcast:10.0.0.255  Mask:255.255.255.0'
    expect(parseInetAddrs(out)).toEqual(['10.0.0.5'])
  })

  test('parses the bare `hostname -I` list (no inet marker)', () => {
    // IPv6 tokens are dropped; only IPv4 hosts survive.
    const out = '192.0.2.52 192.0.2.32 100.101.102.104 fd00:1:2:3:4:5:6:7'
    expect(parseInetAddrs(out)).toEqual(['192.0.2.52', '192.0.2.32', '100.101.102.104'])
  })

  test('returns [] for empty/garbage output', () => {
    expect(parseInetAddrs('')).toEqual([])
    expect(parseInetAddrs('no addresses here')).toEqual([])
  })
})

describe('bhBotHeadModelChannels: the Channels line', () => {
  const channelsFor = async (botCmd: string) => {
    const home = await mkdtemp(join(tmpdir(), 'syai-info-'))
    try {
      await mkdir(join(home, 'bots'), { recursive: true })
      await writeFile(join(home, 'bots', 'helperbot.env'), `BOT_CMD="${botCmd}"\n`)
      return (await bhBotHeadModelChannels(join(home, 'nowhere'), 'helperbot', home)).channels
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  }

  test('lists server: channels as well as plugin: ones', async () => {
    expect(await channelsFor('claude --dangerously-load-development-channels server:mail server:web server:telegram'))
      .toBe('server:mail, server:web, server:telegram')
    expect(await channelsFor('claude --channels plugin:telegram@claude-plugins-official --dangerously-load-development-channels server:mail'))
      .toBe('plugin:telegram@claude-plugins-official, server:mail')
  })

  test('says (none) only when there really is none', async () => {
    expect(await channelsFor('claude --model opus')).toBe('(none)')
  })
})
