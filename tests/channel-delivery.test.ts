// Channels off for an organization: reading Claude Code's MCP log lines, the setting, the
// record of a fallback, and the words shown for it (src/lib/channels/delivery.ts), and finding
// a launch's logs on disk (src/lib/claude/mcp-logs.ts).

import { afterEach, describe, expect, test } from 'bun:test'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  chooseDelivery,
  classifyChannelLogs,
  classifyLogLine,
  deliverySetting,
  deliveryStatus,
  recordStands,
  type DeliveryRecord,
} from '../src/lib/channels/delivery.ts'
import { claudeCacheRoot, cwdSlugs, launchLogs, logDirIsChannel, logStartedAt } from '../src/lib/claude/mcp-logs.ts'
import { mkdtempSync } from './tmp'

// As Claude Code 2.1.335 writes them.
const line = (debug: string, sessionId = 's1') => JSON.stringify({ debug, timestamp: '2026-12-03T16:03:57.819Z', sessionId, cwd: '/b' })
const skipped = (reason: string) => line(`Channel notifications skipped: ${reason}`)
const SAMPLES = {
  registered: line('Channel notifications registered'),
  capability: skipped('server did not declare claude/channel capability'),
  era: skipped('connection negotiated a modern protocol revision with no unsolicited notification path'),
  provider: skipped('channels are not available on third-party providers'),
  disabled: skipped('channels feature is not currently available'),
  policy: skipped('channels not enabled by org policy (set channelsEnabled: true in managed settings)'),
  session: skipped('server web not in --channels list for this session'),
  marketplace: skipped('you asked for plugin:telegram@claude-plugins-official but the installed plugin is from an unknown source'),
  allowlist: skipped("plugin telegram@x is not on your org's approved channels list (set allowedChannelPlugins in managed settings)"),
  serverAllowlist: skipped('server web is not on the approved channels allowlist (use --dangerously-load-development-channels for local dev)'),
  other: skipped('something new in a later Claude Code'),
}

describe('classifyLogLine', () => {
  test('each kind Claude Code names', () => {
    expect(classifyLogLine(SAMPLES.registered)).toEqual({ state: 'registered' })
    for (const kind of ['capability', 'era', 'provider', 'disabled', 'policy', 'session', 'marketplace', 'allowlist', 'other'] as const)
      expect(classifyLogLine(SAMPLES[kind])).toMatchObject({ state: 'skipped', kind })
    expect(classifyLogLine(SAMPLES.serverAllowlist)).toMatchObject({ kind: 'allowlist' })
    expect(classifyLogLine(SAMPLES.policy)).toMatchObject({ reason: 'channels not enabled by org policy (set channelsEnabled: true in managed settings)' })
  })
  test('anything else is not about channels', () => {
    for (const l of [line('Starting connection with timeout of 30000ms'), JSON.stringify({ error: 'Server stderr: Channel notifications registered' }), '{"debug":"Channel notif', '', 'not json'])
      expect(classifyLogLine(l)).toBeNull()
  })
})

describe('classifyChannelLogs', () => {
  const logs = (o: Record<string, string[]>) => Object.entries(o).map(([server, lines]) => ({ server, lines }))
  test('all registered', () => {
    expect(classifyChannelLogs(logs({ web: [SAMPLES.registered], mail: [SAMPLES.registered] }), ['web', 'mail'])).toEqual({ outcome: 'registered' })
  })
  test('org policy, and the like, is unavailable', () => {
    for (const kind of ['era', 'provider', 'disabled', 'policy', 'other'] as const)
      expect(classifyChannelLogs(logs({ web: [SAMPLES[kind]] }), ['web', 'mail'])).toMatchObject({ outcome: 'unavailable', kind, server: 'web' })
  })
  test('our own launch command is a config error, and outranks unavailable', () => {
    for (const kind of ['session', 'marketplace', 'allowlist'] as const)
      expect(classifyChannelLogs(logs({ web: [SAMPLES.policy], mail: [SAMPLES[kind]] }), ['web', 'mail'])).toMatchObject({ outcome: 'config-error', kind, server: 'mail' })
  })
  test('absence is never an answer', () => {
    expect(classifyChannelLogs([], ['web'])).toEqual({ outcome: 'unknown', waiting: ['web'] })
    expect(classifyChannelLogs(logs({ web: [SAMPLES.registered] }), ['web', 'mail'])).toEqual({ outcome: 'unknown', waiting: ['mail'] })
    expect(classifyChannelLogs([], [])).toEqual({ outcome: 'unknown', waiting: [] })
  })
  test('a server that is no channel waits for nothing; the last word counts', () => {
    expect(classifyChannelLogs(logs({ web: [SAMPLES.registered], scheduler: [SAMPLES.capability] }), ['web', 'scheduler'])).toEqual({ outcome: 'registered' })
    expect(classifyChannelLogs(logs({ web: [SAMPLES.registered, SAMPLES.policy] }), ['web'])).toMatchObject({ outcome: 'unavailable' })
  })
})

const rec = (o: Partial<DeliveryRecord> = {}): DeliveryRecord => ({ outcome: 'unavailable', kind: 'policy', reason: 'channels not enabled by org policy (set channelsEnabled: true in managed settings)', server: 'web', claudeVersion: '2.1.335', at: '2026-12-03T10:00:00.000Z', ...o })
const NOW = Date.parse('2026-12-03T12:00:00.000Z')

describe('the setting, the record and the choice', () => {
  test('BOT_DELIVERY', () => {
    expect(deliverySetting({})).toEqual({ setting: 'auto' })
    for (const v of ['auto', 'channels', 'typed'] as const) expect(deliverySetting({ BOT_DELIVERY: v })).toEqual({ setting: v })
    expect(deliverySetting({ BOT_DELIVERY: 'inject' })).toEqual({ setting: 'auto', error: "BOT_DELIVERY 'inject' is not auto, channels or typed (using auto)" })
  })
  test('a record stands for the same Claude Code, for 24 hours', () => {
    expect(recordStands(rec(), { claudeVersion: '2.1.335', now: NOW })).toEqual({ stands: true })
    expect(recordStands(rec(), { now: NOW })).toEqual({ stands: true }) // version unknown: no change seen
    expect(recordStands(rec(), { claudeVersion: '2.1.336', now: NOW })).toEqual({ stands: false, why: 'Claude Code is now 2.1.336 (was 2.1.335)' })
    expect(recordStands(rec(), { claudeVersion: '2.1.335', now: NOW + 22 * 3600_000 }).stands).toBe(false)
    expect(recordStands(rec({ at: 'garbage' }), { now: NOW }).stands).toBe(false)
    expect(recordStands(rec({ outcome: 'config-error' }), { now: NOW }).stands).toBe(false)
  })
  test('chooseDelivery', () => {
    expect(chooseDelivery({ setting: 'auto' })).toMatchObject({ mode: 'channels', check: 'fallback' })
    expect(chooseDelivery({ setting: 'auto', record: rec() })).toMatchObject({ mode: 'typed', check: 'none' })
    expect(chooseDelivery({ setting: 'auto', record: rec({ outcome: 'config-error' }) })).toMatchObject({ mode: 'channels', check: 'fallback' })
    expect(chooseDelivery({ setting: 'channels', record: rec() })).toMatchObject({ mode: 'channels', check: 'report' })
    expect(chooseDelivery({ setting: 'typed' })).toMatchObject({ mode: 'typed', check: 'none' })
    // Ollama: typed, whatever the setting.
    expect(chooseDelivery({ setting: 'channels', provider: 'ollama' })).toMatchObject({ mode: 'typed', check: 'none' })
  })
  test('what doctor, status and the dashboard say', () => {
    const say = (raw: Record<string, string>, record?: DeliveryRecord, provider?: string) => deliveryStatus({ raw, record, provider })
    expect(say({}, rec())).toEqual({ mode: 'typed', text: 'delivery: typed — channels off for your organization (set channelsEnabled: true in managed settings)' })
    expect(say({}, rec({ kind: 'disabled', reason: 'x' })).text).toBe('delivery: typed — channels are not available in this Claude Code')
    expect(say({}, rec({ kind: 'other', reason: 'something new' })).text).toBe('delivery: typed — something new')
    expect(say({})).toEqual({ mode: 'channels', text: 'delivery: channels' })
    expect(say({ BOT_DELIVERY: 'typed' })).toEqual({ mode: 'typed', text: 'delivery: typed — set by BOT_DELIVERY=typed' })
    expect(say({}, undefined, 'ollama')).toEqual({ mode: 'typed', text: 'delivery: typed — runs on ollama' })
    expect(say({ BOT_DELIVERY: 'channels' }, rec())).toEqual({ mode: 'channels', text: 'delivery: channels — but channels off for your organization (set channelsEnabled: true in managed settings), so messages are lost (set BOT_DELIVERY=auto)', error: true })
    expect(say({}, rec({ outcome: 'config-error', kind: 'session', reason: 'server web not in --channels list for this session' }))).toEqual({ mode: 'channels', text: 'delivery: channels — error: web: server web not in --channels list for this session', error: true })
    expect(say({ BOT_DELIVERY: 'push' })).toMatchObject({ error: true })
  })
})

describe('finding a launch’s MCP logs', () => {
  let root = ''
  afterEach(() => root && rmSync(root, { recursive: true, force: true }))
  const write = (cache: string, slug: string, server: string, file: string, lines: string[]) => {
    mkdirSync(join(cache, slug, `mcp-logs-${server}`), { recursive: true })
    writeFileSync(join(cache, slug, `mcp-logs-${server}`, file), lines.join('\n') + '\n')
  }

  test('where the cache is', () => {
    expect(claudeCacheRoot({ platform: 'darwin', home: '/h' })).toBe('/h/Library/Caches/claude-cli-nodejs')
    expect(claudeCacheRoot({ platform: 'linux', home: '/h', env: {} })).toBe('/h/.cache/claude-cli-nodejs')
    expect(claudeCacheRoot({ platform: 'linux', home: '/h', env: { XDG_CACHE_HOME: '/x' } })).toBe('/x/claude-cli-nodejs')
  })
  test('names', () => {
    expect(cwdSlugs('/no/such/.bot-harness/x')).toContain('-no-such--bot-harness-x')
    expect(cwdSlugs('/home/demo/My Agents/my_agent@home+1.0')).toEqual(['-home-demo-My-Agents-my-agent-home-1-0'])
    expect(logStartedAt('2026-12-03T16-03-57-481Z.jsonl')).toBe(Date.parse('2026-12-03T16:03:57.481Z'))
    expect(logStartedAt('notes.txt')).toBeNaN()
    expect(logDirIsChannel('mcp-logs-web', { kind: 'server', name: 'web' })).toBe(true)
    expect(logDirIsChannel('mcp-logs-web2', { kind: 'server', name: 'web' })).toBe(false)
    expect(logDirIsChannel('mcp-logs-plugin-telegram-telegram', { kind: 'plugin', name: 'telegram' })).toBe(true)
  })
  test('the first claude started since the launch, not an older or a later one', () => {
    root = mkdtempSync(join(tmpdir(), 'mcp-logs-'))
    const cache = join(root, 'cache')
    const botDir = join(root, 'bot')
    mkdirSync(botDir)
    const slug = cwdSlugs(botDir)[0]!
    const since = Date.parse('2026-12-03T16:00:00.000Z')
    write(cache, slug, 'web', '2026-12-03T15-00-00-000Z.jsonl', [SAMPLES.registered]) // before the launch
    write(cache, slug, 'web', '2026-12-03T16-00-01-000Z.jsonl', [SAMPLES.policy]) // ours
    write(cache, slug, 'mail', '2026-12-03T16-00-01-000Z.jsonl', [SAMPLES.policy])
    write(cache, slug, 'web', '2026-12-03T16-05-00-000Z.jsonl', [SAMPLES.registered]) // someone's claude, later
    write(cache, slug, 'plugin-telegram-telegram', '2026-12-03T16-00-01-000Z.jsonl', [SAMPLES.policy])
    write(cache, slug, 'other-server', '2026-12-03T16-00-01-000Z.jsonl', [SAMPLES.capability])
    const got = launchLogs({ cacheRoot: cache, botDir, channels: [{ kind: 'server', name: 'web' }, { kind: 'server', name: 'mail' }, { kind: 'plugin', name: 'telegram' }], since })
    expect(got).toEqual([{ server: 'web', lines: [SAMPLES.policy] }, { server: 'mail', lines: [SAMPLES.policy] }, { server: 'telegram', lines: [SAMPLES.policy] }])
    expect(launchLogs({ cacheRoot: cache, botDir, channels: [{ kind: 'server', name: 'web' }], since: Date.parse('2026-12-03T17:00:00Z') })).toEqual([])
    expect(launchLogs({ cacheRoot: join(root, 'none'), botDir, channels: [{ kind: 'server', name: 'web' }], since })).toEqual([])
  })
})

describe('seeyourai bot status', async () => {
  const { formatFleetStatus } = await import('../src/commands/status.ts')
  const row = (delivery: object) => ({ bot: 'pip', agent: { up: true, pid: 1, uptime: '01:00' }, channels: [], versionDrifted: false, delivery }) as never
  test('the delivery line, and an error in the summary', () => {
    const typed = formatFleetStatus([row({ mode: 'typed', text: 'delivery: typed — channels off for your organization (set channelsEnabled: true in managed settings)' })])
    expect(typed).toContain('\n  delivery: typed — channels off for your organization (set channelsEnabled: true in managed settings)')
    const lost = formatFleetStatus([row({ mode: 'channels', text: 'delivery: channels — error: web: x', error: true })])
    expect(lost).toContain('\n  ✗ delivery: channels — error: web: x')
    expect(lost).toContain('1 agent(s) with a delivery error: pip')
  })
  test('down between launches: how it last exited, in its own words', () => {
    const down = (lastExit: object) => ({ bot: 'pip', agent: { up: false }, channels: [], versionDrifted: false, lastExit }) as never
    expect(formatFleetStatus([down({ code: '1', said: 'Not logged in · Please run /login' })])).toContain('\n  Claude Code exited with code 1. It said: "Not logged in · Please run /login".')
    expect(formatFleetStatus([down({ code: '1', said: null })])).toContain('\n  Claude Code exited with code 1. It left nothing on its screen.')
  })
})
