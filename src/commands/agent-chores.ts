// What every piece wants done for an agent each minute, in this order, before its schedules fire. The clock (clock/) runs the list;
// a chore that fails is said in the log and stops no other. Add yours here: a name, and one call into your piece.

import { join } from 'node:path'
import { aboutOf, harnessOf } from '../harness/which.ts'
import { expandTilde } from '../lib/core/paths.ts'
import { isDisabled, type BotContext } from '../agents/index.ts'
import { readDeclared } from '../lib/core/declared.ts'
import { frameworkWrites, ownEditScanDue, scanOwnEdits } from '../brain/own-edits.ts'
import { listChanges } from '../brain/brain-changes.ts'
import { ownerHere } from '../owner/index.ts'
import { newsSince, readPending, reconcileCheck, restartPendingStep, stillBusy, unstickSleeping } from '../session/app.ts'
import { requestWake, sleepStateOf } from '../session/index.ts'
import { advanceRuns, filteredNote, fireDreaming, idleCheck, provisionHeartbeat, provisionWeeklyInsight, runWaitingSchedules, sendUnsent, type CheckHooks, type DreamDeps } from '../schedules/app.ts'
import { schedulesOf } from '../schedules/index.ts'
import { providerStateDir } from '../screen/session-notes.ts'
import { authHealthCheck } from '../ai-setup/app.ts'
import { mailOwnershipCheck, typedMailNotice } from '../mail/app.ts'
import { existsSync } from 'node:fs'
import { checkFleetNoBox, checkNoInputBox, type FleetAgent } from '../screen/index.ts'
import { drawsInputBox, lookAt } from '../screen/look.ts'
import { claudeBinFromBotCmd, readClaudeVersion } from '../lib/claude/claude-version.ts'
import { readProcTable, type ProcRow } from '../lib/core/proc.ts'
import { capturePane } from '../lib/system/tmux.ts'
import type { Chore, Turn } from '../clock/index.ts'
import { agentChannels } from '../channels/index.ts'

/** Lets a test run the `when:` check itself. The real tick starts a detached worker and does not wait. */
export interface TickHooks extends CheckHooks {
  /** Restarts this agent onto the new code. Absent = pending restarts wait. */
  restart?: (ctx: BotContext, trouble?: string) => Promise<void>
  /** The agent's pane text, captured with escapes; the real tmux one when absent. Only read when a restart is pending or a hold for no input box was noted. */
  pane?: (ctx: BotContext) => Promise<string | null>
  /** The Claude Code version, for the no-input-box alert; `claude --version` when absent. */
  claudeVersion?: () => Promise<string | undefined>
  /** The awake Claude Code agents, for the all-agents input box alert; read from the declared agents when absent. */
  fleetAgents?: () => FleetAgent[]
  /** The no-input-box alert; the owner's alert when absent. */
  noBoxAlert?: (message: string, dedupKey: string) => Promise<boolean>
  /** The process table, for the channel watch; the real one when absent. */
  procRows?: () => Promise<ProcRow[]>
  /** Once per machine tick: records the plan meter sample. Absent = none, so tests touch no network. */
  planMeter?: () => Promise<unknown>
  /** Percent of the weekly plan used, for the idle check. Absent = not known, so tests touch no network. */
  planUsed?: () => Promise<number | null>
  /** Why the agent is not free for a nudge from the idle check, or null; read from its screen and processes when absent. */
  notFree?: (ctx: BotContext) => Promise<string | null>
  /** When the OS booted (epoch ms), for the note about a long gap; the real one when absent. */
  bootTime?: () => number | null
}

/** The declared agents that are enabled, awake and run Claude Code. */
async function awakeClaudeAgents(home: string): Promise<FleetAgent[]> {
  const out: FleetAgent[] = []
  for (const { name, env } of (await readDeclared(join(home, 'bots'), { sort: true, unreadable: 'skip' })) ?? []) {
    const dir = expandTilde(env.BOT_DIR || join(home, 'checkouts', name))
    if (isDisabled(env) || !harnessOf(env).harness.drawsInputBox || sleepStateOf(dir) !== 'awake') continue
    out.push({ name, stateDir: join(dir, '.watchdog') })
  }
  return out
}

/** Why nothing may be handed to the agent now, or null: it is at its empty input box and nothing of it runs. */
async function notFree(ctx: BotContext): Promise<string | null> {
  const pane = await capturePane(ctx.tmuxSession, { escapes: true })
  return lookAt(pane).box.state === 'ready' ? stillBusy(ctx, pane) : 'it is not at an empty input box'
}

/** One tick for one agent, and what the chores before found out. */
export interface AgentTurn extends Turn {
  /** Not asleep. Known once the sleep check ran: nothing is typed into an agent that is not awake, it is asked to wake. */
  awake: boolean
  /** The nightly dreaming started on this tick. */
  dreamed: boolean
  /** The idle check nudged it on this tick. */
  nudged: boolean
  /** A prompt that was stuck in its input box was submitted on this tick: its turn may not show yet. */
  resent: boolean
}

export function agentChores(deps: DreamDeps, hooks?: TickHooks): Chore<BotContext, AgentTurn>[] {
  const { log } = deps
  return [
    // What the agent writes straight into its own brain (brain/own-edits.ts): the baseline is taken on the first tick after the
    // agent exists (so its day-one edits show), then a look at most every 10 minutes. Never breaks the tick.
    {
      name: 'own edits',
      onError: 'quiet',
      async run(ctx, turn) {
        const home = ctx.seeyouraiHome
        if (home && ownEditScanDue(home, ctx.botName, turn.now.getTime())) {
          scanOwnEdits({ home, agent: ctx.botName, agentDir: ctx.botDir, now: turn.now.getTime(), framework: frameworkWrites(await listChanges(home, ctx.botName)) })
        }
      },
    },
    // The heartbeat schedule (schedules/heartbeat-run.ts): the file follows the agent's HEARTBEAT setting; `auto` is looked at once a day.
    {
      name: 'heartbeat',
      onError: 'why',
      async run(ctx, turn) {
        await provisionHeartbeat(ctx, turn.now)
      },
    },
    {
      name: 'weekly insight',
      onError: 'why',
      async run(ctx) {
        await provisionWeeklyInsight(ctx)
      },
    },
    // Sleeping agents (idle-sleep.ts): a stop the watchdog never made is undone, and while the agent
    // is not awake nothing below types into its pane: what waits for it asks it to wake instead.
    {
      name: 'sleep check',
      async run(ctx, turn) {
        try {
          await unstickSleeping(ctx, log, turn.now.getTime())
        } finally {
          turn.awake = sleepStateOf(ctx.botDir) === 'awake'
        }
      },
    },
    // First of what types: a prompt of ours that is still in the input box would hold back all the rest.
    {
      name: 'unsent prompt',
      onError: 'why',
      async run(ctx, turn) {
        if (turn.awake) turn.resent = await sendUnsent(ctx, log)
      },
    },
    // If autosync (or a restart) flagged a conflict it couldn't auto-merge,
    // route it to the intelligent session to resolve semantically.
    {
      name: 'reconcile-check',
      async run(ctx, turn) {
        if (turn.awake) await reconcileCheck(ctx, log)
        else if (existsSync(join(ctx.stateDir, 'RECONCILE_NEEDED'))) requestWake(ctx.botDir, 'a git conflict needs reconciling')
      },
    },
    // Watch the mailbox-ownership invariant: presence.json must name a live
    // descendant of this bot's own session. A reader that is alive and draining
    // but belongs to a DEAD session claims mail and delivers it nowhere, which is
    // invisible to every other check — see mail-ownership-check.ts.
    {
      name: 'mail-ownership-check',
      async run(ctx, turn) {
        if (turn.awake) await mailOwnershipCheck(ctx, log) // asleep: no mail server, by design
      },
    },
    // Is Claude actually answering? A logged-out (or rate-limited) Claude keeps
    // the process alive and the pane responsive while every turn — DMs and ticks
    // alike — comes back as an error record, and every alert path that runs
    // through Claude goes silent with it.
    // Reads the transcript and delivers notices directly from the harness.
    {
      name: 'auth-health-check',
      async run(ctx, turn) {
        await authHealthCheck(ctx, log, { now: turn.now })
      },
    },
    {
      name: 'waiting schedules',
      async run(ctx, turn) {
        if (turn.awake) await runWaitingSchedules(ctx, log)
        else if (schedulesOf({ home: ctx.seeyouraiHome, agent: ctx.botName, dir: ctx.botDir }).waiting() > 0) requestWake(ctx.botDir, 'a schedule is due')
      },
    },
    // A bot on typed delivery gets no mail pushed: tell it, in a line of our own, that some waits.
    {
      name: 'mail notice',
      onError: 'why',
      async run(ctx, turn) {
        if (turn.awake) await typedMailNotice(ctx, log) // asleep: the watchdog wakes it for the mail
      },
    },
    // Runs that are followed: one step on (does nothing for a bot that has none).
    {
      name: 'schedule runs',
      onError: 'why',
      async run(ctx) {
        await advanceRuns(ctx, log)
      },
    },
    // The built-in nightly dreaming run: no file, so it is decided here from the agent's folder and settings.
    {
      name: 'built-in dreaming',
      onError: 'why',
      async run(ctx, turn) {
        turn.dreamed = await fireDreaming(ctx, turn, deps)
      },
    },
    // An update asked this agent to restart onto the new code: do it when it is idle.
    {
      name: 'restart-after-update',
      async run(ctx, turn) {
        if (turn.awake && hooks?.restart) {
          const restart = hooks.restart
          await restartPendingStep({
            stateDir: ctx.stateDir,
            turnDir: providerStateDir(ctx.seeyouraiHome, ctx.botName),
            now: hooks.now ?? (() => turn.now.getTime()),
            pane: () => (hooks.pane ? hooks.pane(ctx) : capturePane(ctx.tmuxSession, { escapes: true })),
            claudeCode: drawsInputBox(ctx),
            inUseSince: since => newsSince(ctx, since) !== null,
            restart: () => restart(ctx),
            log,
          })
        }
      },
    },
    // A channel that was up in this session and went away: Claude Code does not start it again, so the agent is
    // deaf there. Told once, and restarted when idle (channels/watch.ts).
    {
      name: 'channel watch',
      async run(ctx, turn) {
        if (turn.awake && hooks?.restart && aboutOf(ctx.harness)?.messages === 'channels' && !ctx.provider) {
          const restart = hooks.restart
          const rows = hooks.procRows ? await hooks.procRows() : await readProcTable()
          await agentChannels({ name: ctx.botName, session: ctx.tmuxSession, botCmd: ctx.botCmd, dir: ctx.botDir, stateDir: ctx.stateDir }).watch({
            rows,
            claudeBin: claudeBinFromBotCmd(ctx.botCmd),
            now: hooks.now ?? (() => turn.now.getTime()),
            pane: () => (hooks.pane ? hooks.pane(ctx) : capturePane(ctx.tmuxSession, { escapes: true })),
            claudeCode: true,
            log,
            alert: (msg, dedupKey) => (hooks.noBoxAlert ?? ((m, k) => ownerHere(ctx.seeyouraiHome, ctx.harnessDir).alert(m, { dedupKey: k, cooldownMs: 0, log })))(msg, dedupKey),
            restart: () => restart(ctx, 'It was restarted because a channel had stopped working.'),
          })
        }
      },
    },
    // Schedules or idle-clear held because the input box is not found, on a still screen with no turn: tell the
    // owner once per Claude Code version (no-input-box.ts). A Claude Code that draws the box anew must not go quiet.
    {
      name: 'input box check',
      async run(ctx, turn) {
        if (turn.awake && drawsInputBox(ctx)) {
          await checkNoInputBox({
            stateDir: ctx.stateDir,
            bot: ctx.botName,
            now: hooks?.now ?? (() => turn.now.getTime()),
            screen: () => (hooks?.pane ? hooks.pane(ctx) : capturePane(ctx.tmuxSession, { escapes: true })),
            version: hooks?.claudeVersion ?? (() => readClaudeVersion(claudeBinFromBotCmd(ctx.botCmd))),
            alert: hooks?.noBoxAlert ?? ((msg, dedupKey) => ownerHere(ctx.seeyouraiHome, ctx.harnessDir).alert(msg, { dedupKey, cooldownMs: 0, log })),
            log,
          })
        }
      },
    },
    // Every awake Claude Code agent held for the box on a still screen: one alert for all (no-input-box.ts).
    {
      name: 'input box fleet check',
      async run(ctx, turn) {
        if (turn.awake && drawsInputBox(ctx)) {
          const version = hooks?.claudeVersion ?? (() => readClaudeVersion(claudeBinFromBotCmd(ctx.botCmd)))
          await checkFleetNoBox({
            runtimeDir: join(ctx.seeyouraiHome, 'runtime'),
            agents: hooks?.fleetAgents ? hooks.fleetAgents() : await awakeClaudeAgents(ctx.seeyouraiHome),
            now: hooks?.now ?? (() => turn.now.getTime()),
            version,
            alert: hooks?.noBoxAlert ?? ((msg, dedupKey) => ownerHere(ctx.seeyouraiHome, ctx.harnessDir).alert(msg, { dedupKey, cooldownMs: 0, log })),
            log,
          })
        }
      },
    },
    // Its last answer was stopped by the safety filter: once it is idle, one note to go on with other work.
    {
      name: 'filtered answer note',
      onError: 'why',
      async run(ctx, turn) {
        if (await readPending(ctx.stateDir)) return
        await filteredNote(ctx, turn.now.getTime(), log, { busy: () => (hooks?.notFree ?? notFree)(ctx), run: deps.run })
      },
    },
    // Cards it could start, no job, and idle: one line to get it going (schedules/idle-check.ts). Not while an update waits to restart it.
    {
      name: 'idle check',
      onError: 'why',
      async run(ctx, turn) {
        if (await readPending(ctx.stateDir)) return
        turn.nudged = await idleCheck(ctx, turn.now.getTime(), log, {
          busy: () => (hooks?.notFree ?? notFree)(ctx),
          inUseSince: since => newsSince(ctx, since) !== null,
          planUsed: hooks?.planUsed,
          run: deps.run,
        })
      },
    },
  ]
}
