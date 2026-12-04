// Fleet control room: every bot on this machine, its model, channels, uptime and cost. It
// only combines other modules' data (schedules, usage, each bot's .env, tmux).

import { readFile } from 'node:fs/promises'
import { defaultHarnessHome } from '../lib/core/harness-home.ts'
import { join } from 'node:path'
import { parseEnvFile } from '../lib/bot/env-file.ts'
import { botEnvPath, botsDirOf, sessionOf } from '../lib/bot/bot-roster.ts'
import { providerProjectsRoot, resolveProvider } from '../lib/bot/provider.ts'
import { channelsFromCmd, effortOf, modelOf } from '../lib/bot/bot-cmd.ts'
import { readProcTable } from '../lib/system/proc.ts'
import { botChannelStatus, type ChannelState } from '../lib/channels/channel-status.ts'
import { userPlugins, type PluginLookup } from '../lib/claude/plugins.ts'
import { sessionCreated } from '../lib/system/tmux.ts'
import { countActiveSubagents } from '../lib/claude/subagents.ts'
import { observedModel } from '../lib/claude/observed-model.ts'
import { deliveryStatus, type DeliveryStatus } from '../lib/channels/delivery.ts'
import { readDeliveryRecord } from './delivery.ts'
import { gatherSchedules, type GatherOpts } from './schedules.ts'
import { gatherUsage } from './usage.ts'

export interface FleetBot {
  bot: string
  dir: string
  running: boolean
  session: string
  /** DECLARED model from BOT_CMD's `--model` flag, or 'system-default' when
   *  unset. Almost nothing sets this, and it goes stale the instant the operator runs
   *  `/model` in the REPL — see `observedModel` for what's actually running. */
  model: string
  /** Reasoning effort from `--effort`, or 'session-default' when unset. */
  effort: string
  channels: string[] // e.g. ['telegram','mail','web','chrome','remote-control']
  /** OBSERVED per-channel state (live process under this bot's tmux subtree),
   *  as opposed to `channels` above, which is only what BOT_CMD DECLARES. The
   *  gap between the two is the whole point: a bot can be declared on Telegram and
   *  report RUNNING while inbound Telegram is dead. */
  channelStates: ChannelState[]
  /** Web messages are typed into this bot's session (a model provider bot, which
   *  gets no channel pushes). `channels` reads BOT_CMD, so it can't see this. */
  typedWeb?: boolean
  /** Its .mcp.json declares the web server, so the Talk and Chat pages can reach it. */
  webServer?: boolean
  /** Runs on a model provider instead of Claude; `error` = its launch would refuse the declaration. */
  provider?: { name: string; error?: string }
  /** How messages reach it: pushed over channels or typed in, and why (lib/channels/delivery.ts).
   *  `error`: they are being lost, or the launch command is wrong. */
  delivery?: DeliveryStatus
  /** Optional display glyph from BOT_EMOJI in the .env — '' when unset. The UI
   *  shows it in place of the computed colour dot (opt-in per bot). */
  emoji: string
  uptimeSince: string | null // ISO — when the tmux session started
  costToday: number
  costMonth: number
  lastActive: string | null // ISO — newest Claude Code activity
  scheduleCount: number
  /** Sub-agents running under the live session right now. Sub-agents are
   *  in-process, so nothing in the process table sees them — a bot can be
   *  running four of them and still look like one idle session. See
   *  lib/claude/subagents.ts. Optional: 0 and "couldn't tell" are the same answer. */
  activeAgents?: number
  /** The model of the newest turn in the live transcript (lib/claude/observed-model.ts); `model` above
   *  is only the declared flag. Only for a running bot with a readable transcript. */
  observedModel?: string
  /** ISO timestamp of the transcript line `observedModel` was read from. */
  observedModelAt?: string
  /** TODAY's spend by model, biggest first, beside `costToday`. Empty without a turn today. */
  modelsToday?: FleetModelUse[]
}

/** One model's slice of a bot's day: what it cost, how many turns ran on it,
 *  and how much of that was SUB-AGENTS rather than the lead session — the lead
 *  and its builders routinely run different models, so "which models is this bot
 *  using" and "which models is it delegating to" are different questions. */
export interface FleetModelUse {
  model: string
  cost: number
  messages: number
  subCost: number
  subMessages: number
}

export interface Fleet {
  generatedAt: string
  totals: { bots: number; running: number; costToday: number; costMonth: number }
  bots: FleetBot[]
}

export interface FleetOpts extends GatherOpts {
  /** Where Claude Code keeps its transcripts. */
  claudeProjectsDir?: string
  /** Which Claude Code plugins are installed. Default: this user's, read once for the fleet. */
  plugins?: PluginLookup
}

/** Does the bot's .mcp.json declare the web chat server? */
export async function hasWebServer(dir: string): Promise<boolean> {
  try {
    const mcp = JSON.parse(await readFile(join(dir, '.mcp.json'), 'utf8'))
    return Boolean(mcp?.mcpServers?.web)
  } catch {
    return false
  }
}

export async function gatherFleet(opts: FleetOpts): Promise<Fleet> {
  const now = new Date()
  const home = opts.seeyouraiHome ?? defaultHarnessHome()

  // Forward the RESOLVED home, not the raw option. collectBotRefs only reads
  // bots/*.env when seeyouraiHome is set, so passing opts through unresolved
  // made gatherFleet({hasSession}) report an empty fleet on a machine full of
  // bots — the default applied here but not one call deeper.
  const scheds = await gatherSchedules({ ...opts, seeyouraiHome: home, includeDeclared: true })
  // usage is best-effort; pass the bot→dir mapping so cost is attributed per bot.
  const usage = await gatherUsage({ bots: scheds.map(s => ({ name: s.bot, dir: s.dir })), ...(opts.claudeProjectsDir ? { claudeProjectsDir: opts.claudeProjectsDir } : {}) }).catch(() => null)
  const costByBot = new Map<string, { today: number; month: number; last: string | null; modelsToday: FleetModelUse[] }>()
  for (const p of usage?.projects ?? []) {
    if (!p.bot) continue
    // Models with no turn today are dropped. Ties on cost fall back to turn count.
    const modelsToday = p.models
      .filter(m => m.messagesToday > 0)
      .sort((a, b) => b.costToday - a.costToday || b.messagesToday - a.messagesToday)
      .map(m => ({
        model: m.model,
        cost: m.costToday,
        messages: m.messagesToday,
        subCost: m.subCostToday,
        subMessages: m.subMessagesToday,
      }))
    costByBot.set(p.bot, { today: p.costToday, month: p.costMonth, last: p.lastActive, modelsToday })
  }

  // ONE process-table read for the whole fleet — see botChannelStatus(rows).
  // Best-effort: if `ps` fails, every bot reports `unknown`, never a false green.
  const procRows = await readProcTable().catch(() => [])
  // Read once too, and only if some bot loads a plugin channel: a channel whose plugin is not
  // installed says so, instead of "no process".
  let plugins: Promise<PluginLookup | null> | undefined = opts.plugins ? Promise.resolve(opts.plugins) : undefined
  const pluginsOnce = () => (plugins ??= userPlugins().catch(() => null))

  const bots: FleetBot[] = []
  for (const s of scheds) {
    // Read the bot's declaration for model/channels/session.
    let botCmd = ''
    let session = s.bot
    let emoji = ''
    let providerModel: string | undefined
    let projects: string | undefined = opts.claudeProjectsDir
    let provider: FleetBot['provider']
    let raw: Record<string, string> = {}
    try {
      raw = parseEnvFile(await readFile(botEnvPath(botsDirOf(home), s.bot), 'utf8'))
      botCmd = raw.BOT_CMD ?? ''
      session = sessionOf(s.bot, raw)
      emoji = raw.BOT_EMOJI ?? ''
      if (raw.BOT_PROVIDER) providerModel = raw.BOT_PROVIDER_MODEL
      const p = resolveProvider({ raw, ambient: process.env, seeyouraiHome: home, botName: s.bot, botCmd: raw.BOT_CMD || 'claude' })
      if (p) provider = { name: p.name || 'invalid', ...(p.error ? { error: p.error } : {}) }
      projects = providerProjectsRoot(p)
    } catch {
      // folder bot with no declaration — fine, defaults apply
    }
    const delivery = deliveryStatus({ raw, provider: provider?.name, record: readDeliveryRecord(join(s.dir, '.watchdog')) })
    const cost = costByBot.get(s.bot)
    // Same defensive shape as activeAgents: only bother for a running bot, and
    // a failure here must never fail the fleet response.
    const observed = s.running ? await observedModel(s.dir, projects).catch(() => null) : null
    const webServer = await hasWebServer(s.dir)
    bots.push({
      bot: s.bot,
      dir: s.dir,
      running: s.running,
      session,
      model: providerModel || modelOf(botCmd) || 'system-default',
      effort: effortOf(botCmd) ?? 'session-default',
      // A provider bot launches without Telegram (providerBotCmd), so it is not one of its channels.
      channels: channelsFromCmd(botCmd).filter(c => !(provider && c === 'telegram')),
      ...((providerModel !== undefined || delivery.mode === 'typed') && webServer ? { typedWeb: true } : {}),
      webServer,
      delivery,
      channelStates: (await botChannelStatus(s.bot, session, botCmd, procRows, { plugins: botCmd.includes('plugin:') ? await pluginsOnce() : null }).catch(() => null))?.channels ?? [],
      ...(provider ? { provider } : {}),
      emoji,
      uptimeSince: s.running ? await sessionCreated(session) : null,
      costToday: cost?.today ?? 0,
      costMonth: cost?.month ?? 0,
      lastActive: cost?.last ?? null,
      scheduleCount: s.schedules.length,
      // Only a running bot can have running agents; skipping stopped ones also
      // spares the readdir. Best-effort — never fails the fleet response.
      activeAgents: s.running ? await countActiveSubagents(s.dir, projects).catch(() => 0) : 0,
      observedModel: observed?.model,
      observedModelAt: observed?.at,
      modelsToday: cost?.modelsToday ?? [],
    })
  }

  // Running bots first, then by today's spend.
  bots.sort((a, b) => Number(b.running) - Number(a.running) || b.costToday - a.costToday)

  return {
    generatedAt: now.toISOString(),
    totals: {
      bots: bots.length,
      running: bots.filter(b => b.running).length,
      costToday: bots.reduce((n, b) => n + b.costToday, 0),
      costMonth: bots.reduce((n, b) => n + b.costMonth, 0),
    },
    bots,
  }
}
