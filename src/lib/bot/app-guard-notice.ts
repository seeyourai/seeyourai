// Tell the owner, at most once per agent per day, that the read guard stopped an agent
// (lib/bot/app-guard.ts). The text goes through the operator notification path (commands/notify.ts),
// which reaches the owner directly; the throttle stamp lives in the agent's own state folder.
// Pure of the clock and the sender: both are passed in.

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export const GUARD_NOTICE_FILE = 'app-guard-notice'
export const GUARD_NOTICE_COOLDOWN_MS = 24 * 3600_000

export interface GuardNoticeDeps {
  stateDir: string
  now: () => number
  send: (message: string) => Promise<boolean>
}

export function guardNoticeText(bot: string, target: string): string {
  const short = target.replace(/\s+/g, ' ').trim().slice(0, 80)
  return `${bot || 'An agent'} tried to read another app's folder (or walk the home folder); seeyourai blocked it: ${short}`
}

/** Send the notice unless one went out for this agent in the last day. Returns true when it was sent. */
export async function noticeGuardBlock(bot: string, target: string, d: GuardNoticeDeps): Promise<boolean> {
  const stamp = join(d.stateDir, GUARD_NOTICE_FILE)
  const last = Number((await readFile(stamp, 'utf8').catch(() => '')).trim())
  if (Number.isFinite(last) && last > 0 && d.now() - last < GUARD_NOTICE_COOLDOWN_MS) return false
  // Stamp first: a failing sender must not turn every blocked call into another attempt.
  await mkdir(d.stateDir, { recursive: true })
  await writeFile(stamp, `${d.now()}\n`)
  return d.send(guardNoticeText(bot, target))
}
