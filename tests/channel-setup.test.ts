// Provisioning must be idempotent and non-destructive: running it on an
// already-set-up bot changes nothing, and it never clobbers a bot's other MCP
// servers or launch flags. That safety is what lets the always-on rollout run it
// freely (and, later, at launch) without fear.
import { test, expect, describe } from 'bun:test'
import { channelServerSpec, mergeMcpServer, ensureChannelFlag } from '../src/channels/setup.ts'

describe('channelServerSpec', () => {
  test('points bun at THIS harness mail server', () => {
    expect(channelServerSpec('mail', '/opt/harness')).toEqual({ command: 'bun', args: ['--no-env-file', '--config=/dev/null', '/opt/harness/channels/mail/server.ts'] })
  })
})

describe('mergeMcpServer', () => {
  const spec = channelServerSpec('mail', '/opt/harness')

  test('adds mail to an empty/absent config', () => {
    const { json, changed } = mergeMcpServer(null, 'mail', spec)
    expect(changed).toBe(true)
    expect(JSON.parse(json).mcpServers['mail']).toEqual(spec)
  })

  test('preserves a bot\'s existing OTHER servers', () => {
    const existing = JSON.stringify({ mcpServers: { web: { command: 'bun', args: ['/x/web.ts'] } } })
    const { json, changed } = mergeMcpServer(existing, 'mail', spec)
    expect(changed).toBe(true)
    const servers = JSON.parse(json).mcpServers
    expect(servers.web).toEqual({ command: 'bun', args: ['/x/web.ts'] }) // untouched
    expect(servers['mail']).toEqual(spec)
  })

  test('idempotent: already-present identical server → no change', () => {
    const existing = JSON.stringify({ mcpServers: { 'mail': spec } }, null, 2)
    const { changed } = mergeMcpServer(existing, 'mail', spec)
    expect(changed).toBe(false)
  })

  test('preserves unrelated top-level keys', () => {
    const existing = JSON.stringify({ someOtherKey: 42, mcpServers: {} })
    const { json } = mergeMcpServer(existing, 'mail', spec)
    expect(JSON.parse(json).someOtherKey).toBe(42)
  })

  test('an UNPARSEABLE .mcp.json is left untouched (never silently clobbered)', () => {
    const { json, changed } = mergeMcpServer('{ not valid json', 'mail', spec)
    expect(changed).toBe(false)
    expect(json).toBe('{ not valid json')
  })
})

describe('ensureChannelFlag', () => {
  test('adds the flag when absent', () => {
    const { cmd, changed } = ensureChannelFlag('claude --dangerously-skip-permissions --remote-control')
    expect(changed).toBe(true)
    expect(cmd).toContain('--dangerously-load-development-channels server:mail')
  })

  test('idempotent: already loads mail → unchanged', () => {
    const c = 'claude --dangerously-load-development-channels server:mail --model x'
    const { cmd, changed } = ensureChannelFlag(c)
    expect(changed).toBe(false)
    expect(cmd).toBe(c)
  })

  test('appends mail alongside an existing OTHER channel (e.g. web), no dup', () => {
    const { cmd, changed } = ensureChannelFlag('claude --dangerously-load-development-channels server:web --chrome')
    expect(changed).toBe(true)
    expect(cmd).toBe('claude --dangerously-load-development-channels server:web server:mail --chrome')
    // and idempotent on a second pass
    expect(ensureChannelFlag(cmd).changed).toBe(false)
  })

  test('does not duplicate when mail already sits among several servers', () => {
    const c = 'claude --dangerously-load-development-channels server:web server:mail'
    expect(ensureChannelFlag(c).changed).toBe(false)
  })

  test('empty command defaults to claude + flag', () => {
    expect(ensureChannelFlag('').cmd).toBe('claude --dangerously-load-development-channels server:mail')
  })
})
