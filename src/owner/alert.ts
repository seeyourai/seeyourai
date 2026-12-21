// One message to the owner about this computer rather than one agent: a clock that stopped, a schedule that failed. It goes
// through the first declared agent with a working channel, and the same thing is not said twice within the cooldown. A failure
// that reports itself where nobody looks (the local mail spool) is the same as silence.

import { join } from 'node:path'
import { type BotContext, resolveBotContext } from '../agents/index.ts'
import { machineWatchdogDir } from '../lib/core/clock-stamp.ts'
import { botsDirOf, declaredFiles } from '../lib/core/declared.ts'
import type { Logger } from '../lib/core/log.ts'
import { throttled } from '../lib/core/throttle.ts'
import { notify } from './channel.ts'

// Default: alert at most once per 30 min for a sustained failure (a persistent
// per-minute tick failure must not become a per-minute Telegram flood).
const FAILURE_COOLDOWN_MS = 30 * 60_000

// Find a bot whose notify channel is configured, so a machine-level alert has
// somewhere to land. Mirrors tickAll's `*.env` filter (so `*.env.pre-ts-cutover`
// backups are ignored) and its skip-malformed tolerance. `accept` lets a caller
// narrow the pick further (auth-health-check skips the broken bot itself and any
// bot whose channel would still drop the message).
export async function resolveAlertContext(
  seeyouraiHome: string,
  selfHarnessDir: string,
  accept: (ctx: BotContext) => boolean = () => true,
): Promise<BotContext | null> {
  const files = await declaredFiles(botsDirOf(seeyouraiHome), { sort: true })
  if (files === null) return null
  for (const { name, envPath } of files) {
    try {
      const ctx = await resolveBotContext({
        selfHarnessDir,
        botEnvPath: envPath,
        botNameOverride: name,
      })
      if (ctx.notifyCmd && accept(ctx)) return ctx
    } catch {
      // malformed env — skip, keep looking for a reachable channel.
    }
  }
  return null
}

export interface AlertDeps {
  log?: Logger
  // Injectable for tests; defaults to the real notify() + channel resolution.
  send?: (message: string) => Promise<boolean>
}

// Send a deduped machine-level alert. Returns true if an alert was actually
// dispatched (not throttled and a channel existed). Never throws — an alert
// path that itself explodes must not take the tick down with it.
export async function opsAlert(
  seeyouraiHome: string,
  selfHarnessDir: string,
  message: string,
  opts: { dedupKey: string; cooldownMs?: number } & AlertDeps,
): Promise<boolean> {
  try {
    const marker = join(machineWatchdogDir(seeyouraiHome), `alert_${opts.dedupKey}`)
    if (opts.cooldownMs !== 0 && (await throttled(marker, opts.cooldownMs ?? FAILURE_COOLDOWN_MS))) return false

    const send =
      opts.send ??
      (async (msg: string) => {
        const ctx = await resolveAlertContext(seeyouraiHome, selfHarnessDir)
        if (!ctx) return false
        await notify(ctx, msg)
        return true
      })

    const sent = await send(message)
    await opts.log?.(sent ? `ops-alert sent: ${message}` : `ops-alert (no channel): ${message}`)
    return sent
  } catch (err) {
    await opts.log?.(`ops-alert error: ${err instanceof Error ? err.message : String(err)}`)
    return false
  }
}
