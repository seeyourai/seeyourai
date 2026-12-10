// How a bot's .mcp.json starts a channel server: bun and the file from a checkout, the binary
// itself from a compiled install. Both forms must be found again: as a stale entry to
// replace, and as the running process that shows a channel is up.
import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { CHANNEL_SERVERS, channelServerSpec, isChannelServerSpec, mailServerSpec, missingChannelServer, runsChannelServer, schedulerServerSpec, webServerSpec } from '../src/lib/channels/channel-setup.ts'
import { webServerSpec as providerWebSpec } from '../src/commands/bot-provider.ts'

describe('channelServerSpec', () => {
  test('from a checkout: bun runs the server file of that harness', () => {
    for (const name of CHANNEL_SERVERS) {
      expect(channelServerSpec(name, '/opt/harness', null)).toEqual({ command: 'bun', args: ['--no-env-file', '--config=/dev/null', `/opt/harness/channels/${name}/server.ts`] })
    }
  })

  test('from a binary: the binary runs it, whatever the harness folder', () => {
    for (const name of CHANNEL_SERVERS) {
      expect(channelServerSpec(name, '/home/me/.seeyourai/runtime/x', '/usr/local/bin/seeyourai')).toEqual({ command: '/usr/local/bin/seeyourai', args: ['internal', 'channel', name] })
    }
  })

  test('under bun test this is not a binary, so the shorthands give the checkout form', () => {
    expect(mailServerSpec('/h').command).toBe('bun')
    expect(webServerSpec('/h')).toEqual({ command: 'bun', args: ['--no-env-file', '--config=/dev/null', '/h/channels/web/server.ts'] })
    expect(schedulerServerSpec('/h', '/b')).toEqual({ command: '/b', args: ['internal', 'channel', 'scheduler'] })
    expect(providerWebSpec('/h')).toEqual(webServerSpec('/h'))
  })

  test('an entry of either form is recognised, and only for its own channel', () => {
    const source = channelServerSpec('mail', '/old/checkout', null)
    const binary = channelServerSpec('mail', '/x', '/usr/local/bin/seeyourai')
    expect(isChannelServerSpec(source, 'mail')).toBe(true)
    expect(isChannelServerSpec(binary, 'mail')).toBe(true)
    expect(isChannelServerSpec(binary, 'web')).toBe(false)
    expect(isChannelServerSpec({ command: 'node', args: ['my-mail.js'] }, 'mail')).toBe(false)
    expect(isChannelServerSpec(null, 'mail')).toBe(false)
  })

  test('the running process is found in either form', () => {
    expect(runsChannelServer('bun /opt/h/channels/web/server.ts', 'web')).toBe(true)
    expect(runsChannelServer('/usr/local/bin/seeyourai internal channel web', 'web')).toBe(true)
    expect(runsChannelServer('/usr/local/bin/seeyourai internal channel webhook', 'web')).toBe(false)
    expect(runsChannelServer('/usr/local/bin/seeyourai internal channel mail', 'web')).toBe(false)
  })

  test('what a harness needs to run one: the server file in a checkout, nothing in a binary, never an install', () => {
    const checkout = join(import.meta.dir, '..')
    for (const name of CHANNEL_SERVERS) {
      expect(missingChannelServer(name, checkout, null)).toBeNull()
      expect(missingChannelServer(name, '/nowhere', null)).toBe(`its harness (/nowhere) has no ${name} channel: update it first`)
      expect(missingChannelServer(name, '/nowhere', '/usr/local/bin/seeyourai')).toBeNull()
    }
  })
})
