// Keeps a long-running Claude Code agent alive. On every exit of the agent it syncs the
// bot repo, prepares the bot's folder (bot-folder.ts), and relaunches $BOT_CMD; the dialogs a
// launch shows are answered by startup-prompts.ts.

import { planAfterSwitch } from './planned-start.ts'
import { disabledSays, isDisabled, type BotContext, moveAtLaunch } from '../agents/index.ts'
import { launchCommand, readOwnResponsibility } from '../lib/bot/own-responsibility.ts'
import { SELF_RUN } from '../cli/home.ts'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { makeLogger, tailFile, type Logger } from '../lib/core/log.ts'
import { checkoutQuiet, describeTags, fetchTags, isInsideWorkTree, versionTags } from '../lib/core/git.ts'
import { claudeBinFromBotCmd, readClaudeVersion } from '../lib/claude/claude-version.ts'
import { capturePane, hasSession, tmuxAvailable } from '../lib/system/tmux.ts'
import { moveHostAtLaunch } from '../host/folder.ts'
import { writeStartedFrom } from './started-from-file.ts'
import { answerGrantedTrust } from './open-question.ts'
import { permissionModeOf, syncBillingFiles } from '../agent-settings/launch.ts'
import type { StartedFrom } from './started-from.ts'
import { crashLoopAlert, exitLine, exitsIn, lastWords, NO_AGENT } from './last-exit.ts'
import { logSince } from './readiness.ts'
import { syncMemoryInbox } from '../brain-care/inbox.ts'
import { assertProviderLaunchable, removeRulesBlocks, runHarness, type SdkOnceOpts, seedProviderConfig, untrackGenerated } from '../harness/run.ts'
import { noteRunning, providerStateDir } from '../screen/session-notes.ts'
import { autoAcceptStartupPrompts, dropTurn, tmuxStartupPane } from '../screen/index.ts'
import { ownerOf } from '../owner/index.ts'
import { launchFastExitsPath } from './fast-exits.ts'
import { syncContext } from '../commands/sync-context.ts'
import { descendantPids, pidAlive, readProcTable, sleep, type ProcRow } from '../lib/core/proc.ts'
import { syncNow } from '../brain/sync.ts'
import { schedulesOf } from '../schedules/index.ts'
import { provisionAboutYou, provisionActThenTellRule, provisionAgentFolder, provisionHostRule, provisionLearningRule, provisionSoulImport, provisionShapeSoulRule, provisionSafetyRule, provisionTelegramEnv, provisionTelegramInstructions, provisionTelegramPluginOff, provisionTelegramServer } from '../commands/bot-folder.ts'
import { LinkedPathError, linkedPart, linkedSays } from '../lib/core/linked-path.ts'
import { markAwakeWhenReady, newsSince, noteSleepActive, settleExit, stillBusy, waitForWake, watchForSleep } from './idle-sleep.ts'
import { aboutOf } from '../harness/which.ts'
import { clearWakeRequest, markSleepWatcher, sleepStateOf, writeSleepState } from './sleep-state.ts'
import { planChannels, readyChannels, awaitLaunchSlot, type DeliveryDeps } from '../channels/launch.ts'

const tellOwner = (ctx: BotContext, text: string) => ownerOf(ctx).tell(text)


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
      await ownerOf(ctx).tell(
        `🆕 ${ctx.botName}: harness ${latest} available (on ${cur}). Update: seeyourai update ${latest}`,
      )
      await writeFile(flag, latest)
      await log(`notified: harness ${latest} available (on ${cur})`)
      return 'notified'
    }
  }

  return 'noop'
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
  // Its BOT_HARNESS names a tool this seeyourai cannot start (harness/which.ts).
  if (ctx.harnessError) throw new Error(`${ctx.botName} is not launched: ${ctx.harnessError}`)
  if (ctx.harnessWarning) await log(`WARNING: ${ctx.harnessWarning}`)
  // Its agent is down here: the moment to move a folder at <brain>/bots/<id> to agents/<id> (agents/folder-move.ts).
  const movedAgent = await moveAtLaunch(ctx.seeyouraiHome, ctx.botEnvPath, ctx.botDir, log)
  // The Steward, in a one-repo brain: from agents/<id> to host-<computer> (host/folder.ts).
  const movedHost = await moveHostAtLaunch(ctx.seeyouraiHome, ctx.botEnvPath, log)
  // Moved: this launch already uses the new folder (BOT_DIR) and GIT_SYNC, read again from its .env, not the old
  // ones through the link. With no way to read it again (a caller that passes no reload), the link still leads there.
  if (movedAgent || movedHost) {
    if (o.reload) ctx = await refreshContext(ctx, o.reload, log)
    else await log('its folder moved; this launch reaches it through the link at the old path, the next one uses the new path')
  }
  await maybeAutoUpdate(ctx, log)
  await syncNow(syncContext(ctx), log)
  // Another agent tool: none of the Claude Code steps below apply (harness/run.ts).
  const other = runHarness(ctx, log, fastExits, { ...o, answerTrust: () => answerGrantedTrust(ctx.seeyouraiHome, ctx.botName) })
  if (other) return other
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
  // The files its --settings names when it bills an API key; removed when it does not (agent-settings/billing.ts).
  syncBillingFiles(ctx.provider || ctx.harness ? {} : ctx.raw, ctx.seeyouraiHome, ctx.botName)
  // Claude Code's auto memory goes to a private inbox folder (brain-care/inbox.ts).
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
    log(`Could not update the Steward's steps in the instructions. ${err instanceof Error ? err.message : String(err)}`),
  )
  await schedulesOf({ home: ctx.seeyouraiHome, agent: ctx.botName, dir: ctx.botDir }).provisionHeartbeat(ctx).catch(err =>
    log(`Could not update the heartbeat schedule. ${err instanceof Error ? err.message : String(err)}`),
  )
  await schedulesOf({ home: ctx.seeyouraiHome, agent: ctx.botName, dir: ctx.botDir }).provisionWeeklyInsight(ctx).catch(err =>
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
  if (aboutOf(ctx.harness)?.reads.rules) await removeRulesBlocks(ctx.botDir, log).catch(() => {})
  // An AGENTS.md that an earlier tool generated and git still tracks: untrack it at every launch, whatever the tool now
  // (the tool launchers only reach this when they write one). The file on disk is kept: it is ignored, and Claude Code does not read it.
  await untrackGenerated(ctx.botDir, log).catch(() => {})

  // So the back-online ping can tell a deliberate restart (0) from a crash-loop relaunch
  // (>0) and throttle only the loop. See notify.ts readLaunchFastExits.
  await writeFile(launchFastExitsPath(ctx.stateDir), `${fastExits}\n`).catch(() => {})

  // Space launches out machine-wide, and while we hold the gate make the shared plugin cache
  // safe to start from concurrently (plugin-prewarm.ts).
  await awaitLaunchSlot(ctx.seeyouraiHome, log, o.staggerMs, undefined, () => readyChannels(ctx, log))

  // Scroll the previous agent's last frame away: if it is a startup dialog, the poller
  // below would answer it and the keys would land in the new agent's first one.
  if (process.stdout.isTTY) process.stdout.write(`${'\n'.repeat(process.stdout.rows || 50)}\x1b[H\x1b[J`)

  // Pushed over channels or typed into the pane.
  const tell = o.tell ?? ((text: string) => ownerOf(ctx).tell(text))
  const channels = await planChannels(ctx, log, { claudeVersion: () => readClaudeVersion(claudeBinFromBotCmd(ctx.botCmd)), ...o.delivery })
  await log(`launching: ${ctx.botCmd}  (cwd=${ctx.botDir})`)
  await channels.tellIfDeaf(tell)
  // What the last session was on.
  await dropTurn(providerStateDir(ctx.seeyouraiHome, ctx.botName)).catch(e => log(`could not tell the threads what the last session was on: ${e instanceof Error ? e.message : String(e)}`))
  noteRunning(ctx, { typed: channels.typed })

  channels.starting()
  const launch = launchCommand(ctx.botCmd, { raw: ctx.raw, computerOn: readOwnResponsibility(ctx.seeyouraiHome), selfRun: o.selfRun ?? SELF_RUN })
  if (launch.note) await log(launch.note)
  const child = Bun.spawn(['sh', '-c', launch.cmd], {
    cwd: ctx.botDir,
    env: channels.env,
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
        await tell(text).catch(() => false)
      },
    }).catch(err =>
      fileLog(`auto_accept: failed: ${err instanceof Error ? err.message : String(err)}`).catch(() => {}),
    )
  }

  const checked = channels.watch({
    pid: child.pid,
    running: () => running,
    stop: async () => {
      try {
        process.kill(child.pid, 'SIGTERM')
      } catch {
        // already gone
      }
      await child.exited
    },
    log: fileLog,
    tell: text => tell(text).catch(() => false),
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
 * One launch; true when an agent ran. A provider bot that may not launch, a bot whose
 * BOT_HARNESS cannot be started, or one whose settings are behind a link, is tried again with the usual backoff, and the operator is
 * told once per reason. A linked `.claude/rules` does not stop a start, so the owner is told of it here, once too.
 */
export async function launchOrWait(ctx: BotContext, log: Logger, fastExits: number, told: Set<string>, tell: (ctx: BotContext, text: string) => Promise<unknown> = tellOwner, o: WatchdogOnceOpts = {}): Promise<boolean> {
  // The same agents the rules are written for: Claude Code on the owner's plan or key, not locked down.
  const rules = join(ctx.botDir, '.claude', 'rules')
  if (!ctx.restricted && !ctx.provider && !ctx.harness && !told.has(rules) && linkedPart(ctx.botDir, '.claude/rules') === rules) {
    told.add(rules)
    await tell(ctx, `⚠️ ${linkedSays(rules)}. Until then seeyourai's rules for ${ctx.botName}, the safety rule among them, are not written`).catch(() => {})
  }
  try {
    await runWatchdogOnce(ctx, log, fastExits, o)
    return true
  } catch (e) {
    if (!(e instanceof LinkedPathError) && !ctx.provider && !ctx.harnessError && aboutOf(ctx.harness)?.bin !== null) throw e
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
export async function tellCrashLoop(ctx: BotContext, crashes: number, sinceMs: number | null, tell: (ctx: BotContext, text: string) => Promise<unknown> = tellOwner): Promise<boolean> {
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
    // Switched to typed delivery (delivery.ts): ended on purpose, so no backoff, and no news when it is back.
    if (switched) await planAfterSwitch(ctx.stateDir, startedAt)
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
