import { afterAll, describe, expect, test } from 'bun:test'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  botChannels,
  declaredChannels,
  formatChannelStatus,
  hasMailChannel,
  hasWebServer,
  mcpServerDeclared,
  mcpServerProcess,
  resolveChannelStates,
  webOverMcp,
  type BotChannelStatus,
} from '../src/lib/channels/channel-status.ts'
import { describeDrift, claudeBinFromBotCmd } from '../src/lib/claude/claude-version.ts'
import type { ProcRow } from '../src/lib/system/proc.ts'
import { mkdtempSync } from './tmp'

/** The columns these checks read. */
type Row = Pick<ProcRow, 'pid' | 'ppid' | 'command'>

const FIXED_CMD =
  'claude --dangerously-skip-permissions --dangerously-load-development-channels plugin:telegram@claude-plugins-official server:mail server:web'

describe('declaredChannels', () => {
  test('reports plugin AND server channels, unlike the kill-path check', () => {
    expect(declaredChannels(FIXED_CMD).map(c => `${c.kind}:${c.name}`)).toEqual([
      'plugin:telegram',
      'server:mail',
      'server:web',
    ])
  })

  test('handles the comma-joined --channels spelling', () => {
    const got = declaredChannels('claude --channels plugin:a@mk,plugin:b@mk')
    expect(got.map(c => c.name)).toEqual(['a', 'b'])
  })

  test('reads both flags, so the broken two-flag form is still fully described', () => {
    const got = declaredChannels(
      'claude --channels plugin:telegram@claude-plugins-official --dangerously-load-development-channels server:mail',
    )
    expect(got.map(c => c.name)).toEqual(['telegram', 'mail'])
  })

  test('a bot with no channels declares none', () => {
    expect(declaredChannels('claude --dangerously-skip-permissions')).toEqual([])
  })
})

describe('resolveChannelStates', () => {
  const channels = declaredChannels(FIXED_CMD)
  const tg = 'bun run --cwd /u/.claude/plugins/cache/claude-plugins-official/telegram/0.0.6 --silent start'
  const mailRoot = 'bun /u/Development/seeyourai/channels/mail/server.ts'
  const web = 'bun /u/Development/seeyourai/channels/web/server.ts'

  test('all up = all connected', () => {
    const rows: Row[] = [
      { pid: 10, ppid: 1, command: 'claude ...' },
      { pid: 11, ppid: 10, command: tg },
      { pid: 12, ppid: 10, command: mailRoot },
      { pid: 13, ppid: 10, command: web },
    ]
    const got = resolveChannelStates(new Set([10, 11, 12, 13]), channels, rows)
    expect(got.map(c => c.health)).toEqual(['connected', 'connected', 'connected'])
    expect(got[0]!.pid).toBe(11)
  })

  test('THE OUTAGE: telegram declared, no process — reported NOT CONNECTED, not green', () => {
    // Everything else healthy is exactly what would make this invisible.
    const rows: Row[] = [
      { pid: 10, ppid: 1, command: 'claude ...' },
      { pid: 12, ppid: 10, command: mailRoot },
      { pid: 13, ppid: 10, command: web },
    ]
    const got = resolveChannelStates(new Set([10, 12, 13]), channels, rows)
    expect(got.find(c => c.name === 'telegram')!.health).toBe('not-connected')
    expect(got.find(c => c.name === 'mail')!.health).toBe('connected')
    expect(got.find(c => c.name === 'telegram')!.detail).toContain('no process')
  })

  test("another bot's telegram never counts as ours", () => {
    // Same plugin, same cache dir, different bot — an unscoped match would show
    // a dead channel as healthy, which is worse than showing nothing.
    const rows: Row[] = [
      { pid: 10, ppid: 1, command: 'claude (ours)' },
      { pid: 20, ppid: 1, command: 'claude (theirs)' },
      { pid: 21, ppid: 20, command: tg },
    ]
    expect(resolveChannelStates(new Set([10]), channels, rows).find(c => c.name === 'telegram')!.health).toBe(
      'not-connected',
    )
    expect(resolveChannelStates(new Set([20, 21]), channels, rows).find(c => c.name === 'telegram')!.health).toBe(
      'connected',
    )
  })

  test('an unreadable process table says UNKNOWN, never a confident green or red', () => {
    const got = resolveChannelStates(new Set([10]), channels, [])
    expect(got.every(c => c.health === 'unknown')).toBe(true)
    expect(got[0]!.detail).toContain('cannot verify')
  })
})

describe('formatChannelStatus', () => {
  test('a down channel is visibly LOUD in the text output', () => {
    const s: BotChannelStatus = {
      bot: 'b',
      agentUp: true,
      channels: resolveChannelStates(new Set([10]), declaredChannels(FIXED_CMD), [
        { pid: 10, ppid: 1, command: 'claude ...' },
      ]),
    }
    const out = formatChannelStatus(s)
    expect(out).toContain('✗ NOT CONNECTED')
    expect(out).toContain('telegram')
  })
})

describe('a bot on a local model', () => {
  // Its web server is loaded with --mcp-config .mcp.json; BOT_CMD has no channel flag.
  const OLLAMA_CMD = 'claude --strict-mcp-config --mcp-config .mcp.json --allowedTools mcp__web__reply,mcp__web__react'
  test('its .mcp.json web server is a channel it is reached on, observed like the others', () => {
    expect(botChannels(OLLAMA_CMD)).toEqual([])
    const channels = botChannels(OLLAMA_CMD, { mcpWeb: true })
    expect(channels.map(c => c.name)).toEqual(['web'])
    const up = resolveChannelStates(new Set([10, 11]), channels, [
      { pid: 10, ppid: 1, command: 'claude --strict-mcp-config' },
      { pid: 11, ppid: 10, command: '/h/.seeyourai/bin/seeyourai internal channel web' },
    ])
    expect(up[0]).toMatchObject({ health: 'connected', pid: 11 })
    const s: BotChannelStatus = { bot: 'pip', agentUp: true, channels: up }
    expect(formatChannelStatus(s)).not.toContain('no channels declared')
    const down = resolveChannelStates(new Set([10]), channels, [{ pid: 10, ppid: 1, command: 'claude' }])
    expect(down[0]!.detail).toStartWith('in .mcp.json but no process')
  })
  test('one declared in BOT_CMD is not listed twice', () => {
    expect(botChannels(FIXED_CMD, { mcpWeb: true }).map(c => c.spec)).toEqual(declaredChannels(FIXED_CMD).map(c => c.spec))
  })
})

describe('claude version drift', () => {
  test('names the upgrade as prime suspect when it moved', () => {
    const msg = describeDrift({ current: '2.1.226', lastGood: '2.1.220', changed: true })
    expect(msg).toContain('2.1.220 → 2.1.226')
    expect(msg).toContain('prime suspect')
  })

  test('RULES OUT the version when it did not move — stops a wrong-suspect hunt', () => {
    const msg = describeDrift({ current: '2.1.226', lastGood: '2.1.226', changed: false })
    expect(msg).toContain('NOT the cause')
  })

  test('never claims drift it cannot prove', () => {
    expect(describeDrift({ current: '2.1.226', lastGood: undefined, changed: false })).toContain('neither blamed')
    expect(describeDrift({ current: undefined, lastGood: '2.1.2', changed: false })).toContain('could not be read')
  })

  test('diagnoses the binary the bot actually launches', () => {
    expect(claudeBinFromBotCmd('/opt/pinned/claude --foo')).toBe('/opt/pinned/claude')
    expect(claudeBinFromBotCmd('claude --foo')).toBe('claude')
    expect(claudeBinFromBotCmd('--weird')).toBe('claude')
  })
})

describe('what a bot folder\'s .mcp.json declares', () => {
  const root = mkdtempSync(join(tmpdir(), 'syai-mcp-'))
  afterAll(() => rmSync(root, { recursive: true, force: true }))
  const folder = (name: string, mcp?: string) => {
    const dir = join(root, name)
    mkdirSync(dir)
    if (mcp !== undefined) writeFileSync(join(dir, '.mcp.json'), mcp)
    return dir
  }
  const both = folder('both', JSON.stringify({ mcpServers: { web: { command: 'bun' }, mail: { command: 'bun' } } }))
  const webOnly = folder('web-only', JSON.stringify({ mcpServers: { web: { command: 'bun' } } }))
  const none = folder('none')
  const broken = folder('broken', '{ not json')

  test('reads servers by name; missing or broken is none', () => {
    expect([mcpServerDeclared(both, 'mail'), mcpServerDeclared(webOnly, 'mail'), hasWebServer(webOnly)]).toEqual([true, false, true])
    expect([hasWebServer(none), hasWebServer(broken)]).toEqual([false, false])
  })

  // `bot status` and the fleet both ask this: the web server in .mcp.json is a channel only for
  // a bot whose messages are typed in.
  test('web through .mcp.json counts on typed delivery only', () => {
    expect(webOverMcp(webOnly, { mode: 'typed' })).toBe(true)
    expect(webOverMcp(webOnly, { mode: 'channels' })).toBe(false)
    expect(webOverMcp(none, { mode: 'typed' })).toBe(false)
  })

  test('a mail channel: in BOT_CMD, or in .mcp.json; a web-only bot has none', () => {
    expect(hasMailChannel(FIXED_CMD, none)).toBe(true)
    expect(hasMailChannel('claude', both)).toBe(true)
    expect(hasMailChannel('claude --channels server:web', webOnly)).toBe(false)
  })
})

describe('a channel another program provides', () => {
  const root = mkdtempSync(join(tmpdir(), 'syai-ext-'))
  afterAll(() => rmSync(root, { recursive: true, force: true }))
  const dir = join(root, 'bot')
  mkdirSync(dir)
  writeFileSync(join(dir, '.mcp.json'), JSON.stringify({
    mcpServers: {
      web: { command: '/opt/syai/bin/seeyourai', args: ['internal', 'channel', 'web'] },
      buzz: { command: '/opt/bun/bin/bun', args: ['/opt/buzz-bridge/channel.ts'] },
    },
  }))
  const cmd = 'claude --dangerously-load-development-channels server:web server:buzz'

  test('its .mcp.json entry names the program to look for; ours need none', () => {
    expect(mcpServerProcess(dir, 'buzz')).toBe('/opt/buzz-bridge/channel.ts')
    expect(mcpServerProcess(dir, 'web')).toBeNull()
    expect(mcpServerProcess(dir, 'missing')).toBeNull()
    expect(mcpServerProcess(join(root, 'nowhere'), 'buzz')).toBeNull()
  })

  test('its live process counts as connected', () => {
    const rows: Row[] = [
      { pid: 10, ppid: 1, command: 'claude ...' },
      { pid: 11, ppid: 10, command: '/opt/syai/bin/seeyourai internal channel web' },
      { pid: 12, ppid: 10, command: '/opt/bun/bin/bun /opt/buzz-bridge/channel.ts' },
    ]
    const got = resolveChannelStates(new Set([10, 11, 12]), botChannels(cmd, { botDir: dir }), rows)
    expect(got.map(c => `${c.name}:${c.health}`)).toEqual(['web:connected', 'buzz:connected'])
  })

  test('without it, still not connected', () => {
    const rows: Row[] = [
      { pid: 10, ppid: 1, command: 'claude ...' },
      { pid: 11, ppid: 10, command: '/opt/syai/bin/seeyourai internal channel web' },
    ]
    const got = resolveChannelStates(new Set([10, 11]), botChannels(cmd, { botDir: dir }), rows)
    expect(got.map(c => `${c.name}:${c.health}`)).toEqual(['web:connected', 'buzz:not-connected'])
  })

  test('another bot\'s copy of it is not this bot\'s', () => {
    const rows: Row[] = [
      { pid: 10, ppid: 1, command: 'claude ...' },
      { pid: 50, ppid: 1, command: '/opt/bun/bin/bun /opt/buzz-bridge/channel.ts' },
    ]
    const got = resolveChannelStates(new Set([10]), botChannels(cmd, { botDir: dir }), rows)
    expect(got.find(c => c.name === 'buzz')?.health).toBe('not-connected')
  })
})
