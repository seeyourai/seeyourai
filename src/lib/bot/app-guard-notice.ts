// Tell the agent (and, only if the owner turned it on, the owner) that the read guard stopped it
// (lib/bot/app-guard.ts), at most once per agent per day. The notice goes to the agent itself as
// mail, so it learns what to do instead; the Activity feed shows the mail and the guard's log line.
// The owner's phone is not pinged by default (a blocked read is the guard working, not an alarm);
// GUARD_OWNER_NOTICES=1 in the agent's env turns the operator notification back on.
// The throttle stamp lives in the agent's own state folder. Pure of the clock and the senders.
// The same pattern tells the agent when the guard refused a call because the disk did not answer
// (a drive that stalled, often macOS holding the open for a permission question), so it tells the owner.

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export const GUARD_NOTICE_FILE = 'app-guard-notice'
export const SLOW_DISK_NOTICE_FILE = 'app-guard-slow-disk-notice'
export const GUARD_NOTICE_COOLDOWN_MS = 24 * 3600_000
/** The env setting that also sends the notice to the owner. Default off. */
export const GUARD_OWNER_NOTICES_KEY = 'GUARD_OWNER_NOTICES'

export interface GuardNoticeDeps {
  stateDir: string
  now: () => number
  /** To the agent itself (its own mail). */
  sendAgent: (message: string) => Promise<boolean>
  /** To the owner (operator notification path). Only used when `ownerNotices` is true. */
  sendOwner?: (message: string) => Promise<boolean>
  /** Also tell the owner. Default false. */
  ownerNotices?: boolean
}

/** Is the owner-notice setting on in this agent's env? */
export function guardOwnerNoticesOn(raw: Readonly<Record<string, string | undefined>>): boolean {
  return /^(1|true|yes|on)$/i.test((raw[GUARD_OWNER_NOTICES_KEY] ?? '').trim())
}

const shorten = (target: string) => target.replace(/\s+/g, ' ').trim().slice(0, 80)

/** For the owner. */
export function guardNoticeText(bot: string, target: string): string {
  return `${bot || 'An agent'} tried to read another app's folder (or walk the home folder); seeyourai blocked it: ${shorten(target)}`
}

/** For the agent: what happened and what to do instead. */
export function guardAgentText(target: string): string {
  return `seeyourai's read guard blocked a command of yours: ${shorten(target)}. It reaches another app's data or walks the home folder, which makes macOS ask the owner for access. A one-level look is fine (\`ls ~\`, \`find ~ -maxdepth 1\`); to size things, name the folders (\`du -sh ~/Library/Caches/<name>\`).`
}

/** For the agent, when the disk did not answer: what happened, and that the owner should hear it. */
export function slowDiskAgentText(path: string, target: string): string {
  return `seeyourai's safety check could not look up ${shorten(path)}: the disk did not answer within a few seconds, so it refused your command (${shorten(target)}). macOS may be showing the owner a permission question for that drive, unseen if the screen is locked. Tell the owner in chat, then try again.`
}

/** For the owner (only when GUARD_OWNER_NOTICES is on). */
export function slowDiskOwnerText(bot: string, path: string): string {
  return `${bot || 'An agent'} was refused a command because the disk did not answer for ${shorten(path)}. macOS may be asking for permission to that drive.`
}

/** Run `send` unless the stamp says it ran in the last day. Stamp first: a failing sender must not turn every
 * blocked call into another attempt. */
async function onceADay(file: string, d: GuardNoticeDeps, send: () => Promise<boolean>): Promise<boolean> {
  const stamp = join(d.stateDir, file)
  const last = Number((await readFile(stamp, 'utf8').catch(() => '')).trim())
  if (Number.isFinite(last) && last > 0 && d.now() - last < GUARD_NOTICE_COOLDOWN_MS) return false
  await mkdir(d.stateDir, { recursive: true })
  await writeFile(stamp, `${d.now()}\n`)
  return send()
}

/** Send the notice unless one went out for this agent in the last day. Returns true when the agent was told. */
export async function noticeGuardBlock(bot: string, target: string, d: GuardNoticeDeps): Promise<boolean> {
  return onceADay(GUARD_NOTICE_FILE, d, async () => {
    if (d.ownerNotices && d.sendOwner) await d.sendOwner(guardNoticeText(bot, target)).catch(() => false)
    return d.sendAgent(guardAgentText(target))
  })
}

/** The disk did not answer: tell the agent (so it tells the owner), at most once per agent per day, on its own stamp. */
export async function noticeSlowDisk(bot: string, path: string, target: string, d: GuardNoticeDeps): Promise<boolean> {
  return onceADay(SLOW_DISK_NOTICE_FILE, d, async () => {
    if (d.ownerNotices && d.sendOwner) await d.sendOwner(slowDiskOwnerText(bot, path)).catch(() => false)
    return d.sendAgent(slowDiskAgentText(path, target))
  })
}
