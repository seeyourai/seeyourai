// Service entry point — called by the macOS LaunchAgent / Linux systemd unit.
// Starts the watchdog inside a detached tmux session named ctx.tmuxSession,
// then stays in the foreground while that session lives so the supervisor
// (launchd / systemd) can track and restart it.
//
// Running the agent inside tmux is what lets you attach to the live REPL
// (`tmux attach -t <session>`) and lets schedules inject prompts into it.

import type { BotContext } from '../lib/bot/config.ts'
import { assertProviderLaunchable } from '../lib/bot/provider.ts'
import type { Logger } from '../lib/core/log.ts'
import { tmuxAvailable, hasSession } from '../lib/system/tmux.ts'
import { sleep } from '../lib/system/proc.ts'
import { startDetached } from './bot-lifecycle.ts'


// bash original: `[ -n "$TMUX_BIN" ] || { echo ... >&2; exit 1; }`. This is a
// library function now, not a script — throw instead of process.exit and let
// the CLI dispatcher decide how to report/exit.
/** `pollMs`: how often it looks whether the session still lives (a test's is short). */
export async function launchService(ctx: BotContext, watchdogCommand: string[], log: Logger, o: { pollMs?: number } = {}): Promise<void> {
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
  while (await hasSession(ctx.tmuxSession)) {
    await sleep(o.pollMs ?? 5000)
  }
  await log(`session '${ctx.tmuxSession}' ended`)
}
