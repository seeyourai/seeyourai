// The passive, every-tick form of the check in mail/ownership.ts; it costs one `ps` and
// one `tmux list-panes`. An orphaned mail server claims mail and delivers it nowhere, while
// every liveness check passes. The server ends itself when reparented, so this should never
// fire.

import { readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { BotContext } from '../agents/index.ts'
import type { Logger } from '../lib/core/log.ts'
import { panePids } from '../lib/system/tmux.ts'
import { hookInboxOf } from '../lib/core/hook-inbox.ts'
import { checkOwnership, type OwnershipResult } from './ownership.ts'
import { ownerOf } from '../owner/index.ts'
import { hasMailChannel } from '../channels/index.ts'

// One alert per hour per bot. A hijacked mailbox is not self-correcting, so
// re-alerting is right — but a per-minute tick must not turn a real problem into
// noise the operator learns to swallow.
const ALERT_COOLDOWN_MS = 60 * 60_000
// The same for the log line: a verdict that does not change is written when it starts and
// then once an hour, not every minute (a down reader once filled the tick log).
const LOG_EVERY_MS = 60 * 60_000

const stampPath = (ctx: BotContext) => join(ctx.stateDir, 'mail-ownership-alert')
const loggedPath = (ctx: BotContext) => join(ctx.stateDir, 'mail-ownership-logged')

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

/** What makes two verdicts the same line: the verdict and the reader it names, not the detail
 *  (it carries a heartbeat age, which changes every minute). */
export const logKey = (r: Pick<OwnershipResult, 'verdict' | 'pid'>) => `${r.verdict} ${r.pid ?? '-'}`

/** The tick log is every bot's: the line names its bot. */
export const logLine = (r: Pick<OwnershipResult, 'bot' | 'verdict' | 'detail'>) => `mail ownership: ${r.bot}: ${r.verdict} — ${r.detail}`

/** Pure: log this verdict now? When it is new, or the same one an hour on. */
export function shouldLog(key: string, last: { key: string; at: number } | null, now: number, everyMs = LOG_EVERY_MS): boolean {
  return !last || last.key !== key || now - last.at >= everyMs
}

async function lastLogged(ctx: BotContext): Promise<{ key: string; at: number } | null> {
  try {
    const l = JSON.parse(await readFile(loggedPath(ctx), 'utf8'))
    return typeof l?.key === 'string' && typeof l?.at === 'number' ? l : null
  } catch {
    return null
  }
}

/** Only `foreign` alerts: a bot that is down, restarting or unreadable must not wake anyone.
 *  Best-effort: it must never break the tick. */
export async function mailOwnershipCheck(ctx: BotContext, log: Logger, now = Date.now()): Promise<string> {
  // A bot with no mail channel (web only, say) has no reader to check: every tick would say
  // `no-presence` about a mailbox nothing was ever meant to read.
  if (!hasMailChannel(ctx.botCmd, ctx.botDir)) return 'no-mail'
  const pids = await panePids(ctx.tmuxSession)
  // No session = nothing to own. Stay quiet rather than reporting a stopped bot
  // as a mail fault.
  if (pids.length === 0) return 'no-session'

  // The bot's own mail dir (its .env may set BOT_MAIL_DIR): the one its mail server writes presence to.
  // A tool without channel notifications (Codex) runs its mail server wherever the tool starts
  // it (Codex: its shared app-server daemon, not the pane); it is the agent's when it hands
  // mail to this agent's inbox.
  const r = await checkOwnership(ctx.botMailDir, ctx.botName, pids, { hookInbox: hookInboxOf(ctx.childEnv) })
  if (r.verdict === 'owned') {
    await rm(loggedPath(ctx), { force: true }).catch(() => {}) // the next fault is logged at once
    return r.verdict
  }

  const key = logKey(r)
  if (shouldLog(key, await lastLogged(ctx), now)) {
    await log(logLine(r))
    await writeFile(loggedPath(ctx), `${JSON.stringify({ key, at: now })}\n`).catch(() => {})
  }
  if (shouldAlert(r.verdict, await lastAlertAt(ctx), now)) {
    await ownerOf(ctx).tell(
      `🔴 ${ctx.botName}: mailbox HIJACKED. ${r.detail} Inbound agent-to-agent mail is being silently destroyed until that process is killed.`,
    ).catch(() => {})
    await writeFile(stampPath(ctx), `${now}\n`).catch(() => {})
  }
  return r.verdict
}
