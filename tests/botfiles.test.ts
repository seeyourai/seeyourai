// Tests for the dashboard's read-only file browser (src/lib/bot/botfiles.ts).
//
// These assert SECURITY properties, not formatting. By default the
// dashboard asks this machine and the tailnet for no sign-in, so any caller there
// can reach these functions and containment is the only thing standing between a browser tab and the rest
// of the disk. This pins them down so a
// refactor of the UI on top cannot quietly regress them.
//
// Everything runs against a throwaway temp tree. No test here may touch a real
// bot's directory.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { blockedReason, browseBotDir, MAX_READ_BYTES, readBotFile } from '../src/lib/bot/botfiles.ts'
import { mkdtemp } from './tmp'

const BOT = 'alpha'
let root: string // temp root holding both the bot dir and an "outside" dir
let botDir: string
let outside: string

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'syai-botfiles-'))
  botDir = join(root, 'brains', BOT)
  outside = join(root, 'secrets')
  await mkdir(join(botDir, 'memory'), { recursive: true })
  await mkdir(outside, { recursive: true })

  await writeFile(join(botDir, 'CLAUDE.md'), '# alpha\n')
  await writeFile(join(botDir, 'memory', 'note.md'), 'a memory\n')
  // Secret-bearing things the denylist must catch.
  await mkdir(join(botDir, 'vault'), { recursive: true })
  await writeFile(join(botDir, 'vault', 'private.md'), 'TOP SECRET\n')
  await writeFile(join(botDir, '.env'), 'TELEGRAM_TOKEN=live-token\n')
  // The file a traversal would be trying to reach.
  await writeFile(join(outside, 'passwd-ish'), 'root:x:0:0\n')
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

describe('containment', () => {
  test('a relative path climbing out of the bot dir is refused', async () => {
    for (const bad of ['..', '../..', '../../secrets', 'memory/../../../secrets/passwd-ish']) {
      await expect(readBotFile(BOT, botDir, bad)).rejects.toThrow()
    }
  })

  test('an absolute path is treated as bot-relative, never as filesystem-absolute', async () => {
    // The leading slash is stripped, so this resolves INSIDE the bot dir and
    // simply does not exist — it must never read the real /etc/passwd.
    await expect(readBotFile(BOT, botDir, '/etc/passwd')).rejects.toThrow()
  })

  test('a SYMLINK pointing outside the bot dir cannot be read through', async () => {
    // The case plain string-prefix checking misses: the path never contains
    // '..', and only resolves outside once the link is followed.
    await symlink(join(outside, 'passwd-ish'), join(botDir, 'escape.md'))
    await expect(readBotFile(BOT, botDir, 'escape.md')).rejects.toThrow(/escapes the agent directory/)
  })

  test('a symlinked DIRECTORY pointing outside cannot be listed through', async () => {
    await symlink(outside, join(botDir, 'outlink'))
    await expect(browseBotDir(BOT, botDir, 'outlink')).rejects.toThrow(/escapes the agent directory/)
  })

  test('legitimate paths inside the agent still work', async () => {
    const f = await readBotFile(BOT, botDir, 'memory/note.md')
    expect(f.content).toBe('a memory\n')
    const dir = await browseBotDir(BOT, botDir, 'memory')
    expect(dir.entries.map(e => e.name)).toContain('note.md')
  })
})

describe('denylist: lists but marks, never hides', () => {
  test('secret-bearing entries stay VISIBLE in the listing, with a reason', async () => {
    const listing = await browseBotDir(BOT, botDir, '')
    const names = listing.entries.map(e => e.name)
    // The point of the design: a file that silently vanished would invite
    // someone to go hunting for it by hand.
    expect(names).toContain('vault')
    expect(names).toContain('.env')
    expect(listing.entries.find(e => e.name === 'vault')?.blocked).toBeTruthy()
    expect(listing.entries.find(e => e.name === '.env')?.blocked).toBeTruthy()
    // ...while ordinary files are not marked.
    expect(listing.entries.find(e => e.name === 'CLAUDE.md')?.blocked).toBeNull()
  })

  test('the CONTENTS of a denylisted file are refused', async () => {
    await expect(readBotFile(BOT, botDir, '.env')).rejects.toThrow(/not shown/)
    await expect(readBotFile(BOT, botDir, 'vault/private.md')).rejects.toThrow(/not shown/)
  })

  test('listing inside a denylisted directory is refused, so filenames do not leak', async () => {
    await expect(browseBotDir(BOT, botDir, 'vault')).rejects.toThrow(/not shown/)
  })

  test('the denylist matches per path SEGMENT, at any depth', () => {
    expect(blockedReason('vault')).toBeTruthy()
    expect(blockedReason('vault/deep/nested.md')).toBeTruthy()
    expect(blockedReason('a/b/.env')).toBeTruthy()
    expect(blockedReason('config/id_ed25519')).toBeTruthy()
    expect(blockedReason('certs/server.pem')).toBeTruthy()
    // Not secrets — noisy at worst.
    expect(blockedReason('memory/note.md')).toBeNull()
    expect(blockedReason('node_modules/pkg/index.js')).toBeNull()
  })
})

describe('read limits', () => {
  test('a binary file is refused rather than rendered as mojibake', async () => {
    await writeFile(join(botDir, 'blob.bin'), Buffer.from([0x41, 0x00, 0x42, 0x43]))
    await expect(readBotFile(BOT, botDir, 'blob.bin')).rejects.toThrow(/binary/)
  })

  test('an oversized file is truncated to the cap, not streamed whole', async () => {
    await writeFile(join(botDir, 'big.md'), 'x'.repeat(MAX_READ_BYTES + 5000))
    const f = await readBotFile(BOT, botDir, 'big.md')
    expect(f.truncated).toBe(true)
    expect(f.content.length).toBe(MAX_READ_BYTES)
    expect(f.size).toBe(MAX_READ_BYTES + 5000) // real size still reported honestly
  })

  test('a directory is not readable as a file', async () => {
    await expect(readBotFile(BOT, botDir, 'memory')).rejects.toThrow(/directory/)
  })
})
