// Make a plugin channel's startup survive several bots launching at once. The telegram plugin
// starts with `bun install --no-summary && bun server.ts` in ONE SHARED node_modules; run
// concurrently some lose ("Failed to link which: EEXIST") and never reach the server: a deaf bot
// that looks healthy. Installing once first makes a bot's own install a cache hit.

import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { execCapture } from '../lib/core/proc.ts'
import type { Logger } from '../lib/core/log.ts'

/** Every installed version directory for a cached plugin, newest name last. */
async function versionDirs(cacheRoot: string, marketplace: string, name: string): Promise<string[]> {
  const base = join(cacheRoot, marketplace, name)
  try {
    const entries = await readdir(base, { withFileTypes: true })
    return entries.filter(e => e.isDirectory()).map(e => join(base, e.name)).sort()
  } catch {
    return []
  }
}

/** Populate the shared node_modules ONCE, from here, so each bot's own install is a cache
 *  hit. Best-effort. */
async function prewarmPluginDeps(cacheRoot: string, marketplace: string, name: string, log?: Logger): Promise<void> {
  for (const dir of await versionDirs(cacheRoot, marketplace, name)) {
    const { code, stderr } = await execCapture(['bun', 'install', '--no-summary'], { cwd: dir })
    if (code !== 0) {
      await log?.(`plugin prewarm: 'bun install' in ${dir} exited ${code} (${(stderr ?? '').trim().split('\n')[0] ?? ''}) — continuing`)
    }
  }
}

/** What a launch needs done to the shared plugin cache for this bot's plugin channels.
 *  Call while the machine-wide launch gate is held, or the pre-warm is a new race. */
export async function preparePluginChannels(
  cacheRoot: string,
  channels: Array<{ name: string; marketplace: string }>,
  log?: Logger,
): Promise<void> {
  for (const c of channels) {
    await prewarmPluginDeps(cacheRoot, c.marketplace, c.name, log).catch(() => {})
  }
}
