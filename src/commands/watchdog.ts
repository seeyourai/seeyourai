// Keeps a long-running Claude Code agent alive. On every exit of the agent it syncs the
// bot repo, prepares the bot's folder (bot-folder.ts), and relaunches $BOT_CMD; the dialogs a
// launch shows are answered by startup-prompts.ts.

import { readFile, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { BotContext } from '../lib/bot/config.ts'
import { makeLogger, type Logger } from '../lib/core/log.ts'
import {
  checkoutQuiet,
  describeTags,
  fetchTags,
  isInsideWorkTree,
  versionTags,
} from '../lib/system/git.ts'
import {
  CHANNEL_WAIT_MS,
  declaredPluginChannels,
  hasSplitChannelFlags,
  verifyChannelsAfterLaunch,
} from '../lib/channels/channel-health.ts'
import { preparePluginChannels } from '../lib/channels/plugin-prewarm.ts'
import { checkLaunchPlugins, PLUGIN_ALERT_LATCH } from '../lib/channels/plugin-check.ts'
import { readPlugins, type PluginLookup } from '../lib/claude/plugins.ts'
import { claudeJsonPath, ensureChannelsAllowed, pluginServerNames, projectKeyFor } from '../lib/channels/mcp-project-allowlist.ts'
import {
  claudeBinFromBotCmd,
  claudeVersionDrift,
  describeDrift,
  readClaudeVersion,
  recordGoodVersion,
} from '../lib/claude/claude-version.ts'
import { awaitLaunchSlot } from '../lib/channels/launch-gate.ts'
import { tmuxAvailable } from '../lib/system/tmux.ts'
import { assertProviderLaunchable, noteRunning, providerStateDir, seedProviderConfig, sessionConfigDir } from '../lib/bot/provider.ts'
import { dropTurn } from './inject.ts'
import { autoAcceptStartupPrompts, tmuxStartupPane } from './startup-prompts.ts'
import { notify, launchFastExitsPath } from './notify.ts'
import { sleep } from '../lib/system/proc.ts'
import { watchdogSyncRepo } from './sync.ts'
import { provisionAgentFolder, provisionTelegramEnv } from './bot-folder.ts'
import { checkLaunchDelivery, planLaunchDelivery, undeliveredSnapshot, type DeliveryDeps } from './delivery.ts'


// Opt-in harness update (SEEYOURAI_AUTO_UPDATE) at the restart boundary, for a shared clone.
async function maybeAutoUpdate(ctx: BotContext, log: Logger): Promise<'updated' | 'notified' | 'noop'> {
  const mode = ctx.harnessAutoUpdate
  if (mode === 'off') return 'noop'
  if (!(await isInsideWorkTree(ctx.harnessDir))) return 'noop'
  if (!(await fetchTags(ctx.harnessDir, 'origin'))) return 'noop'

  const latest = (await versionTags(ctx.harnessDir))[0]
  if (!latest) return 'noop'

  const cur = await describeTags(ctx.harnessDir, { always: true })
  if (cur === latest) return 'noop'

  if (mode === 'latest') {
    if (!(await checkoutQuiet(ctx.harnessDir, latest))) {
      await log(`auto-update to ${latest} failed`)
      return 'noop'
    }
    await log(`harness auto-updated ${cur} -> ${latest}`)
    return 'updated'
  }

  if (mode === 'notify') {
    const flag = join(ctx.stateDir, 'last_notified_harness_tag')
    let prevTag = ''
    try {
      prevTag = await readFile(flag, 'utf8')
    } catch {
      // no prior notification yet.
    }
    if (prevTag !== latest) {
      await notify(
        ctx,
        `🆕 ${ctx.botName}: harness ${latest} available (on ${cur}). Update: seeyourai update ${latest}`,
      )
      await writeFile(flag, latest)
      await log(`notified: harness ${latest} available (on ${cur})`)
      return 'notified'
    }
  }

  return 'noop'
}

/** One outage = one operator alert; removed when the channel recovers. */
const CHANNEL_ALERT_LATCH = 'channel_giveup_alerted'

/**
 * Keep the per-project MCP allowlist in ~/.claude.json from excluding this bot's declared
 * plugin channels. Repaired and logged: the failure is invisible from inside the session.
 */
async function ensureAllowlistAdmitsChannels(
  ctx: BotContext,
  cacheRoot: string,
  channels: ReturnType<typeof declaredPluginChannels>,
  log: Logger,
): Promise<void> {
  if (!channels.length) return
  try {
    const required: string[] = []
    for (const channel of channels) required.push(...(await pluginServerNames(cacheRoot, channel)))
    if (!required.length) return
    await ensureChannelsAllowed(claudeJsonPath(), await projectKeyFor(ctx.botDir), required, log)
  } catch {
    // Never let a config guard stop a bot from launching.
  }
}

/** checkLaunchPlugins, on this bot's own Claude config and state dir. Never stops a launch. */
async function launchPluginCheck(ctx: BotContext, log: Logger, tell: (text: string) => Promise<unknown>, plugins: () => Promise<PluginLookup>): Promise<string> {
  const latch = join(ctx.stateDir, PLUGIN_ALERT_LATCH)
  try {
    const r = await checkLaunchPlugins(ctx.botName, ctx.botCmd, ctx.botDir, plugins, {
      log,
      tell,
      readLatch: () => readFile(latch, 'utf8').catch(() => ''),
      writeLatch: async text => { if (text === null) await rm(latch, { force: true }); else await writeFile(latch, text) },
    })
    return r.watch
  } catch {
    return ctx.botCmd
  }
}

/** What a test sets: the launch stagger, and how the channel check reads and waits. */
export interface WatchdogOnceOpts {
  staggerMs?: number
  delivery?: Partial<DeliveryDeps> & { waitMs?: number; pollMs?: number }
  /** Told when the launch was ended to relaunch it typed: a deliberate restart, not a crash. */
  onSwitched?: () => void
  /** How the operator is told: about delivery, and a channel plugin that is not installed (notify). */
  tell?: (text: string) => Promise<unknown>
  /** The bot's Claude Code plugins (default: read from its config dir). */
  plugins?: () => Promise<PluginLookup>
}

export async function runWatchdogOnce(ctx: BotContext, log: Logger, fastExits = 0, o: WatchdogOnceOpts = {}): Promise<number> {
  await maybeAutoUpdate(ctx, log)
  await watchdogSyncRepo(ctx, log)
  if (ctx.provider) {
    try {
      assertProviderLaunchable(ctx) // after the sync: it can bring in project settings
      seedProviderConfig(ctx.provider, ctx.botDir, ctx.harnessDir)
    } catch (e) {
      await log(e instanceof Error ? e.message : String(e))
      throw e
    }
    await log(`provider ${ctx.provider.name}: ${ctx.provider.model} at ${ctx.provider.url}. No channel pushes: web messages are typed in, new mail is announced in a typed line, Telegram does not work`)
  }
  await provisionAgentFolder(ctx, log)
  await provisionTelegramEnv(ctx)
  // A channel whose plugin is not installed: said now, and left out of the channel check below.
  const watchCmd = ctx.provider ? ctx.botCmd : await launchPluginCheck(ctx, log, o.tell ?? (text => notify(ctx, text)), o.plugins ?? (() => readPlugins(sessionConfigDir(ctx))))

  // So the back-online ping can tell a deliberate restart (0) from a crash-loop relaunch
  // (>0) and throttle only the loop. See notify.ts readLaunchFastExits.
  await writeFile(launchFastExitsPath(ctx.stateDir), `${fastExits}\n`).catch(() => {})

  // Space launches out machine-wide, and while we hold the gate make the shared plugin cache
  // safe to start from concurrently (plugin-prewarm.ts).
  await awaitLaunchSlot(ctx.seeyouraiHome, log, o.staggerMs, undefined, async () => {
    if (ctx.provider) return // has its own config dir, and no plugin channels to prepare
    const cacheRoot = join(homedir(), '.claude', 'plugins', 'cache')
    const channels = declaredPluginChannels(ctx.botCmd)
    await preparePluginChannels(cacheRoot, channels, log)
    // Under the gate too: ~/.claude.json is whole-file-rewritten by every claude on the
    // machine.
    await ensureAllowlistAdmitsChannels(ctx, cacheRoot, channels, log)
  })

  // Scroll the previous agent's last frame away: if it is a startup dialog, the poller
  // below would answer it and the keys would land in the new agent's first one.
  if (process.stdout.isTTY) process.stdout.write(`${'\n'.repeat(process.stdout.rows || 50)}\x1b[H\x1b[J`)

  // Pushed over channels or typed into the pane (delivery.ts).
  const deliveryDeps: DeliveryDeps = { claudeVersion: () => readClaudeVersion(claudeBinFromBotCmd(ctx.botCmd)), ...o.delivery }
  const { delivery, env } = await planLaunchDelivery(ctx, log, deliveryDeps)
  await log(`launching: ${ctx.botCmd}  (cwd=${ctx.botDir})`)
  // What the last session was on.
  await dropTurn(providerStateDir(ctx.seeyouraiHome, ctx.botName)).catch(e => log(`could not tell the threads what the last session was on: ${e instanceof Error ? e.message : String(e)}`))
  noteRunning(ctx, { typed: delivery.mode === 'typed' })

  const snapshot = delivery.check === 'fallback' ? undeliveredSnapshot(ctx) : undefined
  const launchedAt = Date.now()
  const child = Bun.spawn(['sh', '-c', ctx.botCmd], {
    cwd: ctx.botDir,
    env,
    stdio: ['inherit', 'inherit', 'inherit'],
  })

  // From here the agent owns the pane: log to the file only.
  const fileLog = makeLogger(ctx.logFile)
  let running = true
  void child.exited.then(() => {
    running = false
  })

  // Fire-and-forget, same as bash's backgrounded `auto_accept_dev_channels &`.
  if (tmuxAvailable()) {
    void autoAcceptStartupPrompts(ctx, fileLog, tmuxStartupPane(ctx.tmuxSession, { alive: () => running, stateDir: providerStateDir(ctx.seeyouraiHome, ctx.botName) })).catch(err =>
      fileLog(`auto_accept: failed: ${err instanceof Error ? err.message : String(err)}`).catch(() => {}),
    )
  }

  // A declared plugin channel can silently fail to spawn (channel-health.ts): watch for it
  // in the background and bounce the agent. Not when messages are typed: channels are off for
  // it, or it doesn't use them.
  void verifyChannelsAfterLaunch(delivery.mode === 'typed' ? '' : watchCmd, child.pid, fileLog, {
    // Say WHAT changed: claude is a binary that updates itself.
    diagnose: async missing => {
      const drift = await claudeVersionDrift(ctx.stateDir, claudeBinFromBotCmd(ctx.botCmd))
      const specs = missing.map(c => `plugin:${c.name}@${c.marketplace}`).join(', ')
      // Name only a cause we have CHECKED.
      const splitFlags = hasSplitChannelFlags(ctx.botCmd)
      const cause = splitFlags
        ? `CONFIRMED on this BOT_CMD: channels are split across --channels AND ` +
          `--dangerously-load-development-channels. claude keeps the development list and silently drops the rest, ` +
          `so ${specs} is never loaded. Put every channel in the ONE development flag.`
        : `Channels are correctly in a single flag and ${specs} is spelled fine, so BOT_CMD is NOT the problem. ` +
          `Do NOT just restart it on its own — that does not fix this. ` +
          `Look at whether claude even TRIED: ~/Library/Caches/claude-cli-nodejs/<cwd-slug>/ has one ` +
          `mcp-logs-<server>/ dir per server, with a file named for each launch. If every other server wrote one ` +
          `for this launch and the channel wrote NOTHING, claude dropped it from its config before starting it, ` +
          `and the cause is configuration, not a race. The known cause of that is a per-project MCP allowlist ` +
          `(enabledMcpServers) in ~/.claude.json, keyed to the GIT ROOT and therefore shared by every bot in the ` +
          `repo — created by toggling any single server in /mcp. The harness now repairs that before launch, so if ` +
          `you are reading this, it is something new: check for "1 setup issue: MCP" in the claude debug log.`
      return `${describeDrift(drift)} ${cause} Full log: ${ctx.logFile}`
    },
    onHealthy: async () => {
      await recordGoodVersion(ctx.stateDir, await readClaudeVersion(claudeBinFromBotCmd(ctx.botCmd)))
    },
    // On disk, so one outage is one alert across watchdog restarts.
    alertLatch: {
      read: async () => await Bun.file(join(ctx.stateDir, CHANNEL_ALERT_LATCH)).exists(),
      set: async on => {
        const p = join(ctx.stateDir, CHANNEL_ALERT_LATCH)
        if (on) await writeFile(p, `${new Date().toISOString()}\n`).catch(() => {})
        else await rm(p, { force: true }).catch(() => {})
      },
    },
    // Raised once, when retries start to back off. The alert says it is still healing.
    onDegraded: async (missing, decision) => {
      await notify(
        ctx,
        `⚠️ ${ctx.botName}: channel ${missing.map(c => c.name).join(', ')} failed to start, also ` +
          `after a relaunch. The bot is up but unreachable there. ` +
          `Still retrying automatically (next in ${Math.round(decision.delayMs / 1000)}s, backing off) — no action needed unless this repeats.`,
      ).catch(() => {})
    },
    // We stopped bouncing the agent: the one alert that needs a human.
    onGaveUp: async (missing, afterRestarts, diagnosis) => {
      // notify() POSTs the Bot API directly, so it arrives with the channel down.
      await notify(
        ctx,
        `🛑 ${ctx.botName}: ${missing.map(c => c.name).join(', ')} channel FAILED TO SPAWN — no process appeared ` +
          `within ${Math.round(CHANNEL_WAIT_MS / 1000)}s of launch, across ${afterRestarts} restart attempts. ` +
          `${diagnosis} ` +
          `GIVING UP on channel restarts: the agent is LEFT RUNNING and fine everywhere else, but it is OFF on ` +
          `${missing.map(c => c.name).join(', ')} until a human fixes it. Check: seeyourai bot status ${ctx.botName}`,
      ).catch(() => {})
    },
    onRecovered: async afterRestarts => {
      await notify(ctx, `✅ ${ctx.botName}: channel recovered after ${afterRestarts} restart(s) — reachable again.`).catch(() => {})
    },
  }).catch(() => {})

  // Do channels work for this launch? If they are off, this ends it, and the next launch is
  // typed. Awaited before returning, so that is settled before the next launch is planned.
  const checked = checkLaunchDelivery(ctx, {
    delivery,
    launchedAt,
    snapshot,
    alive: () => running,
    stop: async () => {
      try {
        process.kill(child.pid, 'SIGTERM')
      } catch {
        // already gone
      }
      await child.exited
    },
    log: fileLog,
    tell: text => (o.tell ?? (t => notify(ctx, t)))(text).catch(() => false),
    deps: deliveryDeps,
    waitMs: o.delivery?.waitMs,
    pollMs: o.delivery?.pollMs,
  })

  const exitCode = await child.exited
  if ((await checked) === 'switched') o.onSwitched?.()

  await log(`agent exited with code ${exitCode}`)
  return exitCode
}

export const RELAUNCH_BASE_MS = 2000
export const RELAUNCH_MAX_MS = 60_000
// An agent that ran this long is not a crash: its exit resets the backoff.
export const HEALTHY_UPTIME_MS = 60_000

// Pure: the delay before relaunch and the new fast-exit count, given how long the agent
// ran and how many fast exits came before.
export function relaunchDelay(
  ranForMs: number,
  prevFastExits: number,
): { delayMs: number; fastExits: number } {
  if (ranForMs >= HEALTHY_UPTIME_MS) {
    return { delayMs: RELAUNCH_BASE_MS, fastExits: 0 }
  }
  const fastExits = prevFastExits + 1
  const delayMs = Math.min(RELAUNCH_BASE_MS * 2 ** (fastExits - 1), RELAUNCH_MAX_MS)
  return { delayMs, fastExits }
}

/**
 * One launch. A provider bot that may not launch is tried again with the usual backoff,
 * and the operator is told once per reason.
 */
export async function launchOrWait(ctx: BotContext, log: Logger, fastExits: number, told: Set<string>, tell: (ctx: BotContext, text: string) => Promise<unknown> = notify, o: WatchdogOnceOpts = {}): Promise<void> {
  try {
    await runWatchdogOnce(ctx, log, fastExits, o)
  } catch (e) {
    if (!ctx.provider) throw e
    const why = e instanceof Error ? e.message : String(e)
    if (told.has(why)) return
    told.add(why)
    await log(`${why} (trying again; after a change to the .env: seeyourai bot restart ${ctx.botName})`)
    await tell(ctx, `🛑 ${why}. Fix it, then: seeyourai bot restart ${ctx.botName}`).catch(() => {})
  }
}

export async function runWatchdogLoop(ctx: BotContext, log: Logger): Promise<never> {
  process.on('SIGTERM', () => {
    log('watchdog received SIGTERM/SIGINT, exiting').finally(() => process.exit(0))
  })
  process.on('SIGINT', () => {
    log('watchdog received SIGTERM/SIGINT, exiting').finally(() => process.exit(0))
  })

  let fastExits = 0
  const told = new Set<string>()
  for (;;) {
    const startedAt = Date.now()
    let switched = false
    await launchOrWait(ctx, log, fastExits, told, undefined, { onSwitched: () => (switched = true) })
    // Switched to typed delivery (delivery.ts): ended on purpose, so no backoff.
    const ranForMs = switched ? HEALTHY_UPTIME_MS : Date.now() - startedAt

    const decision = relaunchDelay(ranForMs, fastExits)
    fastExits = decision.fastExits
    if (fastExits > 0) {
      await log(
        `agent exited after ${(ranForMs / 1000).toFixed(1)}s (fast exit #${fastExits}) — backing off ${(decision.delayMs / 1000).toFixed(0)}s before relaunch`,
      )
    }
    await sleep(decision.delayMs)
  }
}
