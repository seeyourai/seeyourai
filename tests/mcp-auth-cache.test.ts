import { describe, expect, test } from 'bun:test'
import { symlinkSync, lstatSync, chmodSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { mkdtempSync } from './tmp.ts'
import { join } from 'node:path'
import { authCachePath, clearChannelFailures, describeFreshFailures, freshChannelFailures, keyMatchesChannel, AUTH_CACHE_TTL_MS } from '../src/lib/channels/mcp-auth-cache.ts'

const NOW = Date.parse('2030-01-01T12:00:00Z')
const TG = 'plugin:telegram@claude-plugins-official'
function setup(content?: string) {
  const dir = mkdtempSync(join(tmpdir(), 'authcache-'))
  const path = join(dir, 'mcp-needs-auth-cache.json')
  if (content !== undefined) writeFileSync(path, content)
  return { dir, path }
}

describe('keyMatchesChannel', () => {
  test('plugin and server forms', () => {
    expect(keyMatchesChannel('plugin:telegram:telegram', TG)).toBe(true)
    expect(keyMatchesChannel('telegram', 'server:telegram')).toBe(true)
    expect(keyMatchesChannel('plugin:other:other', TG)).toBe(false)
    expect(keyMatchesChannel('mail', 'server:telegram')).toBe(false)
  })
})

describe('clearChannelFailures', () => {
  test('clears only matching entries and logs a line', async () => {
    const { path } = setup(JSON.stringify({ 'plugin:telegram:telegram': { timestamp: NOW - 60_000 }, 'other-server': { timestamp: NOW }, telegram: 5 }))
    const lines: string[] = []
    const cleared = await clearChannelFailures(path, [TG], l => { lines.push(String(l)) })
    expect(cleared.map(c => c.key).sort()).toEqual(['plugin:telegram:telegram', 'telegram'])
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ 'other-server': { timestamp: NOW } })
    expect(lines).toHaveLength(2)
    expect(lines[0]).toContain('cleared a cached Telegram start failure from 2030-01-01T11:59:00.000Z so this launch tries again')
  })
  test('the server form clears the bare name only', async () => {
    const { path } = setup(JSON.stringify({ telegram: { ts: NOW }, 'plugin:telegram:telegram': 1 }))
    await clearChannelFailures(path, ['server:telegram'])
    expect(Object.keys(JSON.parse(readFileSync(path, 'utf8')))).toEqual(['plugin:telegram:telegram'])
  })
  test('missing file: nothing, no log', async () => {
    const { path } = setup()
    const lines: string[] = []
    expect(await clearChannelFailures(path, [TG], l => { lines.push(String(l)) })).toEqual([])
    expect(lines).toEqual([])
  })
  test('bad JSON and unknown shapes are left untouched with one line', async () => {
    for (const text of ['{nope', '[1,2]', '"x"']) {
      const { path } = setup(text)
      const lines: string[] = []
      expect(await clearChannelFailures(path, [TG], l => { lines.push(String(l)) })).toEqual([])
      expect(readFileSync(path, 'utf8')).toBe(text)
      expect(lines).toHaveLength(1)
    }
  })
  test('no matching entry: file is not rewritten', async () => {
    const text = '{"a":1}'
    const { path } = setup(text)
    expect(await clearChannelFailures(path, [TG])).toEqual([])
    expect(readFileSync(path, 'utf8')).toBe(text)
  })
  test('atomic: no temp file left behind, mode kept', async () => {
    const { dir, path } = setup(JSON.stringify({ 'plugin:telegram:telegram': { timestamp: NOW }, keep: 1 }))
    chmodSync(path, 0o640)
    await clearChannelFailures(path, [TG])
    expect(readdirSync(dir)).toEqual(['mcp-needs-auth-cache.json'])
    expect(statSync(path).mode & 0o777).toBe(0o640)
  })
})

describe('fresh failures', () => {
  test('fresh is reported with its expiry, stale is not', () => {
    const { path } = setup(JSON.stringify({ 'plugin:telegram:telegram': { timestamp: NOW - 60_000 }, 'plugin:old:old': { timestamp: NOW - 3_600_000 } }))
    const f = freshChannelFailures(path, [TG, 'plugin:old@m'], NOW)
    expect(f).toHaveLength(1)
    expect(f[0]!.expiresAt).toBe(NOW - 60_000 + AUTH_CACHE_TTL_MS)
  })
  test('describe names it for an agent command', () => {
    const { path } = setup(JSON.stringify({ 'plugin:telegram:telegram': { timestamp: NOW - 60_000 } }))
    const lines = describeFreshFailures(`claude --channels ${TG}`, NOW, path)
    expect(lines[0]).toContain('plugin:telegram:telegram')
    const t = new Date(NOW - 60_000 + AUTH_CACHE_TTL_MS)
    expect(lines[0]).toContain(`until about ${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}.`)
    expect(describeFreshFailures('claude', NOW, path)).toEqual([])
  })
})

describe('symlink and unreadable time', () => {
  test('a symlinked cache file stays a link and the target is updated', async () => {
    const real = setup(JSON.stringify({ 'plugin:telegram:telegram': { timestamp: NOW }, keep: 1 }))
    const link = join(setup().dir, 'mcp-needs-auth-cache.json')
    symlinkSync(real.path, link)
    await clearChannelFailures(link, [TG])
    expect(lstatSync(link).isSymbolicLink()).toBe(true)
    expect(JSON.parse(readFileSync(real.path, 'utf8'))).toEqual({ keep: 1 })
    expect(readdirSync(real.dir)).toEqual(['mcp-needs-auth-cache.json'])
  })
  test('an entry with no readable time gives one time-unknown line', () => {
    const { path } = setup(JSON.stringify({ 'plugin:telegram:telegram': { note: 'x' }, telegram: true }))
    const lines = describeFreshFailures(`claude --channels ${TG}`, NOW, path)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('time unknown')
  })
})

describe('authCachePath', () => {
  test('respects CLAUDE_CONFIG_DIR', () => {
    expect(authCachePath({ CLAUDE_CONFIG_DIR: '/cfg' }, '/h')).toBe('/cfg/mcp-needs-auth-cache.json')
    expect(authCachePath({}, '/h')).toBe('/h/.claude/mcp-needs-auth-cache.json')
  })
})
