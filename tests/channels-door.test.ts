// The channels piece through its front door (src/channels/index.ts): one server in and out of an agent's files, and what this computer says.

import { describe, expect, test } from 'bun:test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { agentChannels, channel, channelsOn, CHANNEL_SERVERS, deliveryOf } from '../src/channels/index.ts'
import { mkdtempSync } from './tmp'

for (const name of CHANNEL_SERVERS) {
  describe(`channel('${name}')`, () => {
    const own = channel(name)
    const theirs = JSON.stringify({ mcpServers: { [name]: { command: 'node', args: ['/their/own.js'] }, notes: { command: 'notes' } } })

    test('added to .mcp.json it is ours, added twice is once, and taken out leaves the others', () => {
      const before = JSON.stringify({ mcpServers: { notes: { command: 'notes' } } })
      const added = own.addTo(before, '/h')
      const servers = JSON.parse(added.json).mcpServers
      expect(own.isOurs(servers[name])).toBe(true)
      expect(servers.notes).toEqual({ command: 'notes' })
      expect(own.addTo(added.json, '/h').changed).toBe(false)
      expect(JSON.parse(own.removeFrom(added.json).json)).toEqual(JSON.parse(before))
    })

    test("someone's own server of that name is not ours", () => {
      expect(own.isOurs(JSON.parse(theirs).mcpServers[name])).toBe(false)
    })

    test('in the launch command: added, seen, taken out, and other flags stay', () => {
      const cmd = own.addToCommand('claude --keep-me').cmd
      expect(own.inCommand(cmd)).toBe(true)
      expect(own.inCommand('claude --keep-me')).toBe(false)
      const out = own.removeFromCommand(cmd).cmd
      expect(own.inCommand(out)).toBe(false)
      expect(out).toContain('--keep-me')
    })

    test('a harness without it says so', () => {
      expect(own.missing(mkdtempSync('channels-door-'))).toContain(name)
    })
  })
}

test('an agent with no session: every channel it declares is there, and none counts as up', async () => {
  const dir = mkdtempSync('channels-door-')
  const botCmd = channel('web').addToCommand(channel('mail').addToCommand('claude').cmd).cmd
  const s = await agentChannels({ name: 'helperbot', session: `no-such-session-${process.pid}`, botCmd, dir, stateDir: join(dir, '.watchdog') }).status()
  expect(s.channels.map(c => c.name).sort()).toEqual(['mail', 'web'])
  expect(s.agentUp).toBe(false)
  expect(s.channels.some(c => c.health === 'connected')).toBe(false)
})

describe('channelsOn(home)', () => {
  const now = Date.parse('2030-01-02T00:00:00Z')
  const check = (home: string, c: object) => writeFileSync(join(home, 'channels-check.json'), JSON.stringify(c))
  const home = () => {
    const h = mkdtempSync('channels-door-')
    mkdirSync(h, { recursive: true })
    return h
  }

  test('never checked', () => {
    const here = channelsOn(home())
    expect(here.check()).toBeNull()
    expect(here.text(now)).toBe('Not checked yet')
    expect(here.off({ now })).toBeUndefined()
    expect(here.delivery()).toBe('auto')
  })

  test('off counts for the same Claude Code, for a week', () => {
    const h = home()
    check(h, { state: 'off', kind: 'policy', reason: 'no', claudeVersion: '2.0.0', at: '2030-01-01T00:00:00Z' })
    const here = channelsOn(h)
    expect(here.off({ claudeVersion: '2.0.0', now })?.reason).toBe('no')
    expect(here.off({ claudeVersion: '2.0.1', now })).toBeUndefined()
    expect(here.off({ claudeVersion: '2.0.0', now: now + 8 * 24 * 3600_000 })).toBeUndefined()
  })

  test("the computer's choice is kept, followed by an agent with none of its own, and overruled by one that has", async () => {
    const h = home()
    await channelsOn(h).setDelivery('typed')
    expect(channelsOn(h).delivery()).toBe('typed')
    const agent = (raw: Record<string, string>) => deliveryOf({ raw, stateDir: join(h, 'x'), seeyouraiHome: h }).mode
    expect(agent({})).toBe('typed')
    expect(agent({ BOT_DELIVERY: 'channels' })).toBe('channels')
    await channelsOn(h).setDelivery('auto')
    expect(channelsOn(h).delivery()).toBe('auto')
  })
})
