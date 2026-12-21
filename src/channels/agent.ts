// One agent's channels: which it is started with, which are up, and why one is not.

import { type ProcRow, readProcTable } from '../lib/core/proc.ts'
import { botSubtreePids } from '../lib/system/tmux.ts'
import { authCachePath, clearChannelFailures } from './auth-cache.ts'
import {
  botChannelStatus, type BotChannelStatus, type ChannelState, declaredChannels, type DeclaredChannel, explainPluginDevFlag, resolveChannelStates, withMcpProcesses,
} from './status.ts'
import { type ChannelWatchDeps, type ChannelWatchOutcome, channelWatchStep, isTelegramPlugin, readChannelWatch, stoppedNote, switchToServerTelegramText } from './watch.ts'

export interface ChannelAgent {
  name: string
  /** Its tmux session. */
  session: string
  botCmd: string
  /** Its folder, whose `.mcp.json` says which program runs a channel seeyourai does not ship. */
  dir?: string
  stateDir: string
}

export interface StatusOpts {
  /** One process table for a look at many agents: read per agent, one list could show two states that never were true together. */
  rows?: ProcRow[]
  /** Its web messages go through `.mcp.json`, not the launch command. */
  mcpWeb?: boolean
  /** Known: a Telegram plugin this Claude Code no longer starts says so. */
  claudeVersion?: string | Promise<string | undefined>
}

export interface AgentChannels {
  /** Which are up. One that is not says why: never started, or up in this session and gone. */
  status(o?: StatusOpts): Promise<BotChannelStatus>
  /** One look at whether a channel that was up went away: told once, and restarted when idle (watch.ts). */
  watch(o: Omit<ChannelWatchDeps, 'stateDir' | 'agent' | 'channels' | 'subtree' | 'clearFailures' | 'rows'> & { rows: ProcRow[] }): Promise<ChannelWatchOutcome>
}

export function agentChannels(a: ChannelAgent): AgentChannels {
  return {
    async status(o = {}) {
      const s = await botChannelStatus(a.name, a.session, a.botCmd, o.rows, { mcpWeb: o.mcpWeb, botDir: a.dir })
      const watch = await readChannelWatch(a.stateDir)
      const gone = (c: ChannelState): string | undefined => {
        const note = s.agentUp ? stoppedNote(watch, c) : undefined
        return note && `${note}${isTelegramPlugin(c) ? `. ${switchToServerTelegramText(a.name)}` : ''}`
      }
      return { ...s, channels: explainPluginDevFlag(s.channels, a.botCmd, await o.claudeVersion, gone) }
    },
    async watch(o) {
      const channels = declaredChannels(a.botCmd)
      return channelWatchStep({
        ...o,
        stateDir: a.stateDir,
        agent: a.name,
        channels,
        subtree: o.rows.length && channels.length ? await botSubtreePids(a.session, o.rows) : new Set<number>(),
        clearFailures: specs => clearChannelFailures(authCachePath(), specs, o.log),
      })
    },
  }
}

interface ExpectedOf { botCmd: string; dir: string; raw: Record<string, string | undefined> }

/** What has to be running for messages to reach it. On a model provider the web
 *  server is an ordinary MCP server, not a channel of BOT_CMD. */
export function expectedChannels(bot: ExpectedOf): DeclaredChannel[] {
  const out = declaredChannels(bot.botCmd)
  if (bot.raw.BOT_PROVIDER && bot.raw.BOT_PROVIDER !== 'claude') {
    return withMcpProcesses([...out.filter(c => c.kind !== 'plugin' && c.name !== 'web'), { spec: 'server:web', kind: 'server', name: 'web', marker: '/channels/web/server.ts' }], bot.dir)
  }
  return withMcpProcesses(out, bot.dir)
}

/** Those, and whether each is up. */
export async function expectedChannelStates(bot: ExpectedOf & { session: string }): Promise<ChannelState[]> {
  const rows = await readProcTable()
  return resolveChannelStates(await botSubtreePids(bot.session, rows), expectedChannels(bot), rows)
}
