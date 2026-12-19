// Keeps a long-running Claude Code agent alive. On every exit of the agent it syncs the
// bot repo, prepares the bot's folder (bot-folder.ts), and relaunches $BOT_CMD; the dialogs a
// launch shows are answered by startup-prompts.ts.

import { disabledSays, isDisabled } from '../lib/bot/disabled.ts'
import { launchCommand, readOwnResponsibility } from '../lib/bot/own-responsibility.ts'
import { SELF_RUN } from '../cli/context.ts'
import { readFile, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { BotContext } from '../lib/bot/config.ts'
import { makeLogger, tailFile, type Logger } from '../lib/core/log.ts'
import {
  checkoutQuiet,
  describeTags,
  fetchTags,
  isInsideWorkTree,
  versionTags,
} from '../lib/system/git.ts'
import {
  CHANNEL_WAIT_MS,
  checkedChannelSpec,
  declaredPluginChannels,
  hasSplitChannelFlags,
  verifyChannelsAfterLaunch,
  deafLaunchProblem,
  alertDeafLaunchOnce,
} from '../lib/channels/channel-health.ts'
import { preparePluginChannels } from '../lib/channels/plugin-prewarm.ts'
import { claudeJsonPath, ensureChannelsAllowed, gitRootOf, pluginServerNames, projectKeyFor } from '../lib/channels/mcp-project-allowlist.ts'
import { ensureOwnServersApproved } from '../lib/channels/mcp-json-approval.ts'
import {
  claudeBinFromBotCmd,
  claudeVersionDrift,
  describeDrift,
  readClaudeVersion,
  recordGoodVersion,
} from '../lib/claude/claude-version.ts'
import { pluginDevFlagNote } from '../lib/channels/channel-status.ts'
import { OWN_TELEGRAM_CHANNEL } from '../lib/bot/channel-flags.ts'
import { authCachePath, clearChannelFailures } from '../lib/channels/mcp-auth-cache.ts'
import { declaredChannels } from '../lib/channels/channel-status.ts'
import { awaitLaunchSlot } from '../lib/channels/launch-gate.ts'
import { capturePane, hasSession, tmuxAvailable } from '../lib/system/tmux.ts'
import { moveAtLaunch } from '../lib/bot/agent-folder.ts'
import { moveHostAtLaunch } from '../lib/bot/host-folder.ts'
import { writeStartedFrom } from '../lib/bot/started-from-file.ts'
import { permissionModeOf } from '../lib/bot/permission-mode.ts'
import type { StartedFrom } from '../lib/bot/started-from.ts'
import { crashLoopAlert, exitLine, exitsIn, lastWords, NO_AGENT } from '../lib/bot/last-exit.ts'
import { logSince } from '../lib/bot/bot-readiness.ts'
import { syncBillingFiles } from '../lib/bot/billing.ts'
import { syncMemoryInbox } from '../lib/bot/memory-inbox.ts'
import { assertProviderLaunchable, noteRunning, providerStateDir, seedProviderConfig } from '../lib/bot/provider.ts'
import { dropTurn } from './inject.ts'
import { autoAcceptStartupPrompts, tmuxStartupPane } from './startup-prompts.ts'
import { notify, launchFastExitsPath } from './notify.ts'
import { descendantPids, pidAlive, readProcTable, sleep, type ProcRow } from '../lib/system/proc.ts'
import { watchdogSyncRepo } from './sync.ts'
import { removeRulesBlocks, untrackGenerated } from '../lib/harness/assemble-instructions.ts'
import { provisionHeartbeat, provisionWeeklyInsight } from './heartbeat.ts'
import { provisionAboutYou, provisionActThenTellRule, provisionAgentFolder, provisionHostRule, provisionHostWelcomeRule, provisionLearningRule, provisionSoulImport, provisionShapeSoulRule, provisionSafetyRule, provisionTelegramEnv, provisionTelegramInstructions, provisionTelegramPluginOff, provisionTelegramServer } from './bot-folder.ts'
import { checkLaunchDelivery, planLaunchDelivery, undeliveredSnapshot, type DeliveryDeps } from './delivery.ts'
import { runAgyOnce } from './agy-watchdog.ts'
import { runCodexOnce } from './codex-watchdog.ts'
import { runPiOnce } from './pi-watchdog.ts'
import { runGrokOnce } from './grok-watchdog.ts'
import { runSdkOnce, type SdkOnceOpts } from './sdk-watchdog.ts'
import { markAwakeWhenReady, newsSince, noteSleepActive, settleExit, stillBusy, waitForWake, watchForSleep } from './idle-sleep.ts'
import { clearWakeRequest, markSleepWatcher, sleepStateOf, writeSleepState } from '../lib/bot/sleep-state.ts'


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
export const CHANNEL_ALERT_LATCH = 'channel_giveup_alerted'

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

/** What a test sets: the launch stagger, and how the channel check reads and waits. */
export interface WatchdogOnceOpts {
  staggerMs?: number
  delivery?: Partial<DeliveryDeps> & { waitMs?: number; pollMs?: number }
  /** Told when the launch was ended to relaunch it typed: a deliberate restart, not a crash. */
  onSwitched?: () => void
  /** How the operator is told about delivery (notify). */
  tell?: (text: string) => Promise<unknown>
  /** The bot's screen, read when the agent has exited: what it said last. Default its tmux pane. */
  screen?: () => Promise<string | null>
  /** How a Claude Agent SDK agent's runner is started (sdk-watchdog.ts). */
  sdk?: SdkOnceOpts
  /** How this seeyourai runs itself, for the agents-answer-for-themselves wrapper. Default: the real one. */
  selfRun?: readonly string[]
  /** Reads its .env again, after its folder moved here (the watchdog loop's reload). */
  reload?: () => Promise<BotContext>
}

/** Its own tmux pane, when it has one. */
const ownPane = (ctx: BotContext) => async (): Promise<string | null> =>
  tmuxAvailable() && (await hasSession(ctx.tmuxSession)) ? capturePane(ctx.tmuxSession) : null

export async function runWatchdogOnce(ctx: BotContext, log: Logger, fastExits = 0, o: WatchdogOnceOpts = {}): Promise<number> {
  // Its BOT_HARNESS names a tool this seeyourai cannot start (lib/harness/harness.ts).
  if (ctx.harnessError) throw new Error(`${ctx.botName} is not launched: ${ctx.harnessError}`)
  if (ctx.harnessWarning) await log(`WARNING: ${ctx.harnessWarning}`)
  // Its agent is down here: the moment to move a folder at <brain>/bots/<id> to agents/<id> (lib/bot/agent-folder.ts).
  const movedAgent = await moveAtLaunch(ctx.seeyouraiHome, ctx.botEnvPath, ctx.botDir, log)
  // The Host, in a one-repo brain: from agents/<id> to host-<computer> (lib/bot/host-folder.ts).
  const movedHost = await moveHostAtLaunch(ctx.seeyouraiHome, ctx.botEnvPath, log)
  // Moved: this launch already uses the new folder (BOT_DIR) and GIT_SYNC, read again from its .env, not the old
  // ones through the link. With no way to read it again (a caller that passes no reload), the link still leads there.
  if (movedAgent || movedHost) {
    if (o.reload) ctx = await refreshContext(ctx, o.reload, log)
    else await log('its folder moved; this launch reaches it through the link at the old path, the next one uses the new path')
  }
  await maybeAutoUpdate(ctx, log)
  await watchdogSyncRepo(ctx, log)
  // Another agent tool: none of the Claude Code steps below apply (agy-watchdog.ts).
  if (ctx.harness === 'antigravity') return runAgyOnce(ctx, log, fastExits, { staggerMs: o.staggerMs, screen: o.screen })
  if (ctx.harness === 'grok') return runGrokOnce(ctx, log, fastExits, { staggerMs: o.staggerMs, screen: o.screen })
  if (ctx.harness === 'codex') return runCodexOnce(ctx, log, fastExits, { screen: o.screen })
  if (ctx.harness === 'pi') return runPiOnce(ctx, log, fastExits, { screen: o.screen })
  if (ctx.harness === 'claude-agent-sdk') return runSdkOnce(ctx, log, fastExits, o.sdk)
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
  // The files its --settings names when it bills an API key; removed when it does not (lib/bot/billing.ts).
  syncBillingFiles(ctx.provider || ctx.harness ? {} : ctx.raw, ctx.seeyouraiHome, ctx.botName)
  // Claude Code's auto memory goes to a private inbox folder (lib/bot/memory-inbox.ts).
  if (!ctx.provider && !ctx.harness) syncMemoryInbox(ctx.raw, ctx.botCmd, ctx.seeyouraiHome, ctx.botName)
  await provisionTelegramEnv(ctx)
  await provisionTelegramServer(ctx, log)
  await provisionTelegramPluginOff(ctx, log)
  await provisionTelegramInstructions(ctx).catch(err =>
    log(`Could not update the Telegram reply instructions. ${err instanceof Error ? err.message : String(err)}`),
  )

  await provisionSafetyRule(ctx).catch(err =>
    log(`Could not update the safety rule in the instructions. ${err instanceof Error ? err.message : String(err)}`),
  )
  await provisionLearningRule(ctx).catch(err =>
    log(`Could not update the learning rule in the instructions. ${err instanceof Error ? err.message : String(err)}`),
  )
  await provisionHostRule(ctx, log).catch(err =>
    log(`Could not update the Host's steps in the instructions. ${err instanceof Error ? err.message : String(err)}`),
  )
  await provisionHostWelcomeRule(ctx).catch(err =>
    log(`Could not update the Host's welcome rule in the instructions. ${err instanceof Error ? err.message : String(err)}`),
  )
  await provisionHeartbeat(ctx).catch(err =>
    log(`Could not update the heartbeat schedule. ${err instanceof Error ? err.message : String(err)}`),
  )
  await provisionWeeklyInsight(ctx).catch(err =>
    log(`Could not update the weekly insight schedule. ${err instanceof Error ? err.message : String(err)}`),
  )
  await provisionSoulImport(ctx).catch(err =>
    log(`Could not add SOUL.md to the instructions. ${err instanceof Error ? err.message : String(err)}`),
  )
  await provisionActThenTellRule(ctx).catch(err =>
    log(`Could not update the act-then-tell rule in the instructions. ${err instanceof Error ? err.message : String(err)}`),
  )
  await provisionShapeSoulRule(ctx).catch(err =>
    log(`Could not update the shape-your-soul rule in the instructions. ${err instanceof Error ? err.message : String(err)}`),
  )
  await provisionAboutYou(ctx, log).catch(err =>
    log(`Could not update the owner profile in the instructions. ${err instanceof Error ? err.message : String(err)}`),
  )
  // Another tool's AGENTS.md may still hold the managed block; Claude Code reads .claude/rules, so it would load twice.
  if (!ctx.harness || ctx.harness === 'claude-code') await removeRulesBlocks(ctx.botDir, log).catch(() => {})
  // An AGENTS.md that an earlier tool generated and git still tracks: untrack it at every launch, whatever the tool now
  // (the tool launchers only reach this when they write one). The file on disk is kept: it is ignored, and Claude Code does not read it.
  await untrackGenerated(ctx.botDir, log).catch(() => {})

  // So the back-online ping can tell a deliberate restart (0) from a crash-loop relaunch
  // (>0) and throttle only the loop. See notify.ts readLaunchFastExits.
  await writeFile(launchFastExitsPath(ctx.stateDir), `${fastExits}\n`).catch(() => {})

  // Space launches out machine-wide, and while we hold the gate make the shared plugin cache
  // safe to start from concurrently (plugin-prewarm.ts).
  await awaitLaunchSlot(ctx.seeyouraiHome, log, o.staggerMs, undefined, async () => {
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
  })

  // Scroll the previous agent's last frame away: if it is a startup dialog, the poller
  // below would answer it and the keys would land in the new agent's first one.
  if (process.stdout.isTTY) process.stdout.write(`${'\n'.repeat(process.stdout.rows || 50)}\x1b[H\x1b[J`)

  // Pushed over channels or typed into the pane (delivery.ts).
  const deliveryDeps: DeliveryDeps = { claudeVersion: () => readClaudeVersion(claudeBinFromBotCmd(ctx.botCmd)), ...o.delivery }
  const { delivery, env } = await planLaunchDelivery(ctx, log, deliveryDeps)
  await log(`launching: ${ctx.botCmd}  (cwd=${ctx.botDir})`)
  const deaf = delivery.mode === 'typed' || ctx.provider ? null : deafLaunchProblem(ctx.botCmd, { telegramToken: ctx.raw.TELEGRAM_BOT_TOKEN, declared: !!ctx.botEnvPath })
  if (deaf) await log(`WARNING: ${ctx.botName}: ${deaf}`)
  await alertDeafLaunchOnce(ctx.stateDir, deaf ? `🛑 ${ctx.botName} is deaf: ${deaf}` : null, o.tell ?? (t => notify(ctx, t)))
  // What the last session was on.
  await dropTurn(providerStateDir(ctx.seeyouraiHome, ctx.botName)).catch(e => log(`could not tell the threads what the last session was on: ${e instanceof Error ? e.message : String(e)}`))
  noteRunning(ctx, { typed: delivery.mode === 'typed' })

  const snapshot = delivery.check === 'fallback' ? undeliveredSnapshot(ctx) : undefined
  const launchedAt = Date.now()
  const launch = launchCommand(ctx.botCmd, { raw: ctx.raw, computerOn: readOwnResponsibility(ctx.seeyouraiHome), selfRun: o.selfRun ?? SELF_RUN })
  if (launch.note) await log(launch.note)
  const child = Bun.spawn(['sh', '-c', launch.cmd], {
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

  // Sleeping agents (idle-sleep.ts): stop it when the tick says so, and after a wake say awake
  // once its input box is up. Idle is measured from now.
  noteSleepActive(ctx.botDir)
  // Set while stopping it for sleep: the loop waits for it, so `asleep` is written only once every
  // process of the launch is gone.
  let sleepStop: Promise<void> | null = null
  if (tmuxAvailable()) {
    const stop = () => (sleepStop = stopLaunch(child, fileLog))
    void watchForSleep({
      botDir: ctx.botDir, alive: () => running, pane: () => capturePane(ctx.tmuxSession), stop, log: fileLog,
      news: since => newsSince(ctx, since),
      busy: pane => stillBusy(ctx, pane),
    }).catch(err => fileLog(`sleep: watch failed: ${err instanceof Error ? err.message : String(err)}`).catch(() => {}))
    if (sleepStateOf(ctx.botDir) === 'waking') {
      void markAwakeWhenReady({ botDir: ctx.botDir, alive: () => running, pane: () => capturePane(ctx.tmuxSession, { escapes: true }) })
        .then(up => (up ? fileLog('sleep: awake') : undefined))
        .catch(() => {})
    }
  }

  // Fire-and-forget, same as bash's backgrounded `auto_accept_dev_channels &`.
  if (tmuxAvailable()) {
    void autoAcceptStartupPrompts(ctx, fileLog, tmuxStartupPane(ctx.tmuxSession, { alive: () => running, stateDir: providerStateDir(ctx.seeyouraiHome, ctx.botName) }), {
      onUnanswered: async prompt => {
        const text = `⚠️ ${ctx.botName} is waiting on a question on its screen and cannot be reached until someone answers it: ${prompt.summary} Open its terminal: seeyourai agent attach ${ctx.botName}`
        await fileLog(`auto_accept: ${text}\n${prompt.quote}`)
        await (o.tell ?? (t => notify(ctx, t)))(text).catch(() => false)
      },
    }).catch(err =>
      fileLog(`auto_accept: failed: ${err instanceof Error ? err.message : String(err)}`).catch(() => {}),
    )
  }

  // A declared plugin channel or Telegram poller can silently fail to start: watch for it
  // in the background and bounce the agent. Not when messages are typed: channels are off for
  // it, or it doesn't use them.
  void verifyChannelsAfterLaunch(delivery.mode === 'typed' ? '' : ctx.botCmd, child.pid, fileLog, {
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
      await notify(
        ctx,
        `⚠️ ${ctx.botName}: channel ${missing.map(c => c.name).join(', ')} failed to start, also ` +
          `after a relaunch. The agent is up but unreachable there. ` +
          `Still retrying automatically (next in ${Math.round(decision.delayMs / 1000)}s, backing off) — no action needed unless this repeats.`,
      ).catch(() => {})
    },
    // We stopped bouncing the agent: the one alert that needs a human.
    onGaveUp: async (missing, afterRestarts, diagnosis) => {
      // notify() POSTs the Bot API directly, so it arrives with the channel down.
      await notify(
        ctx,
        `🛑 ${ctx.botName}: ${missing.map(c => c.name).join(', ')} channel FAILED TO SPAWN — no ` +
          (missing.some(c => checkedChannelSpec(c) === OWN_TELEGRAM_CHANNEL) ? 'running poller found ' : 'process appeared ') +
          `within ${Math.round(CHANNEL_WAIT_MS / 1000)}s of launch, across ${afterRestarts} restart attempts. ` +
          `${diagnosis} ` +
          `GIVING UP on channel restarts: the agent is LEFT RUNNING and fine everywhere else, but it is OFF on ` +
          `${missing.map(c => c.name).join(', ')} until a human fixes it. Check: seeyourai agent status ${ctx.botName}`,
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
  if (sleepStop) await sleepStop
  if ((await checked) === 'switched') o.onSwitched?.()

  // What it said as it ended is still on its screen until the next launch clears it.
  const said = lastWords(await (o.screen ?? ownPane(ctx))().catch(() => null))
  await log(exitLine(exitCode, said))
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
 * One launch; true when an agent ran. A provider bot that may not launch, or a bot whose
 * BOT_HARNESS cannot be started, is tried again with the usual backoff, and the operator is
 * told once per reason.
 */
export async function launchOrWait(ctx: BotContext, log: Logger, fastExits: number, told: Set<string>, tell: (ctx: BotContext, text: string) => Promise<unknown> = notify, o: WatchdogOnceOpts = {}): Promise<boolean> {
  try {
    await runWatchdogOnce(ctx, log, fastExits, o)
    return true
  } catch (e) {
    if (!ctx.provider && !ctx.harnessError && ctx.harness !== 'claude-agent-sdk') throw e
    const why = e instanceof Error ? e.message : String(e)
    if (told.has(why)) return false
    told.add(why)
    await log(`${why} (trying again; after a change to the .env: seeyourai agent restart ${ctx.botName})`)
    await tell(ctx, `🛑 ${why}. Fix it, then: seeyourai agent restart ${ctx.botName}`).catch(() => {})
    return false
  }
}

/**
 * The streak the crash-loop alert counts: fast exits of an agent that ran. A launch that
 * started none (a provider bot that may not launch, told on its own) neither counts nor ends it.
 */
export function crashStreak(prev: number, fastExits: number, ran: boolean): number {
  return fastExits === 0 ? 0 : ran ? prev + 1 : prev
}

/**
 * Once a streak of fast exits: the operator is told, with what it said as it ended, from the
 * exit line this launch (started at `sinceMs`) logged, never an earlier one's.
 */
export async function tellCrashLoop(ctx: BotContext, crashes: number, sinceMs: number | null, tell: (ctx: BotContext, text: string) => Promise<unknown> = notify): Promise<boolean> {
  const alert = crashLoopAlert(ctx.botName, crashes, exitsIn(logSince(tailFile(ctx.logFile, 8192), sinceMs)).said)
  if (!alert) return false
  await tell(ctx, alert).catch(() => {})
  return true
}

/**
 * Stop a launch for sleep: SIGTERM to the shell and every process under it (the agent first), then,
 * once the shell is gone, wait until all of them are, and SIGKILL what is left. Its MCP servers end
 * with it; a process that outlived it would hold memory the sleep was meant to free.
 */
export async function stopLaunch(
  child: { pid: number; exited: Promise<unknown> },
  log: Logger,
  d: { table?: () => Promise<ProcRow[]>; kill?: (pid: number, sig: NodeJS.Signals) => void; alive?: (pid: number) => boolean; wait?: (ms: number) => Promise<void>; graceMs?: number } = {},
): Promise<void> {
  const table = d.table ?? readProcTable
  const kill = d.kill ?? ((pid: number, sig: NodeJS.Signals) => { try { process.kill(pid, sig) } catch { /* gone */ } })
  const alive = d.alive ?? pidAlive
  const wait = d.wait ?? sleep
  const grace = d.graceMs ?? 20_000
  const before = await table().catch(() => [] as ProcRow[])
  const pids = [...descendantPids(child.pid, before)]
  // Who each one is: a pid with another start time or command later is someone else's process.
  const who = new Map(before.filter(r => pids.includes(r.pid)).map(r => [r.pid, `${r.start}\0${r.command}`]))
  for (const pid of [...pids].reverse()) kill(pid, 'SIGTERM')
  kill(child.pid, 'SIGTERM')
  if (!(await Promise.race([child.exited.then(() => true), wait(grace).then(() => false)]))) kill(child.pid, 'SIGKILL')
  for (let waited = 0; waited < 10_000 && pids.some(alive); waited += 500) await wait(500)
  const now = pids.some(alive) ? await table().catch(() => [] as ProcRow[]) : []
  const left = now.filter(r => who.get(r.pid) === `${r.start}\0${r.command}`).map(r => r.pid)
  for (const pid of left) kill(pid, 'SIGKILL')
  if (left.length) await log(`sleep: ${left.length} process(es) of the launch outlived it; killed (pid ${left.join(', ')})`).catch(() => {})
}

/**
 * After a launch ended: put to sleep (then no backoff, no crash count, no alert: the loop waits for
 * a wake), or exited (the usual relaunch delay, and whether to tell the operator of a crash loop).
 */
export function exitOutcome(o: { botDir: string; ran: boolean; ranForMs: number; fastExits: number; crashes: number; now?: number }):
  | { asleep: true; fastExits: 0; crashes: 0 }
  | { asleep: false; delayMs: number; fastExits: number; crashes: number; tellCrash: boolean } {
  if (o.ran && settleExit(o.botDir, o.now) === 'asleep') return { asleep: true, fastExits: 0, crashes: 0 }
  // A woken agent that exits on its own is not waking any more: show it as it is (running, or
  // crash-looping), and let the crash be told.
  if (sleepStateOf(o.botDir) === 'waking') writeSleepState(o.botDir, { state: 'awake', at: o.now ?? Date.now() })
  const decision = relaunchDelay(o.ranForMs, o.fastExits)
  const crashes = crashStreak(o.crashes, decision.fastExits, o.ran)
  return { asleep: false, delayMs: decision.delayMs, fastExits: decision.fastExits, crashes, tellCrash: decision.fastExits > 0 && o.ran }
}

/** What this watchdog (and the channel servers it starts) run from, for the dashboard's old-version flag. Best effort. */
export async function recordWatchdogStart(ctx: Pick<BotContext, 'stateDir'>, log: Logger, started: StartedFrom): Promise<boolean> {
  const ok = writeStartedFrom(ctx.stateDir, started)
  if (!ok) await log('could not record the version this watchdog started from')
  return ok
}

/** Re-reads the bot's .env before a launch, so a changed BOT_CMD (or anything else the
 *  context derives from the file) applies at the next relaunch without a watchdog restart.
 *  A missing or unreadable file keeps the previous context and says so; never throws.
 *  The command itself is not logged: it can carry secrets. */
export async function refreshContext(prev: BotContext, reload: (() => Promise<BotContext>) | undefined, log: Logger): Promise<BotContext> {
  if (!reload) return prev
  try {
    const next = await reload()
    if (next.botCmd !== prev.botCmd) await log('launch command changed since the last launch; using the new one')
    return next
  } catch (e) {
    await log(`could not re-read the agent's .env (${e instanceof Error ? e.message : String(e)}); keeping the previous settings`).catch(() => {})
    return prev
  }
}

export async function runWatchdogLoop(ctx: BotContext, log: Logger, started?: StartedFrom, reload?: () => Promise<BotContext>): Promise<never> {
  // With how it answers permission prompts: what the dashboard compares the declaration with.
  if (started) await recordWatchdogStart(ctx, log, { ...started, permissions: permissionModeOf(ctx.botCmd).mode })
  process.on('SIGTERM', () => {
    log('watchdog received SIGTERM/SIGINT, exiting').finally(() => process.exit(0))
  })
  process.on('SIGINT', () => {
    log('watchdog received SIGTERM/SIGINT, exiting').finally(() => process.exit(0))
  })

  // A watchdog that can put its agent to sleep says so (the tick sleeps no agent without one), and
  // starts it awake: a restart or a reboot brings the agent up, whatever it was before.
  markSleepWatcher(ctx.botDir)
  if (sleepStateOf(ctx.botDir) !== 'awake') writeSleepState(ctx.botDir, { state: 'awake', at: Date.now() })
  clearWakeRequest(ctx.botDir)

  let fastExits = 0
  let crashes = 0
  const told = new Set<string>()
  for (;;) {
    // Its agent is down here. A folder at <brain>/bots/<id> moves to agents/<id> now, so the declaration read next names the new one.
    if (reload) await moveAtLaunch(ctx.seeyouraiHome, ctx.botEnvPath, ctx.botDir, log)
    if (reload) await moveHostAtLaunch(ctx.seeyouraiHome, ctx.botEnvPath, log)
    ctx = await refreshContext(ctx, reload, log)
    // Disabled while it ran or slept: end the session instead of launching again.
    if (isDisabled(ctx.raw)) {
      await log(disabledSays(ctx.botName))
      process.exit(0)
    }
    const startedAt = Date.now()
    let switched = false
    const ran = await launchOrWait(ctx, log, fastExits, told, undefined, { onSwitched: () => (switched = true), reload })
    // Switched to typed delivery (delivery.ts): ended on purpose, so no backoff.
    const ranForMs = switched ? HEALTHY_UPTIME_MS : Date.now() - startedAt

    const decision = exitOutcome({ botDir: ctx.botDir, ran, ranForMs, fastExits, crashes })
    if (decision.asleep) {
      // Put to sleep on purpose (idle-sleep.ts): not a crash. Launched again when there is a reason.
      fastExits = 0
      crashes = 0
      await waitForWake(ctx, log)
      continue
    }
    fastExits = decision.fastExits
    crashes = decision.crashes
    if (fastExits > 0) {
      const backoff = `backing off ${(decision.delayMs / 1000).toFixed(0)}s before relaunch`
      await log(ran ? `agent exited after ${(ranForMs / 1000).toFixed(1)}s (fast exit #${fastExits}) — ${backoff}` : `${NO_AGENT} (try #${fastExits}) — ${backoff}`)
      // Not when no agent ran: that is not Claude Code exiting, and was told as it is.
      if (decision.tellCrash) await tellCrashLoop(ctx, crashes, startedAt)
    }
    await sleep(decision.delayMs)
  }
}
