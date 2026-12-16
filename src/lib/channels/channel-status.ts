// Is this bot reachable on a channel right now? Config is an INTENTION; this reports the
// OBSERVED state: ✓ only for a live process inside that bot's own tmux subtree. Anything that
// could not be confirmed says so.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { descendantPids, readProcTable, type ProcRow } from '../system/proc.ts'
import { panePids } from '../system/tmux.ts'
import { isTelegramChannel, pluginsInDevFlag } from '../bot/channel-flags.ts'
import { olderThan } from '../claude/claude-version.ts'
import { isChannelServerSpec, runsChannelServer } from './channel-setup.ts'
import type { DeliveryMode } from './delivery.ts'

export type ChannelKind = 'plugin' | 'server'

export interface DeclaredChannel {
  /** As written in BOT_CMD, e.g. `plugin:telegram@claude-plugins-official`. */
  spec: string
  kind: ChannelKind
  /** Short name for display: `telegram`, `mail`, `web`. */
  name: string
  /** Substring identifying this channel's process in a ps listing. A server channel is also
   *  found as `<binary> internal channel <name>` (runsChannelServer). */
  marker: string
  /** For a server channel another program provides (its .mcp.json entry is not one of ours):
   *  that entry's command line, found in a ps listing like `marker` (withMcpProcesses). */
  process?: string
}

export type ChannelHealth = 'connected' | 'not-connected' | 'unknown'

export interface ChannelState extends DeclaredChannel {
  health: ChannelHealth
  /** Plain-language detail, shown next to the marker. Never empty. */
  detail: string
  /** PID of the process backing it, when connected. */
  pid?: number
  /** Not connected, but it WAS up in this session and went away (not "never started"). */
  stopped?: boolean
}

export interface BotChannelStatus {
  bot: string
  /** Whether the bot's tmux session exists and gave us a subtree to inspect. */
  agentUp: boolean
  channels: ChannelState[]
  /** Set when we could not inspect at all — status is `unknown`, not `down`. */
  note?: string
}

const SERVER_CHANNEL_RE = /^server:([\w.-]+)$/
const PLUGIN_CHANNEL_RE = /^plugin:([^@\s]+)@(\S+)$/
const CHANNEL_FLAGS = new Set(['--channels', '--dangerously-load-development-channels'])

/** Every channel a BOT_CMD declares, plugin: AND server:, with its process marker. */
export function declaredChannels(botCmd: string): DeclaredChannel[] {
  const tokens = botCmd.split(/\s+/).filter(Boolean)
  const out: DeclaredChannel[] = []
  const seen = new Set<string>()

  for (let i = 0; i < tokens.length; i++) {
    if (!CHANNEL_FLAGS.has(tokens[i] ?? '')) continue
    for (let j = i + 1; j < tokens.length; j++) {
      const tok = tokens[j]
      if (!tok || tok.startsWith('--')) break
      // `--channels` takes a comma-joined list; the dev flag is space-separated.
      for (const raw of tok.split(',')) {
        const spec = raw.trim().replace(/^['"]|['"]$/g, '')
        if (!spec || seen.has(spec)) continue

        const plugin = PLUGIN_CHANNEL_RE.exec(spec)
        if (plugin) {
          seen.add(spec)
          out.push({
            spec,
            kind: 'plugin',
            name: plugin[1]!,
            marker: `/plugins/cache/${plugin[2]!}/${plugin[1]!}/`,
          })
          continue
        }
        const server = SERVER_CHANNEL_RE.exec(spec)
        if (server) {
          seen.add(spec)
          out.push({ spec, kind: 'server', name: server[1]!, marker: `/channels/${server[1]!}/server.ts` })
        }
      }
    }
  }
  return out
}

/** The web server of a bot on a local model: claude loads it from .mcp.json (`--mcp-config`),
 *  so BOT_CMD names no channel for it, and messages are typed in rather than pushed. */
export const MCP_WEB_CHANNEL: DeclaredChannel = { spec: 'mcp-config:web', kind: 'server', name: 'web', marker: '/channels/web/server.ts' }

/** Does the bot's .mcp.json (in its folder) declare the MCP server `name`? Unreadable = no. */
export function mcpServerDeclared(botDir: string, name: string): boolean {
  try {
    return Boolean(JSON.parse(readFileSync(join(botDir, '.mcp.json'), 'utf8'))?.mcpServers?.[name])
  } catch {
    return false
  }
}

/** Does the bot's .mcp.json declare the web chat server? */
export const hasWebServer = (botDir: string): boolean => mcpServerDeclared(botDir, 'web')

/** The `mcpWeb` of botChannels, decided one way for `bot status` and the fleet: the web server
 *  in .mcp.json is how the bot is reached only when its messages are typed in (a local model,
 *  or BOT_DELIVERY=typed). A bot on pushed channels is reached through BOT_CMD's web, if any. */
export function webOverMcp(botDir: string, delivery: { mode: DeliveryMode }): boolean {
  return delivery.mode === 'typed' && hasWebServer(botDir)
}

/** Does this bot have a mail channel at all: `server:mail` in BOT_CMD, or a mail server in
 *  .mcp.json (typed delivery)? Without one there is no mailbox reader to check. */
export function hasMailChannel(botCmd: string, botDir: string): boolean {
  return declaredChannels(botCmd).some(c => c.name === 'mail') || mcpServerDeclared(botDir, 'mail')
}

/** The command line ps shows for a .mcp.json entry another program provides, or null when the
 *  entry is ours, missing or unreadable. Its arguments when it has any (the script), so the
 *  same program run from another path for the interpreter still matches. */
export function mcpServerProcess(botDir: string, name: string): string | null {
  let spec: { command?: unknown; args?: unknown } | undefined
  try {
    spec = JSON.parse(readFileSync(join(botDir, '.mcp.json'), 'utf8'))?.mcpServers?.[name]
  } catch {
    return null
  }
  if (!spec || isChannelServerSpec(spec, name)) return null
  const args = Array.isArray(spec.args) ? spec.args.filter((a): a is string => typeof a === 'string') : []
  const line = args.length ? args.join(' ') : typeof spec.command === 'string' ? spec.command : ''
  return line.trim() || null
}

/** `channels`, each server channel that another program provides (its .mcp.json entry is not
 *  ours, as for a third-party Buzz channel) given that program's command line to look for. */
export function withMcpProcesses(channels: DeclaredChannel[], botDir: string | undefined): DeclaredChannel[] {
  if (!botDir) return channels
  return channels.map(c => {
    if (c.kind !== 'server') return c
    const line = mcpServerProcess(botDir, c.name)
    return line ? { ...c, process: line } : c
  })
}

/** Is `command` (as ps prints it) the process behind channel `c`? */
export function runsDeclaredChannel(command: string, c: DeclaredChannel): boolean {
  if (c.kind === 'plugin') return command.includes(c.marker)
  return runsChannelServer(command, c.name) || (c.process !== undefined && command.includes(c.process))
}

/** What a bot can be reached on: BOT_CMD's channels, and `mcpWeb`, a web server it loads from .mcp.json (webOverMcp). */
export function botChannels(botCmd: string, o: { mcpWeb?: boolean; botDir?: string } = {}): DeclaredChannel[] {
  const out = declaredChannels(botCmd)
  return withMcpProcesses(o.mcpWeb && !out.some(c => c.name === 'web') ? [...out, MCP_WEB_CHANNEL] : out, o.botDir)
}

/** Resolve each declared channel against a real process table, scoped to the
 *  pids belonging to this bot. Two bots run the same plugin out of the same
 *  cache dir, so an unscoped match would report a dead channel as healthy. */
export function resolveChannelStates(
  subtreePids: Set<number>,
  channels: DeclaredChannel[],
  rows: readonly Pick<ProcRow, 'pid' | 'ppid' | 'command'>[],
): ChannelState[] {
  if (!rows.length) {
    return channels.map(c => ({ ...c, health: 'unknown' as const, detail: 'process table unreadable — cannot verify' }))
  }
  const mine = rows.filter(r => subtreePids.has(r.pid))
  return channels.map(c => {
    const hit = mine.find(r => runsDeclaredChannel(r.command, c))
    if (hit) return { ...c, health: 'connected' as const, detail: `live process pid ${hit.pid}`, pid: hit.pid }
    return {
      ...c,
      health: 'not-connected' as const,
      detail: `${c.spec === MCP_WEB_CHANNEL.spec ? 'in .mcp.json' : 'declared in BOT_CMD'} but no process for it — the agent cannot send or receive here`,
    }
  })
}

/** Every pid under a bot's tmux session, including the pane roots themselves. */
export async function botSubtreePids(tmuxSession: string, rows: readonly Pick<ProcRow, 'pid' | 'ppid'>[]): Promise<Set<number>> {
  const roots = await panePids(tmuxSession)
  return new Set([...roots, ...descendantPids(roots, rows)])
}

/** `rows` lets a caller inspecting MANY bots read the process table once and
 *  pass it in. Reading it per bot is both slower and less honest: each bot would
 *  be judged against a different instant, so a fleet view could show two
 *  mutually-impossible states in the same render. Omit it for a single bot. */
export async function botChannelStatus(
  bot: string,
  tmuxSession: string,
  botCmd: string,
  rows?: ProcRow[],
  /** `botDir`: its folder, whose .mcp.json says which program runs a channel seeyourai does not ship. */
  o: { mcpWeb?: boolean; botDir?: string } = {},
): Promise<BotChannelStatus> {
  const channels = botChannels(botCmd, o)
  rows ??= await readProcTable()
  if (!rows.length) {
    return {
      bot,
      agentUp: false,
      channels: channels.map(c => ({ ...c, health: 'unknown', detail: 'process table unreadable — cannot verify' })),
      note: 'could not read the process table',
    }
  }
  const pids = await botSubtreePids(tmuxSession, rows)
  if (!pids.size) {
    return {
      bot,
      agentUp: false,
      channels: channels.map(c => ({
        ...c,
        health: 'not-connected',
        detail: 'the agent itself is not running, so no channel can be up',
      })),
      note: `no tmux session '${tmuxSession}'`,
    }
  }
  return { bot, agentUp: true, channels: resolveChannelStates(pids, channels, rows) }
}

const MARK: Record<ChannelHealth, string> = { connected: '✓', 'not-connected': '✗', unknown: '?' }
const LABEL: Record<ChannelHealth, string> = {
  connected: 'connected',
  'not-connected': 'NOT CONNECTED',
  unknown: 'UNKNOWN',
}

/** Human-readable block for one bot. */
export function formatChannelStatus(s: BotChannelStatus): string {
  const lines: string[] = []
  if (!s.channels.length) {
    lines.push('  (no channels declared — this agent is not reachable on any channel)')
    return lines.join('\n')
  }
  const width = Math.max(...s.channels.map(c => c.name.length))
  for (const c of s.channels) {
    lines.push(`  ${c.name.padEnd(width)}  ${MARK[c.health]} ${LABEL[c.health]} (${c.detail})`)
  }
  return lines.join('\n')
}

/** From this Claude Code on, a plugin named in --dangerously-load-development-channels is never started (2.1.345 still did). */
export const PLUGIN_DEV_FLAG_BROKEN_FROM = '2.1.346'

/** The words for a Telegram plugin that sits in the development flag on a Claude Code that no longer starts it. */
export function pluginDevFlagNote(botCmd: string, spec: string, claudeVersion: string | undefined): string | undefined {
  if (!claudeVersion || olderThan(claudeVersion, PLUGIN_DEV_FLAG_BROKEN_FROM)) return undefined
  if (!spec.startsWith('plugin:') || !isTelegramChannel(spec) || !pluginsInDevFlag(botCmd).includes(spec)) return undefined
  return `Claude Code ${claudeVersion} doesn't start the Telegram plugin from --dangerously-load-development-channels. ` +
    'Switch this agent to the built-in server:telegram (same token and access list): docs/TELEGRAM.md#switching-an-agent-to-servertelegram'
}

/** Channels with the explanation as the detail of a Telegram plugin that has no process for that reason.
 *  `stopped` words a channel that was up in this session and then went away (channel-watch.ts): that is
 *  not the dev-flag case, so its words replace the dev-flag explanation. */
export function explainPluginDevFlag(
  channels: ChannelState[],
  botCmd: string,
  claudeVersion: string | undefined,
  stopped?: (c: ChannelState) => string | undefined,
): ChannelState[] {
  return channels.map(c => {
    if (c.health !== 'not-connected') return c
    const gone = stopped?.(c)
    if (gone) return { ...c, detail: gone, stopped: true }
    const note = pluginDevFlagNote(botCmd, c.spec, claudeVersion)
    return note ? { ...c, detail: note } : c
  })
}
