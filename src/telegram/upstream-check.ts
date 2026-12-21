// Has Anthropic released a Telegram plugin newer than the one channels/telegram is based on?
// A row of `seeyourai doctor`, shown only when the answer is yes: a note, never a failure.
//
// Our base (version and sha256 of upstream's server.ts) is read from channels/telegram/UPSTREAM.md,
// the one place it is written (a test checks it against upstream/server-<version>.ts.txt). The
// upstream side is what Claude Code keeps on this machine, when it keeps anything: the marketplace
// copy of the official plugin, and the versions in its plugin cache. No network.

import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { olderThan } from '../lib/claude/claude-version.ts'

/** Repository path of the file that records our base. */
export const TELEGRAM_UPSTREAM_DOC = 'channels/telegram/UPSTREAM.md'

export interface TelegramBase {
  version: string
  sha256: string
}

/** The base, from UPSTREAM.md's table. null when the table does not say. */
export function parseTelegramBase(doc: string): TelegramBase | null {
  const version = /^\|\s*Version\s*\|\s*([0-9][^\s|]*)\s*\|/m.exec(doc)?.[1]
  const sha256 = /^\|\s*sha256[^|]*\|\s*`?([0-9a-f]{64})`?\s*\|/m.exec(doc)?.[1]
  return version && sha256 ? { version, sha256 } : null
}

/** Where Claude Code keeps the official plugin, under a home directory. */
export function telegramPluginPaths(home: string) {
  const plugins = join(home, '.claude', 'plugins')
  return {
    marketplace: join(plugins, 'marketplaces', 'claude-plugins-official', 'external_plugins', 'telegram'),
    cache: join(plugins, 'cache', 'claude-plugins-official', 'telegram'),
  }
}

const SEMVER = /^\d+\.\d+\.\d+$/

/**
 * The note doctor shows, or null: same as our base, older, or no copy of the plugin here.
 * Newer = the highest version Claude Code has (marketplace plugin.json, cache folder names).
 * Different = the marketplace server.ts claims our version but is not the file we took.
 */
export function telegramUpstreamNote(home: string, base: TelegramBase): string | null {
  const { marketplace, cache } = telegramPluginPaths(home)
  let listed: string | undefined
  try {
    const v = JSON.parse(readFileSync(join(marketplace, '.claude-plugin', 'plugin.json'), 'utf8')).version
    if (typeof v === 'string' && SEMVER.test(v)) listed = v
  } catch {}
  const versions = [...(listed ? [listed] : []), ...(existsSync(cache) ? readdirSync(cache).filter(v => SEMVER.test(v)) : [])]
  if (!versions.length) return null
  const newest = versions.reduce((a, b) => (olderThan(a, b) ? b : a))
  const see = `see ${TELEGRAM_UPSTREAM_DOC}`
  if (olderThan(base.version, newest)) return `Upstream plugin ${newest} is newer than our base ${base.version} — ${see}.`
  // The cache copy is not compared: an install may have patched it in place.
  if (listed === base.version) {
    const server = join(marketplace, 'server.ts')
    if (existsSync(server)) {
      const sha = createHash('sha256').update(readFileSync(server)).digest('hex')
      if (sha !== base.sha256) return `Upstream plugin ${listed} is not the file our base ${base.version} was taken from (sha256 ${sha.slice(0, 12)}…) — ${see}.`
    }
  }
  return null
}
