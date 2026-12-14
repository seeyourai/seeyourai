// Service entry point — called by the macOS LaunchAgent / Linux systemd unit.
// Starts the watchdog inside a detached tmux session named ctx.tmuxSession,
// then stays in the foreground while that session lives so the supervisor
// (launchd / systemd) can track and restart it.
//
// Running the agent inside tmux is what lets you attach to the live REPL
// (`tmux attach -t <session>`) and lets schedules inject prompts into it.

import type { BotContext } from '../lib/bot/config.ts'
import { isDisabled, disabledSays } from '../lib/bot/disabled.ts'
import { assertProviderLaunchable } from '../lib/bot/provider.ts'
import type { Logger } from '../lib/core/log.ts'
import { tmuxAvailable, hasSession, panePids } from '../lib/system/tmux.ts'
import { pidAlive, sleep } from '../lib/system/proc.ts'
import { startDetached } from './bot-lifecycle.ts'


// bash original: `[ -n "$TMUX_BIN" ] || { echo ... >&2; exit 1; }`. This is a
// library function now, not a script — throw instead of process.exit and let
// the CLI dispatcher decide how to report/exit.
/** `pollMs`: how often it looks whether the session still lives (a test's is short). */
export async function launchService(ctx: BotContext, watchdogCommand: string[], log: Logger, o: { pollMs?: number; disabledWaitMs?: number } = {}): Promise<void> {
  // A disabled agent is never started, by its service at login either. The service is run again when it
  // ends, so wait before ending: that is one look a minute, not a loop.
  if (isDisabled(ctx.raw)) {
    await log(disabledSays(ctx.botName))
    await sleep(o.disabledWaitMs ?? 60_000)
    return
  }
  if (!tmuxAvailable()) {
    throw new Error('tmux not found on PATH — install tmux')
  }

  if (await hasSession(ctx.tmuxSession)) {
    await log(`session '${ctx.tmuxSession}' already running`)
  } else {
    try {
      assertProviderLaunchable(ctx)
    } catch (e) {
      await log(e instanceof Error ? e.message : String(e))
      throw e
    }
    if (!(await startDetached(ctx, watchdogCommand)) && !(await hasSession(ctx.tmuxSession))) {
      const msg = `tmux could not start a session called '${ctx.tmuxSession}'`
      await log(msg)
      throw new Error(msg)
    }
    await log(`started session '${ctx.tmuxSession}'`)
  }

  // Stay in the foreground while the session lives so launchd/systemd
  // supervise it.
  await whileSessionLives(ctx.tmuxSession, { pollMs: o.pollMs })
  await log(`session '${ctx.tmuxSession}' ended`)
}

export interface SessionWatchDeps {
  hasSession: (session: string) => Promise<boolean>
  panePids: (session: string) => Promise<number[]>
  pidAlive: (pid: number) => boolean
  sleep: (ms: number) => Promise<void>
}

/** How many looks in a row may trust the pane's process alone before tmux is asked again. */
export const ASK_TMUX_EVERY = 12

/**
 * Returns once the session has ended, looking every `pollMs`. Most looks cost no process:
 * while the pane's process (the watchdog) is alive the session is too, which `kill(pid, 0)`
 * answers. tmux is asked when that process is gone (or unknown), and every ASK_TMUX_EVERY-th
 * look anyway, for a session that outlives its first process. Asking tmux each time was a
 * `tmux has-session` every 5 s for every bot's whole life.
 */
export async function whileSessionLives(session: string, o: { pollMs?: number; deps?: Partial<SessionWatchDeps> } = {}): Promise<void> {
  const d: SessionWatchDeps = { hasSession, panePids, pidAlive, sleep, ...o.deps }
  let pids: number[] = []
  for (let look = 0; ; look++) {
    if (look % ASK_TMUX_EVERY !== 0 && pids.some(d.pidAlive)) {
      await d.sleep(o.pollMs ?? 5000)
      continue
    }
    if (!(await d.hasSession(session))) return
    pids = await d.panePids(session)
    await d.sleep(o.pollMs ?? 5000)
  }
}
