// Giving a bot the real mail CHANNEL — codifying the one known-working setup so it
// is not hand-wired per bot (which leaves bots deaf
// and every new `add`-ed bot a silent swallower).
//
// Two things have to be true for a bot to actually RECEIVE mail (not just
// drain it into a tool-server black hole — see mail-doctor.ts):
//   1. a .mcp.json in the bot's cwd that DEFINES the `mail` server, and
//   2. a BOT_CMD that LOADS it as a channel
//      (`--dangerously-load-development-channels server:mail`).
// Miss either and the bot is deaf or swallowing. These pure helpers make both
// idempotent so provisioning is safe to run repeatedly and never clobbers a bot's
// other MCP servers or launch flags.
//
// A channel server imports no packages (channels/stdio-mcp.ts speaks MCP), so nothing is
// installed for it: a checkout that has the server file can run it, and a binary has it built in.

import { bunSafeFlags } from '../core/dev-run.ts'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { compiledBinary } from '../core/assets.ts'

export interface McpServerSpec {
  command: string
  args: string[]
  env?: Record<string, string>
}

/** The channel servers of channels/, each an MCP server on stdio. */
export const CHANNEL_SERVERS = ['mail', 'web', 'scheduler', 'telegram', 'buzz'] as const
export type ChannelServer = (typeof CHANNEL_SERVERS)[number]

/**
 * How Claude Code starts one of the harness's channel servers, in a bot's .mcp.json:
 *   from a checkout    bun <harnessDir>/channels/<name>/server.ts
 *   a compiled binary  <the binary> internal channel <name>   (the server is built into it)
 * `binary`: the binary to name; by default this process, when it is one.
 */
export function channelServerSpec(name: ChannelServer | 'probe', harnessDir: string, binary: string | null = compiledBinary()): McpServerSpec {
  return binary ? { command: binary, args: ['internal', 'channel', name] } : { command: 'bun', args: [...bunSafeFlags(harnessDir), join(harnessDir, 'channels', name, 'server.ts')] }
}

/** Why this harness cannot run channel `name`, or null when it can. Only a checkout too old
 *  to have the server can't: there is nothing to install. */
export function missingChannelServer(name: ChannelServer, harnessDir: string, binary: string | null = compiledBinary()): string | null {
  if (binary) return null
  const file = join(harnessDir, 'channels', name, 'server.ts')
  return existsSync(file) ? null : `its harness (${harnessDir}) has no ${name} channel: update it first`
}

/** The do-nothing channel server the channels check starts (channels/probe, src/commands/channels-check.ts); no agent has it. */
export const probeServerSpec = (harnessDir: string, binary?: string | null): McpServerSpec => channelServerSpec('probe', harnessDir, binary)
export const mailServerSpec = (harnessDir: string, binary?: string | null): McpServerSpec => channelServerSpec('mail', harnessDir, binary)
export const webServerSpec = (harnessDir: string, binary?: string | null): McpServerSpec => channelServerSpec('web', harnessDir, binary)
export const schedulerServerSpec = (harnessDir: string, binary?: string | null): McpServerSpec => channelServerSpec('scheduler', harnessDir, binary)
export const telegramServerSpec = (harnessDir: string, binary?: string | null): McpServerSpec => channelServerSpec('telegram', harnessDir, binary)
export const buzzServerSpec = (harnessDir: string, binary?: string | null): McpServerSpec => channelServerSpec('buzz', harnessDir, binary)

/** Is this .mcp.json entry one of ours for that channel, in either form (from any checkout or binary)? */
export function isChannelServerSpec(spec: unknown, name: string): boolean {
  const args = (spec as { args?: unknown } | null)?.args
  if (!Array.isArray(args)) return false
  return args.some(a => typeof a === 'string' && a.endsWith(`/channels/${name}/server.ts`)) || args.join(' ') === `internal channel ${name}`
}

/** Is this process (its command line, as ps prints it) the channel server `name`, in either form? */
export function runsChannelServer(command: string, name: string): boolean {
  return command.includes(`/channels/${name}/server.ts`) || new RegExp(`(^|\\s)internal channel ${name}(\\s|$)`).test(command)
}

// Merge one server into a bot's .mcp.json without disturbing anything else.
// Returns the new JSON text and whether it actually changed (so a caller can stay
// quiet + skip a write when the bot is already provisioned). Preserves unrelated
// servers and top-level keys; only touches mcpServers[name].
export function mergeMcpServer(
  existingJson: string | null | undefined,
  name: string,
  spec: McpServerSpec,
): { json: string; changed: boolean } {
  let root: Record<string, unknown> = {}
  if (existingJson && existingJson.trim()) {
    try {
      const parsed = JSON.parse(existingJson)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) root = parsed as Record<string, unknown>
    } catch {
      // Unparseable .mcp.json — do NOT silently overwrite a human's file. Signal
      // no-change so the caller surfaces it rather than clobbering.
      return { json: existingJson, changed: false }
    }
  }
  const servers = (root.mcpServers && typeof root.mcpServers === 'object' && !Array.isArray(root.mcpServers)
    ? (root.mcpServers as Record<string, unknown>)
    : {}) as Record<string, unknown>
  const desired: McpServerSpec = { command: spec.command, args: [...spec.args], ...(spec.env ? { env: spec.env } : {}) }
  const current = servers[name]
  if (current && JSON.stringify(current) === JSON.stringify(desired)) {
    return { json: existingJson ?? JSON.stringify(root, null, 2) + '\n', changed: false }
  }
  const nextServers = { ...servers, [name]: desired }
  const next = { ...root, mcpServers: nextServers }
  return { json: JSON.stringify(next, null, 2) + '\n', changed: true }
}

/** The reverse of mergeMcpServer: takes one server out, and nothing else. */
export function removeMcpServer(existingJson: string | null | undefined, name: string): { json: string; changed: boolean } {
  const same = { json: existingJson ?? '', changed: false }
  let root: { mcpServers?: Record<string, unknown> }
  try {
    root = JSON.parse(existingJson ?? '')
  } catch {
    return same
  }
  const servers = root?.mcpServers
  if (!servers || typeof servers !== 'object' || !(name in servers)) return same
  const { [name]: _, ...rest } = servers
  return { json: JSON.stringify({ ...root, mcpServers: rest }, null, 2) + '\n', changed: true }
}

// The dev-channels flag with a set of servers, e.g.
//   --dangerously-load-development-channels server:mail server:web
const FLAG = '--dangerously-load-development-channels'

// Idempotently ensure BOT_CMD loads `server:<name>` as a channel. If the flag is
// absent it's added; if present with other servers, the server is appended; if it
// already loads this server, the command is returned unchanged. Never duplicates
// and never disturbs the rest of the command.
export function ensureChannelFlag(botCmd: string, server = 'mail'): { cmd: string; changed: boolean } {
  const token = `server:${server}`
  const cmd = botCmd.trim() || 'claude'
  if (!cmd.includes(FLAG)) {
    return { cmd: `${cmd} ${FLAG} ${token}`, changed: true }
  }
  // Already loading development channels — is THIS server among them?
  // The flag's value is the run of `server:*` (and `plugin:*`) tokens after it.
  const re = new RegExp(`${FLAG.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')}((?:\\s+(?:server|plugin):[^\\s]+)*)`)
  const m = cmd.match(re)
  if (m && new RegExp(`(?:^|\\s)${token}(?:\\s|$)`).test(m[1] ?? '')) {
    return { cmd, changed: false } // already loads it
  }
  // Append the server right after the existing flag's server list.
  if (m) {
    const insertAt = m.index! + m[0].length
    return { cmd: cmd.slice(0, insertAt) + ` ${token}` + cmd.slice(insertAt), changed: true }
  }
  // Fallback (shouldn't hit): flag present but unmatched — append a fresh flag.
  return { cmd: `${cmd} ${FLAG} ${token}`, changed: true }
}

const flagWithServers = () => new RegExp(`\\s*${FLAG}((?:\\s+(?:server|plugin):[^\\s]+)*)`)

/** Does this command load `server:<name>` as a channel? */
export function hasChannelFlag(botCmd: string, server: string): boolean {
  return (flagWithServers().exec(botCmd)?.[1] ?? '').split(/\s+/).includes(`server:${server}`)
}

/** The reverse of ensureChannelFlag. The flag goes too when nothing is left behind it. */
export function removeChannelFlag(botCmd: string, server: string): { cmd: string; changed: boolean } {
  const m = flagWithServers().exec(botCmd)
  if (!m || !hasChannelFlag(botCmd, server)) return { cmd: botCmd, changed: false }
  const left = m[1]!.split(/\s+/).filter(t => t && t !== `server:${server}`)
  return { cmd: botCmd.replace(m[0], () => (left.length ? ` ${FLAG} ${left.join(' ')}` : '')).trim(), changed: true }
}
