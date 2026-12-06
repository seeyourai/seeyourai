#!/usr/bin/env bun
// Compares a release of Anthropic's Telegram plugin with the one channels/telegram is based on,
// so a new upstream release is taken on purpose, never by surprise (channels/telegram/UPSTREAM.md).
//
//   bun scripts/telegram-upstream.ts [path/to/upstream/server.ts]
//
// Default path: the plugin marketplace copy Claude Code keeps on this machine. Prints whether it
// is the same file as our base and, if not, the upstream change (base -> new) as a diff: that is
// what to carry over into channels/telegram/telegram.ts by hand, then the new file replaces the
// base and UPSTREAM.md gets the new version and hash.

import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

// The unmodified upstream file our copy is based on: upstream/server-<version>.ts.txt.
const upstreamDir = join(import.meta.dir, '..', 'channels', 'telegram', 'upstream')
const baseName = readdirSync(upstreamDir).find(f => /^server-.+\.ts\.txt$/.test(f))
if (!baseName) throw new Error(`no server-<version>.ts.txt in ${upstreamDir}`)
const base = join(upstreamDir, baseName)
const version = baseName.slice('server-'.length, -'.ts.txt'.length)
const next = process.argv[2] ?? join(homedir(), '.claude', 'plugins', 'marketplaces', 'claude-plugins-official', 'external_plugins', 'telegram', 'server.ts')
if (!existsSync(next)) {
  console.error(`no upstream server.ts at ${next}; pass its path`)
  process.exit(2)
}
const sha = (p: string) => createHash('sha256').update(readFileSync(p)).digest('hex')
if (sha(base) === sha(next)) {
  console.log(`${next} is our base (${version}, sha256 ${sha(base)}): nothing to take`)
  process.exit(0)
}
console.log(`upstream changed since our base (${version}). sha256 of the new file: ${sha(next)}\n`)
const diff = Bun.spawnSync(['diff', '-u', base, next], { stdout: 'inherit', stderr: 'inherit' })
process.exit(diff.exitCode === 1 ? 1 : (diff.exitCode ?? 2))
