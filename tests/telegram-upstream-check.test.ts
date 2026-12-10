import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { formatChecks, machineChecks, machineOk } from '../src/commands/machine-check.ts'
import { parseTelegramBase, TELEGRAM_UPSTREAM_DOC, telegramPluginPaths, telegramUpstreamNote, type TelegramBase } from '../src/commands/telegram-upstream-check.ts'
import { SOURCE_ROOT } from '../src/lib/core/assets.ts'
import { mkdtempSync } from './tmp'

const sha = (s: string | Buffer) => createHash('sha256').update(s).digest('hex')
const SERVER = '// upstream server.ts\n'
const base: TelegramBase = { version: '0.0.7', sha256: sha(SERVER) }

let home: string
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'syai-tg-upstream-'))
})
afterEach(() => rmSync(home, { recursive: true, force: true }))

/** Claude Code's copy of the plugin, as it lays it out. */
function plugin(o: { listed?: string; server?: string; cached?: string[] }) {
  const { marketplace, cache } = telegramPluginPaths(home)
  if (o.listed) {
    mkdirSync(join(marketplace, '.claude-plugin'), { recursive: true })
    writeFileSync(join(marketplace, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'telegram', version: o.listed }))
    writeFileSync(join(marketplace, 'server.ts'), o.server ?? SERVER)
  }
  for (const v of o.cached ?? []) mkdirSync(join(cache, v), { recursive: true })
}

describe('the note', () => {
  test('absent: no plugin here, nothing said', () => {
    expect(telegramUpstreamNote(home, base)).toBeNull()
  })

  test('same version and file: nothing said', () => {
    plugin({ listed: '0.0.7', cached: ['0.0.7'] })
    expect(telegramUpstreamNote(home, base)).toBeNull()
  })

  test('older upstream: nothing said', () => {
    plugin({ cached: ['0.0.6'] })
    expect(telegramUpstreamNote(home, base)).toBeNull()
  })

  test('newer in the marketplace', () => {
    plugin({ listed: '0.0.8', server: '// changed\n' })
    expect(telegramUpstreamNote(home, base)).toBe('Upstream plugin 0.0.8 is newer than our base 0.0.7 — see channels/telegram/UPSTREAM.md.')
  })

  test('newer only in the cache: the highest version counts', () => {
    plugin({ listed: '0.0.7', cached: ['0.0.7', '0.0.10', '0.0.9', 'tmp'] })
    expect(telegramUpstreamNote(home, base)).toContain('0.0.10 is newer than our base 0.0.7')
  })

  test('same version, another file', () => {
    plugin({ listed: '0.0.7', server: '// re-released\n' })
    expect(telegramUpstreamNote(home, base)).toContain('Upstream plugin 0.0.7 is not the file our base 0.0.7 was taken from')
  })

  test('a patched cache copy is not compared', () => {
    plugin({ listed: '0.0.7', cached: ['0.0.7'] })
    writeFileSync(join(telegramPluginPaths(home).cache, '0.0.7', 'server.ts'), '// patched in place\n')
    expect(telegramUpstreamNote(home, base)).toBeNull()
  })
})

describe('in doctor', () => {
  const doctor = (b: TelegramBase | null = base) => machineChecks({
    seeyouraiHome: join(home, 'syai'), port: 1, platform: 'darwin', home,
    env: { PATH: '/usual' }, tmuxPath: async () => null,
    telegramBase: async () => b, only: ['telegram'],
  })

  test('absent and same: no row', async () => {
    expect((await doctor()).find(c => c.id === 'telegram')).toBeUndefined()
    plugin({ listed: '0.0.7' })
    expect((await doctor()).find(c => c.id === 'telegram')).toBeUndefined()
  })

  test('newer: an optional note, not a failure', async () => {
    plugin({ listed: '0.0.8' })
    const checks = await doctor()
    expect(checks.find(c => c.id === 'telegram')).toMatchObject({ required: false, state: 'warn', detail: expect.stringContaining('0.0.8 is newer than our base 0.0.7') })
    expect(formatChecks(checks)).toContain('This machine is ready for agents.')
    expect(machineOk(checks)).toBe(true)
  })

  test('no base to compare with: no row', async () => {
    plugin({ listed: '0.0.8' })
    expect((await doctor(null)).find(c => c.id === 'telegram')).toBeUndefined()
  })

  test('the default base is read from UPSTREAM.md', async () => {
    plugin({ listed: '9.9.9' })
    const checks = await machineChecks({ seeyouraiHome: join(home, 'syai'), port: 1, platform: 'darwin', home, env: { PATH: '/usual' }, tmuxPath: async () => null, only: ['telegram'] })
    expect(checks).toHaveLength(1)
    expect(checks[0]!.detail).toMatch(/^Upstream plugin 9\.9\.9 is newer than our base \d+\.\d+\.\d+ — /)
  })
})

test('UPSTREAM.md names the base file that is there, with its hash', () => {
  const doc = parseTelegramBase(readFileSync(join(SOURCE_ROOT, TELEGRAM_UPSTREAM_DOC), 'utf8'))
  expect(doc).not.toBeNull()
  const dir = join(SOURCE_ROOT, 'channels', 'telegram', 'upstream')
  const files = readdirSync(dir).filter(f => /^server-.+\.ts\.txt$/.test(f))
  expect(files).toEqual([`server-${doc!.version}.ts.txt`])
  expect(sha(readFileSync(join(dir, files[0]!)))).toBe(doc!.sha256)
})
