// `seeyourai bot status`: per bot and channel, what is connected (lib/channels/channel-status.ts). `--json`
// is the contract in docs/status-api.md.

import { isTelegramPlugin, readChannelWatch, stoppedNote, switchToServerTelegramText } from '../lib/channels/channel-watch.ts'
import { botChannelStatus, explainPluginDevFlag, formatChannelStatus, type BotChannelStatus, type ChannelState } from '../lib/channels/channel-status.ts'
import { readProcTable } from '../lib/system/proc.ts'
import { readLastGoodVersion, readClaudeVersion, claudeBinFromBotCmd } from '../lib/claude/claude-version.ts'
import { botSubtreePids } from '../lib/channels/channel-status.ts'
import type { DeliveryStatus } from '../lib/channels/delivery.ts'
import { describeFreshFailures } from '../lib/channels/mcp-auth-cache.ts'
import { tailFile } from '../lib/core/log.ts'
import { exitsIn, quoted } from '../lib/bot/last-exit.ts'

export interface AgentInfo {
  up: boolean
  pid?: number
  /** elapsed time as ps reports it, e.g. "02:14:07". */
  uptime?: string
}

export interface BotStatus {
  bot: string
  /** Disabled (lib/bot/disabled.ts): declared, and nothing starts it. */
  disabled?: true
  agent: AgentInfo
  channels: ChannelState[]
  /** Lines about a start failure Claude has cached for one of its channels (mcp-auth-cache.ts). */
  startCache?: string[]
  claudeVersion?: string
  lastGoodClaudeVersion?: string
  /** True when claude has moved since the last launch with healthy channels —
   *  the first thing to suspect if a channel is down. */
  versionDrifted: boolean
  note?: string
  /** Pushed over channels or typed in, and why (lib/channels/delivery.ts). */
  delivery?: DeliveryStatus
  /** Its watchdog runs but the agent does not: how it last exited, and what it said then. */
  lastExit?: { code: string; said: string | null }
}

export interface StatusInput {
  botName: string
  tmuxSession: string
  botCmd: string
  stateDir: string
  delivery?: DeliveryStatus
  /** A bot on a local model, whose .mcp.json has the web server (it is not in BOT_CMD). */
  mcpWeb?: boolean
  /** Its watchdog's log, where each exit is a line. */
  logFile?: string
  disabled?: boolean
  /** Its folder, whose .mcp.json names the program behind a channel seeyourai does not ship. */
  botDir?: string
}

/** ps rows carry etime only if we ask for it; a second cheap call keeps
 *  readProcTable's shape (and its tests) untouched. */
export function findAgent(psOutput: string, subtree: Set<number>, bin: string): AgentInfo {
  const name = bin.split('/').pop() || 'claude'
  for (const line of psOutput.split('\n')) {
    const m = /^\s*(\d+)\s+(\S+)\s+(.*)$/.exec(line)
    if (!m) continue
    const pid = Number(m[1])
    if (!subtree.has(pid)) continue
    // comm is the executable name; the agent is the claude binary itself.
    if ((m[3] ?? '').endsWith(name)) return { up: true, pid, uptime: m[2] }
  }
  return { up: false }
}

async function agentInfo(subtree: Set<number>, bin: string): Promise<AgentInfo> {
  const { execCapture } = await import('../lib/system/proc.ts')
  const { code, stdout } = await execCapture(['ps', '-ax', '-o', 'pid=,etime=,comm='])
  return code !== 0 ? { up: false } : findAgent(stdout, subtree, bin)
}

export async function collectBotStatus(input: StatusInput): Promise<BotStatus> {
  const bin = claudeBinFromBotCmd(input.botCmd)
  const [chan, rows, lastGood, current] = await Promise.all([
    botChannelStatus(input.botName, input.tmuxSession, input.botCmd, undefined, { mcpWeb: input.mcpWeb, botDir: input.botDir }),
    readProcTable(),
    readLastGoodVersion(input.stateDir),
    readClaudeVersion(bin),
  ])
  const watch = await readChannelWatch(input.stateDir)
  const subtree = rows.length ? await botSubtreePids(input.tmuxSession, rows) : new Set<number>()
  const agent = subtree.size ? await agentInfo(subtree, bin) : { up: false }
  // Its session runs and the agent does not: between two launches, so the last exit is why.
  const exits = subtree.size && !agent.up && input.logFile ? exitsIn(tailFile(input.logFile, 8192)) : null
  return {
    bot: input.botName,
    ...(input.disabled ? { disabled: true as const } : {}),
    agent,
    channels: explainPluginDevFlag(chan.channels, input.botCmd, current, c => {
      const note = chan.agentUp ? stoppedNote(watch, c) : undefined
      return note ? `${note}${isTelegramPlugin(c) ? `. ${switchToServerTelegramText(input.botName)}` : ''}` : undefined
    }),
    startCache: describeFreshFailures(input.botCmd, Date.now()),
    claudeVersion: current,
    lastGoodClaudeVersion: lastGood,
    versionDrifted: Boolean(current && lastGood && current !== lastGood),
    note: chan.note,
    ...(input.delivery ? { delivery: input.delivery } : {}),
    ...(exits?.codes.length ? { lastExit: { code: exits.codes.at(-1)!, said: exits.said } } : {}),
  }
}

function formatBotStatus(s: BotStatus): string {
  if (s.disabled) return `${s.bot.padEnd(20)} DISABLED (nothing starts it; seeyourai agent enable ${s.bot})`
  const head = s.agent.up
    ? `${s.bot.padEnd(20)} agent: up (pid ${s.agent.pid}, ${s.agent.uptime})`
    : `${s.bot.padEnd(20)} agent: DOWN${s.note ? ` (${s.note})` : ''}`
  const lines = [head]
  if (s.lastExit) lines.push(`  Claude Code exited with code ${s.lastExit.code}. ${s.lastExit.said ? quoted(s.lastExit.said) : 'It left nothing on its screen.'}`)
  lines.push(formatChannelStatus({ bot: s.bot, agentUp: s.agent.up, channels: s.channels } as BotChannelStatus))
  lines.push(...(s.startCache ?? []))
  if (s.delivery) lines.push(`  ${s.delivery.error ? '✗ ' : ''}${s.delivery.text}`)
  if (s.versionDrifted) {
    lines.push(
      `  ⚠ claude ${s.lastGoodClaudeVersion} → ${s.claudeVersion} since the last healthy launch — suspect this first if a channel is down`,
    )
  }
  return lines.join('\n')
}

export function formatFleetStatus(rows: BotStatus[]): string {
  if (!rows.length) return 'no agents yet. Make one:  seeyourai agent new\n'
  const down = rows.flatMap(r => r.channels.filter(c => c.health !== 'connected').map(c => `${r.bot}/${c.name}`))
  const body = rows.map(formatBotStatus).join('\n\n')
  const lost = rows.filter(r => r.delivery?.error).map(r => r.bot)
  const summary = lost.length
    ? `\n\n${lost.length} agent(s) with a delivery error: ${lost.join(', ')}\n`
    : down.length
    ? `\n\n${down.length} channel(s) NOT connected: ${down.join(', ')}\n`
    : rows.some(r => r.channels.length) ? '\n\nall declared channels connected\n' : '\n'
  return `${body}${summary}`
}
