// Is this bot reachable on a channel right now? Config is an INTENTION; this reports the
// OBSERVED state: ✓ only for a live process inside that bot's own tmux subtree. Anything that
// could not be confirmed says so.

import { descendantPids, readProcTable, type ProcRow } from '../system/proc.ts'
import { panePids } from '../system/tmux.ts'
import { runsChannelServer } from './channel-setup.ts'
import { pluginFix, pluginOfChannel, pluginSays, userPlugins, type PluginLookup } from '../claude/plugins.ts'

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
}

export type ChannelHealth = 'connected' | 'not-connected' | 'unknown'

export interface ChannelState extends DeclaredChannel {
  health: ChannelHealth
  /** Plain-language detail, shown next to the marker. Never empty. */
  detail: string
  /** PID of the process backing it, when connected. */
  pid?: number
  /** The one command that fixes it, when that is known: its plugin is not installed. */
  fix?: string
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

/** Every channel a BOT_CMD declares, plugin: AND server:, with its process marker.
 *  channel-health tracks only plugin channels, because it KILLS on absence. */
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

/** What a bot can be reached on: BOT_CMD's channels, and `mcpWeb`, a web server it loads from .mcp.json. */
export function botChannels(botCmd: string, o: { mcpWeb?: boolean } = {}): DeclaredChannel[] {
  const out = declaredChannels(botCmd)
  return o.mcpWeb && !out.some(c => c.name === 'web') ? [...out, MCP_WEB_CHANNEL] : out
}

/** A plugin channel that cannot come up because its plugin is not installed (or is turned off).
 *  Claude Code starts without it and says nothing, so this is the thing to say. */
function pluginMissing(c: DeclaredChannel, plugins: PluginLookup | undefined): Pick<ChannelState, 'detail' | 'fix'> | null {
  const plugin = c.kind === 'plugin' && plugins ? pluginOfChannel(c.spec) : null
  const state = plugin ? plugins!(plugin) : 'installed'
  if (!plugin || state === 'installed') return null
  const fix = pluginFix(plugin, state)
  return { detail: `${pluginSays(plugin, state)} on this machine — run: ${fix}, then restart the bot`, fix }
}

/** Not connected: why, as plainly as is known. */
function notConnected(c: DeclaredChannel, why: string, plugins: PluginLookup | undefined): ChannelState {
  return { ...c, health: 'not-connected', ...(pluginMissing(c, plugins) ?? { detail: why }) }
}

/** Resolve each declared channel against a real process table, scoped to the
 *  pids belonging to this bot. Two bots run the same plugin out of the same
 *  cache dir, so an unscoped match would report a dead channel as healthy.
 *  `plugins` says which plugins are installed, so a channel whose plugin is not says that. */
export function resolveChannelStates(
  subtreePids: Set<number>,
  channels: DeclaredChannel[],
  rows: readonly Pick<ProcRow, 'pid' | 'ppid' | 'command'>[],
  plugins?: PluginLookup,
): ChannelState[] {
  if (!rows.length) {
    return channels.map(c => ({ ...c, health: 'unknown' as const, detail: 'process table unreadable — cannot verify' }))
  }
  const mine = rows.filter(r => subtreePids.has(r.pid))
  return channels.map(c => {
    const hit = mine.find(r => (c.kind === 'server' ? runsChannelServer(r.command, c.name) : r.command.includes(c.marker)))
    if (hit) return { ...c, health: 'connected' as const, detail: `live process pid ${hit.pid}`, pid: hit.pid }
    return notConnected(c, `${c.spec === MCP_WEB_CHANNEL.spec ? 'in .mcp.json' : 'declared in BOT_CMD'} but no process for it — the bot cannot send or receive here`, plugins)
  })
}

/** This user's installed plugins, read only when a plugin channel is declared. */
export async function pluginsFor(channels: readonly DeclaredChannel[]): Promise<PluginLookup | undefined> {
  if (!channels.some(c => c.kind === 'plugin')) return undefined
  return userPlugins().catch(() => undefined)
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
  /** `plugins`: which plugins are installed. Default this user's; null = don't look. */
  o: { mcpWeb?: boolean; plugins?: PluginLookup | null } = {},
): Promise<BotChannelStatus> {
  const channels = botChannels(botCmd, o)
  const plugins = o.plugins === null ? undefined : (o.plugins ?? (await pluginsFor(channels)))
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
      channels: channels.map(c => notConnected(c, 'the bot itself is not running, so no channel can be up', plugins)),
      note: `no tmux session '${tmuxSession}'`,
    }
  }
  return { bot, agentUp: true, channels: resolveChannelStates(pids, channels, rows, plugins) }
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
    lines.push('  (no channels declared — this bot is not reachable on any channel)')
    return lines.join('\n')
  }
  const width = Math.max(...s.channels.map(c => c.name.length))
  for (const c of s.channels) {
    lines.push(`  ${c.name.padEnd(width)}  ${MARK[c.health]} ${LABEL[c.health]} (${c.detail})`)
  }
  return lines.join('\n')
}
