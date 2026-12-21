// Keep a declared plugin channel from being silently EXCLUDED by a per-project MCP
// allowlist in ~/.claude.json:
//
//   "projects": { "/Users/you/Development/my-bots": { "enabledMcpServers": ["computer-use"] } }
//
// The presence of `enabledMcpServers` means "only these". Toggling one server on in `/mcp`
// creates it, and every other server of that project, the plugin channel included, is
// dropped without an error, a retry or an mcp-log. The only trace is "1 setup issue: MCP".
// It survives restarts, and claude keys it to the GIT ROOT, so one toggle deafens every
// bot in that repo. `server:` channels (from the bot's `.mcp.json`) are not covered by this
// list, but they have one of their own that fails the same way: a past answer to Claude Code's
// "new MCP servers found" question can switch one off for the whole repo. That is
// mcp-json-approval.ts.
//
// The repair ADDS the declared channels: deleting the list would throw away what the
// operator enabled on purpose.

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { execCapture } from '../lib/core/proc.ts'
import type { PluginChannel } from './health.ts'
import type { Logger } from '../lib/core/log.ts'
import { writeFileAtomic } from '../lib/core/atomic-write.ts'

/** Where claude keeps its per-project config. */
export const claudeJsonPath = (home = homedir()) => join(home, '.claude.json')

/**
 * The MCP server names of a plugin channel: `plugin:<plugin>:<server>`, where `<server>` is
 * a key under `mcpServers` in the plugin's own .mcp.json. Read from disk: a guessed name
 * would match nothing.
 */
export async function pluginServerNames(cacheRoot: string, channel: PluginChannel): Promise<string[]> {
  // Every installed version: that path segment changes on plugin updates.
  const base = join(cacheRoot, channel.marketplace, channel.name)
  const { code, stdout } = await execCapture(['ls', base])
  if (code !== 0 || !stdout) return []

  const names = new Set<string>()
  for (const version of stdout.split('\n').map(s => s.trim()).filter(Boolean)) {
    try {
      const raw = await readFile(join(base, version, '.mcp.json'), 'utf8')
      const parsed = JSON.parse(raw) as { mcpServers?: Record<string, unknown> }
      for (const server of Object.keys(parsed.mcpServers ?? {})) {
        names.add(`plugin:${channel.name}:${server}`)
      }
    } catch {
      // No .mcp.json, or unreadable — that plugin version declares no server.
    }
  }
  return [...names]
}

/**
 * Which of `required` an allowlist would exclude. Pure. `undefined` = no allowlist =
 * everything is allowed, and must NOT be "repaired": creating one excludes every server it
 * does not name.
 */
export function missingFromAllowlist(allowlist: unknown, required: string[]): string[] {
  if (!Array.isArray(allowlist)) return []
  const have = new Set(allowlist.filter((v): v is string => typeof v === 'string'))
  return required.filter(name => !have.has(name))
}

/** The git root of `dir`, or null when it is in no repository. */
export async function gitRootOf(dir: string): Promise<string | null> {
  const { code, stdout } = await execCapture(['git', '-C', dir, 'rev-parse', '--show-toplevel'])
  const root = (stdout ?? '').trim()
  return code === 0 && root ? root : null
}

/** The key claude files this bot's project config under: the GIT ROOT, else the directory. */
export async function projectKeyFor(botDir: string): Promise<string> {
  return (await gitRootOf(botDir)) ?? botDir
}

export interface AllowlistCheck {
  projectKey: string
  /** Names an existing allowlist would have excluded (empty = nothing to do). */
  missing: string[]
  /** True when we wrote a repair. */
  repaired: boolean
}

/**
 * Make `required` MCP server names loadable for `projectKey`. Writes only when something
 * is missing, atomically and 0600. Never throws: it must not stop a bot from starting.
 * Callers hold the machine-wide launch gate, because every claude process rewrites
 * ~/.claude.json whole.
 */
export async function ensureChannelsAllowed(
  path: string,
  projectKey: string,
  required: string[],
  log?: Logger,
): Promise<AllowlistCheck> {
  const result: AllowlistCheck = { projectKey, missing: [], repaired: false }
  if (!required.length) return result

  try {
    const raw = await readFile(path, 'utf8')
    const doc = JSON.parse(raw) as { projects?: Record<string, Record<string, unknown>> }
    const entry = doc.projects?.[projectKey]
    if (!entry) return result // no entry yet — claude will create one without an allowlist

    const missing = missingFromAllowlist(entry.enabledMcpServers, required)
    result.missing = missing
    if (!missing.length) return result

    const before = (entry.enabledMcpServers as string[]).slice()
    entry.enabledMcpServers = [...before, ...missing]

    await writeFileAtomic(path, JSON.stringify(doc, null, 2), { mode: 0o600 })
    result.repaired = true

    await log?.(
      `mcp allowlist: ${projectKey} had enabledMcpServers=[${before.join(', ')}], which EXCLUDES ` +
        `${missing.join(', ')} — the declared channel would have been dropped silently before claude ever ` +
        `tried to start it. Added it back. This is a per-project allowlist keyed to the GIT ROOT, so it is ` +
        `shared by every agent in this repo; it is created by toggling any single server in /mcp.`,
    )
  } catch {
    // Unreadable / not JSON / unwritable — leave it exactly as found.
  }
  return result
}
