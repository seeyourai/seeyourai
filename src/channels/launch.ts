// A launch of Claude Code and its channels: made ready before it, planned (pushed over channels, or typed into the pane), and watched after
// it. For the code that starts an agent (session/watchdog.ts, harness/*-run.ts).
//
//   await awaitLaunchSlot(home, log, staggerMs, undefined, () => readyChannels(ctx, log))
//   const channels = await planChannels(ctx, log, { claudeVersion })
//   await channels.tellIfDeaf(tell)
//   channels.starting()                      right before it starts it, with channels.env
//   const how = channels.watch({ pid, ... })  'switched': it ended the agent, to start it again with messages typed in

import { rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { BotContext } from '../agents/index.ts'
import { ownerOf } from '../owner/index.ts'
import type { Logger } from '../lib/core/log.ts'
import { CHANNEL_ALERT_LATCH } from './alert-latch.ts'
import { authCachePath, clearChannelFailures } from './auth-cache.ts'
import { OWN_TELEGRAM_CHANNEL } from './command.ts'
import { type DeliveryDeps, checkLaunchDelivery, planLaunchDelivery, undeliveredSnapshot } from './delivery-record.ts'
import { CHANNEL_WAIT_MS, alertDeafLaunchOnce, checkedChannelSpec, deafLaunchProblem, declaredPluginChannels, hasSplitChannelFlags, verifyChannelsAfterLaunch } from './health.ts'
import { ensureOwnServersApproved } from './json-approval.ts'
import { preparePluginChannels } from './plugin-prewarm.ts'
import { claudeJsonPath, ensureChannelsAllowed, gitRootOf, pluginServerNames, projectKeyFor } from './project-allowlist.ts'
import { declaredChannels, pluginDevFlagNote } from './status.ts'
import { claudeBinFromBotCmd, claudeVersionDrift, describeDrift, readClaudeVersion, recordGoodVersion } from '../lib/claude/claude-version.ts'

export { awaitLaunchSlot } from './launch-gate.ts'
export type { DeliveryDeps } from './delivery-record.ts'
export { type StaleDeps, stopStaleChannelServers } from './stale-servers.ts'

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

/** Its channel servers approved, and the shared plugin cache safe to start from. Only while holding the launch slot: other agents write the same files. */
export async function readyChannels(ctx: BotContext, log: Logger): Promise<void> {
  // Its own channel servers in .mcp.json: approved, and not left rejected by an earlier
  // answer to Claude Code's "new MCP servers found" question (mcp-json-approval.ts). Under
  // the gate: the git root's settings.local.json is shared by every bot in that repo.
  await ensureOwnServersApproved(ctx.botDir, ctx.botCmd, { gitRoot: await gitRootOf(ctx.botDir) }, log)
  if (ctx.provider) return // has its own config dir, and no plugin channels to prepare
  // Claude skips for 15 minutes any server whose start failed, for every session on the machine:
  // a relaunch inside that window is deaf on arrival. Clear this agent's own channels' entries.
  await clearChannelFailures(authCachePath(), declaredChannels(ctx.botCmd).map(c => c.spec), log).catch(() => {})
  const cacheRoot = join(homedir(), '.claude', 'plugins', 'cache')
  const channels = declaredPluginChannels(ctx.botCmd)
  await preparePluginChannels(cacheRoot, channels, log)
  // Under the gate too: ~/.claude.json is whole-file-rewritten by every claude on the
  // machine.
  await ensureAllowlistAdmitsChannels(ctx, cacheRoot, channels, log)
}

export interface RunningAgent {
  pid: number
  /** The agent is still the one that was started. */
  running: () => boolean
  /** End it, so it is launched again. Resolves once it is gone. */
  stop: () => Promise<void>
  log: Logger
  /** Tell the owner how messages arrive. Never throws. */
  tell: (text: string) => Promise<unknown>
}

export interface LaunchChannels {
  /** The environment to launch with. */
  env: Record<string, string>
  /** Messages are typed into its session: channels are off for it, or it does not use them. */
  typed: boolean
  /** Its command names no channel though it has some to be reached on: said in the log, and to the owner once. */
  tellIfDeaf(tell: (text: string) => Promise<unknown>): Promise<void>
  /** Right before the start: what its channels had delivered until now. */
  starting(): void
  /** After the start: each channel comes up or the owner hears of it, and a launch whose channels are off is ended ('switched'), to be typed next time. */
  watch(agent: RunningAgent): Promise<Awaited<ReturnType<typeof checkLaunchDelivery>>>
}

export async function planChannels(ctx: BotContext, log: Logger, deps: DeliveryDeps & { waitMs?: number; pollMs?: number }): Promise<LaunchChannels> {
  const { delivery, env } = await planLaunchDelivery(ctx, log, deps)
  const typed = delivery.mode === 'typed'
  let snapshot: ReturnType<typeof undeliveredSnapshot> | undefined
  let launchedAt = Date.now()
  return {
    env,
    typed,
    async tellIfDeaf(tell) {
      const deaf = typed || ctx.provider ? null : deafLaunchProblem(ctx.botCmd, { telegramToken: ctx.raw.TELEGRAM_BOT_TOKEN, declared: !!ctx.botEnvPath })
      if (deaf) await log(`WARNING: ${ctx.botName}: ${deaf}`)
      await alertDeafLaunchOnce(ctx.stateDir, deaf ? `🛑 ${ctx.botName} is deaf: ${deaf}` : null, tell)
    },
    starting() {
      snapshot = delivery.check === 'fallback' ? undeliveredSnapshot(ctx) : undefined
      launchedAt = Date.now()
    },
    watch(agent) {
      // A declared plugin channel or Telegram poller can silently fail to start: watched in the background, and the agent bounced.
      // Not when messages are typed.
      watchSpawn(ctx, typed ? '' : ctx.botCmd, agent.pid, agent.log)
      // Do channels work for this launch? If they are off, this ends it, and the next launch is typed. Awaited before the next launch is
      // planned, so that is settled by then.
      return checkLaunchDelivery(ctx, { delivery, launchedAt, snapshot, alive: agent.running, stop: agent.stop, log: agent.log, tell: agent.tell, deps, waitMs: deps.waitMs, pollMs: deps.pollMs })
    },
  }
}

/** Did every declared channel start? Bounces the agent, and tells the owner, when one does not (health.ts). Returns at once. */
function watchSpawn(ctx: BotContext, botCmd: string, pid: number, log: Logger): void {
  void verifyChannelsAfterLaunch(botCmd, pid, log, {
    // Say WHAT changed: claude is a binary that updates itself.
    diagnose: async missing => {
      const drift = await claudeVersionDrift(ctx.stateDir, claudeBinFromBotCmd(ctx.botCmd))
      const diagnosis = [describeDrift(drift)]
      const missingSpecs = missing.map(checkedChannelSpec)
      if (missingSpecs.includes(OWN_TELEGRAM_CHANNEL)) {
        diagnosis.push("Check the agent's Telegram token and the .env file in its Telegram state folder. Check whether the Telegram server exits right after it starts.")
      }
      const noted = new Set<string>()
      for (const spec of missingSpecs) {
        const note = pluginDevFlagNote(ctx.botCmd, spec, drift.current)
        if (note) { diagnosis.push(note); noted.add(spec) }
      }
      const specs = missingSpecs.filter(spec => spec !== OWN_TELEGRAM_CHANNEL && !noted.has(spec)).join(', ')
      if (specs) {
        // Name only a cause we have CHECKED.
        const splitFlags = hasSplitChannelFlags(ctx.botCmd)
        diagnosis.push(splitFlags
          ? `CONFIRMED on this BOT_CMD: channels are split across --channels AND ` +
            `--dangerously-load-development-channels. claude keeps the development list and silently drops the rest, ` +
            `so ${specs} is never loaded. Put every channel in the ONE development flag.`
          : `Channels are correctly in a single flag and ${specs} is spelled fine, so BOT_CMD is NOT the problem. ` +
            `Do NOT just restart it on its own — that does not fix this. ` +
            `Look at whether claude even TRIED: ~/Library/Caches/claude-cli-nodejs/<cwd-slug>/ has one ` +
            `mcp-logs-<server>/ dir per server, with a file named for each launch. If every other server wrote one ` +
            `for this launch and the channel wrote NOTHING, claude dropped it from its config before starting it, ` +
            `and the cause is configuration, not a race. The known cause of that is a per-project MCP allowlist ` +
            `(enabledMcpServers) in ~/.claude.json, keyed to the GIT ROOT and therefore shared by every agent in the ` +
            `repo — created by toggling any single server in /mcp. The harness now repairs that before launch, so if ` +
            `you are reading this, it is something new: check for "1 setup issue: MCP" in the claude debug log.`)
      }
      return [...diagnosis, `Full log: ${ctx.logFile}`].join(' ')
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
      await ownerOf(ctx).tell(
        `⚠️ ${ctx.botName}: channel ${missing.map(c => c.name).join(', ')} failed to start, also ` +
          `after a relaunch. The agent is up but unreachable there. ` +
          `Still retrying automatically (next in ${Math.round(decision.delayMs / 1000)}s, backing off) — no action needed unless this repeats.`,
      ).catch(() => {})
    },
    // We stopped bouncing the agent: the one alert that needs a human.
    onGaveUp: async (missing, afterRestarts, diagnosis) => {
      // notify() POSTs the Bot API directly, so it arrives with the channel down.
      await ownerOf(ctx).tell(
        `🛑 ${ctx.botName}: ${missing.map(c => c.name).join(', ')} channel FAILED TO SPAWN — no ` +
          (missing.some(c => checkedChannelSpec(c) === OWN_TELEGRAM_CHANNEL) ? 'running poller found ' : 'process appeared ') +
          `within ${Math.round(CHANNEL_WAIT_MS / 1000)}s of launch, across ${afterRestarts} restart attempts. ` +
          `${diagnosis} ` +
          `GIVING UP on channel restarts: the agent is LEFT RUNNING and fine everywhere else, but it is OFF on ` +
          `${missing.map(c => c.name).join(', ')} until a human fixes it. Check: seeyourai agent status ${ctx.botName}`,
      ).catch(() => {})
    },
    onRecovered: async afterRestarts => {
      await ownerOf(ctx).tell(`✅ ${ctx.botName}: channel recovered after ${afterRestarts} restart(s) — reachable again.`).catch(() => {})
    },
  }).catch(() => {})
}
