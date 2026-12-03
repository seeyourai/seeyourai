// Claude Code's log of each MCP server, per launch (2.1.x):
//   <cache>/claude-cli-nodejs/<cwd-slug>/mcp-logs-<server>/<ISO start>.jsonl
// <cache> is ~/Library/Caches on macOS and $XDG_CACHE_HOME (else ~/.cache) on Linux. One file
// per claude process, named for when it started (`2026-12-03T16-03-57-481Z`), with the same
// name in every server's folder. Each line: {"debug"|"error": "...", timestamp, sessionId, cwd}.
// The slug is the folder with every character but a letter or digit made `-`. A server's name
// is made safe the same way: `plugin:telegram:telegram` logs to mcp-logs-plugin-telegram-telegram.

import { readdirSync, readFileSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { DeclaredChannel } from '../channels/channel-status.ts'
import { escapeCwd } from './transcript.ts'

export function claudeCacheRoot(o: { platform?: NodeJS.Platform; env?: Readonly<Record<string, string | undefined>>; home?: string } = {}): string {
  const home = o.home ?? homedir()
  const env = o.env ?? process.env
  if ((o.platform ?? process.platform) === 'darwin') return join(home, 'Library', 'Caches', 'claude-cli-nodejs')
  return join(env.XDG_CACHE_HOME || join(home, '.cache'), 'claude-cli-nodejs')
}

/** The names Claude Code may have given `dir`'s folder: for it and its real path. */
export function cwdSlugs(dir: string): string[] {
  let real = dir
  try {
    real = realpathSync(dir)
  } catch { /* not there: the literal path */ }
  return [...new Set([real, dir].flatMap(d => [d.replace(/[^a-zA-Z0-9]/g, '-'), escapeCwd(d)]))]
}

/** Does `logDir` (an `mcp-logs-…` folder) belong to this channel? A plugin names its own server. */
export function logDirIsChannel(logDir: string, c: Pick<DeclaredChannel, 'kind' | 'name'>): boolean {
  const safe = c.name.replace(/[^a-zA-Z0-9_-]/g, '-')
  return c.kind === 'server' ? logDir === `mcp-logs-${safe}` : logDir.startsWith(`mcp-logs-plugin-${safe}-`)
}

/** `2026-12-03T16-03-57-481Z.jsonl` → its time in ms; NaN for anything else. */
export function logStartedAt(file: string): number {
  const m = /^(\d{4}-\d\d-\d\dT\d\d)-(\d\d)-(\d\d)-(\d+)Z\.jsonl$/.exec(file)
  return m ? Date.parse(`${m[1]}:${m[2]}:${m[3]}.${m[4]}Z`) : NaN
}

const ls = (d: string) => {
  try {
    return readdirSync(d)
  } catch {
    return []
  }
}

/**
 * The log lines of the first claude started in `botDir` at or after `since` (ms), per channel.
 * The first, not the newest: one started later is somebody else's (a person's `claude` in the
 * same folder). A channel with no file yet is left out.
 */
export function launchLogs(o: { cacheRoot: string; botDir: string; channels: readonly Pick<DeclaredChannel, 'kind' | 'name'>[]; since: number }): { server: string; lines: string[] }[] {
  const dirs = cwdSlugs(o.botDir).map(s => join(o.cacheRoot, s)).flatMap(d => ls(d).filter(n => n.startsWith('mcp-logs-')).map(n => ({ dir: join(d, n), name: n })))
  // Claude starts after we spawn it, on the same clock, and the name keeps the milliseconds:
  // no slack, or the claude that ran just before counts as this one.
  const ours = (files: string[]) => files.filter(f => logStartedAt(f) >= o.since)
  const first = dirs.flatMap(d => ours(ls(d.dir))).sort((a, b) => logStartedAt(a) - logStartedAt(b))[0]
  if (!first) return []
  const out: { server: string; lines: string[] }[] = []
  for (const c of o.channels) {
    const lines = dirs.filter(d => logDirIsChannel(d.name, c)).flatMap(d => {
      try {
        return readFileSync(join(d.dir, first), 'utf8').split('\n').filter(Boolean)
      } catch {
        return []
      }
    })
    if (lines.length) out.push({ server: c.name, lines })
  }
  return out
}
