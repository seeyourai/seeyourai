// The passive, every-tick form of the check in lib/channels/mail-ownership.ts; it costs one `ps` and
// one `tmux list-panes`. An orphaned mail server claims mail and delivers it nowhere, while
// every liveness check passes. The server ends itself when reparented, so this should never
// fire.

import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { BotContext } from '../lib/bot/config.ts'
import type { Logger } from '../lib/core/log.ts'
import { panePids } from '../lib/system/tmux.ts'
import { checkOwnership } from '../lib/channels/mail-ownership.ts'
import { notify } from './notify.ts'

// One alert per hour per bot. A hijacked mailbox is not self-correcting, so
// re-alerting is right — but a per-minute tick must not turn a real problem into
// noise the operator learns to swallow.
const ALERT_COOLDOWN_MS = 60 * 60_000

const stampPath = (ctx: BotContext) => join(ctx.stateDir, 'mail-ownership-alert')

async function lastAlertAt(ctx: BotContext): Promise<number> {
  try {
    return Number((await readFile(stampPath(ctx), 'utf8')).trim()) || 0
  } catch {
    return 0
  }
}

/** Pure: should we alert now? Split out so the cooldown is testable. */
export function shouldAlert(verdict: string, lastAt: number, now: number, cooldownMs = ALERT_COOLDOWN_MS): boolean {
  if (verdict !== 'foreign') return false
  return now - lastAt >= cooldownMs
}

/** Only `foreign` alerts: a bot that is down, restarting or unreadable must not wake anyone.
 *  Best-effort: it must never break the tick. */
export async function mailOwnershipCheck(ctx: BotContext, log: Logger, now = Date.now()): Promise<string> {
  const mailDir = process.env.BOT_MAIL_DIR || join(ctx.seeyouraiHome, 'mail')
  const pids = await panePids(ctx.tmuxSession)
  // No session = nothing to own. Stay quiet rather than reporting a stopped bot
  // as a mail fault.
  if (pids.length === 0) return 'no-session'

  const r = await checkOwnership(mailDir, ctx.botName, pids)
  if (r.verdict === 'owned') return r.verdict

  await log(`mail ownership: ${r.verdict} — ${r.detail}`)
  if (shouldAlert(r.verdict, await lastAlertAt(ctx), now)) {
    await notify(
      ctx,
      `🔴 ${ctx.botName}: mailbox HIJACKED. ${r.detail} Inbound bot-to-bot mail is being silently destroyed until that process is killed.`,
    ).catch(() => {})
    await writeFile(stampPath(ctx), `${now}\n`).catch(() => {})
  }
  return r.verdict
}
