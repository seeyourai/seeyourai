// Join the running bot — the human entrypoint (`seeyourai bot run <bot>`).
// Attach to the live agent session (detach with Ctrl-b then d). If the
// session isn't running yet, it's bootstrapped via the watchdog first.
//
// The launch flags (channels/Telegram, --chrome, --remote-control) are NOT
// here — they live in config/bot.env as BOT_CMD, the single source of truth
// used by both the watchdog and the service. "Auto-enable Telegram etc." is
// just what BOT_CMD contains. See examples/config/bot.env.example.

import { existsSync } from 'node:fs'
import { withBotLock } from '../lib/bot/bot-lock.ts'
import type { BotContext } from '../lib/bot/config.ts'
import { assertProviderLaunchable } from '../lib/bot/provider.ts'
import { tmuxAvailable, hasSession, attach, switchClient } from '../lib/system/tmux.ts'
import { startDetached } from './bot-lifecycle.ts'

/** `fresh` reads the bot's declaration again. */
export async function attachOrStart(ctx: BotContext, watchdogCommand: string[], fresh?: () => Promise<BotContext>): Promise<number> {
  if (!tmuxAvailable()) {
    throw new Error('tmux not found on PATH — install tmux')
  }

  // Bootstrap the session via the watchdog if it isn't running. There is only
  // ever ONE session holding the channel token, so this never creates a
  // duplicate.
  if (!(await hasSession(ctx.tmuxSession))) {
    assertProviderLaunchable(ctx)
    await withBotLock(ctx.seeyouraiHome, ctx.botName, 'start', async () => {
      // It may have been removed or changed just before, and someone else been quicker.
      if (ctx.botEnvPath && !existsSync(ctx.botEnvPath)) throw new Error(`no such agent: ${ctx.botName}`)
      if (fresh) assertProviderLaunchable((ctx = await fresh()))
      if ((await hasSession(ctx.tmuxSession)) || (await startDetached(ctx, watchdogCommand)) || (await hasSession(ctx.tmuxSession))) return
      throw new Error(`tmux could not start a session called '${ctx.tmuxSession}' in ${ctx.botDir}`)
    })
  }

  // Join it: switch if already inside tmux, otherwise attach.
  if (process.env.TMUX) {
    return switchClient(ctx.tmuxSession)
  }
  // Nothing to attach to: say what is true instead of failing.
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    process.stdout.write(`${ctx.botName} is started (session '${ctx.tmuxSession}'). There is no terminal here to attach; from one:  seeyourai agent attach ${ctx.botName}\n`)
    return 0
  }
  return attach(ctx.tmuxSession)
}
