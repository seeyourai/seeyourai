// Tests for the per-project MCP allowlist that can silently drop a declared
// plugin channel (see src/lib/channels/mcp-project-allowlist.ts).

import { describe, expect, test } from 'bun:test'
import { readFile, writeFile, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ensureChannelsAllowed, missingFromAllowlist } from '../src/lib/channels/mcp-project-allowlist.ts'
import { mkdtemp } from './tmp'

const PROJECT = '/Users/you/Development/my-bots'
const TELEGRAM = 'plugin:telegram:telegram'

async function fixture(entry: Record<string, unknown>): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'allowlist-'))
  const path = join(dir, '.claude.json')
  await writeFile(path, JSON.stringify({ projects: { [PROJECT]: entry } }, null, 2))
  return path
}

const readEntry = async (path: string) =>
  (JSON.parse(await readFile(path, 'utf8')) as any).projects[PROJECT]

describe('missingFromAllowlist', () => {
  test('NO allowlist means everything is allowed — never report anything missing', () => {
    // The healthy state. Reporting a miss here would make the caller CREATE an
    // allowlist, which is the bug, not the fix.
    expect(missingFromAllowlist(undefined, [TELEGRAM])).toEqual([])
    expect(missingFromAllowlist(null, [TELEGRAM])).toEqual([])
  })

  test('an allowlist that omits the channel excludes it', () => {
    // What toggling one unrelated server in /mcp leaves behind.
    expect(missingFromAllowlist(['computer-use'], [TELEGRAM])).toEqual([TELEGRAM])
  })

  test('an allowlist that names the channel is fine', () => {
    expect(missingFromAllowlist(['computer-use', TELEGRAM], [TELEGRAM])).toEqual([])
  })

  test('an EMPTY allowlist still excludes — [] is not "no allowlist"', () => {
    expect(missingFromAllowlist([], [TELEGRAM])).toEqual([TELEGRAM])
  })

  test('non-string junk in the list is ignored rather than matched', () => {
    expect(missingFromAllowlist([null, 7, TELEGRAM], [TELEGRAM])).toEqual([])
  })
})

describe('ensureChannelsAllowed', () => {
  test('repairs additively, keeping what the operator enabled', async () => {
    const path = await fixture({ enabledMcpServers: ['computer-use'], other: 'untouched' })
    const result = await ensureChannelsAllowed(path, PROJECT, [TELEGRAM])

    expect(result.repaired).toBe(true)
    expect(result.missing).toEqual([TELEGRAM])
    const entry = await readEntry(path)
    expect(entry.enabledMcpServers).toEqual(['computer-use', TELEGRAM])
    expect(entry.other).toBe('untouched')
  })

  test('does NOT create an allowlist where none exists', async () => {
    // Creating one would disable every server not named — what
    // this file exists to prevent.
    const path = await fixture({ hasTrustDialogAccepted: true })
    const before = await readFile(path, 'utf8')

    const result = await ensureChannelsAllowed(path, PROJECT, [TELEGRAM])

    expect(result.repaired).toBe(false)
    expect(await readFile(path, 'utf8')).toBe(before)
  })

  test('is idempotent — a second run writes nothing', async () => {
    const path = await fixture({ enabledMcpServers: ['computer-use'] })
    await ensureChannelsAllowed(path, PROJECT, [TELEGRAM])
    const afterFirst = await readFile(path, 'utf8')

    const second = await ensureChannelsAllowed(path, PROJECT, [TELEGRAM])

    expect(second.repaired).toBe(false)
    expect(await readFile(path, 'utf8')).toBe(afterFirst)
  })

  test('leaves the file at mode 0600 — it holds oauth credentials', async () => {
    const path = await fixture({ enabledMcpServers: ['computer-use'] })
    await ensureChannelsAllowed(path, PROJECT, [TELEGRAM])
    expect((await stat(path)).mode & 0o777).toBe(0o600)
  })

  test('an absent project entry is left alone', async () => {
    const path = await fixture({ enabledMcpServers: ['computer-use'] })
    const before = await readFile(path, 'utf8')

    const result = await ensureChannelsAllowed(path, '/some/other/repo', [TELEGRAM])

    expect(result.repaired).toBe(false)
    expect(await readFile(path, 'utf8')).toBe(before)
  })

  test('never throws on a missing or malformed file', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'allowlist-'))
    const missing = join(dir, 'nope.json')
    expect((await ensureChannelsAllowed(missing, PROJECT, [TELEGRAM])).repaired).toBe(false)

    const junk = join(dir, 'junk.json')
    await writeFile(junk, 'not json {{{')
    expect((await ensureChannelsAllowed(junk, PROJECT, [TELEGRAM])).repaired).toBe(false)
  })

  test('no required names means no work', async () => {
    const path = await fixture({ enabledMcpServers: ['computer-use'] })
    const before = await readFile(path, 'utf8')
    expect((await ensureChannelsAllowed(path, PROJECT, [])).repaired).toBe(false)
    expect(await readFile(path, 'utf8')).toBe(before)
  })
})
