// How the owner is told something from this computer (an Owner grant in access/owner-notice, another computer
// gone quiet in computers/quiet-watch): web push to Owner devices that turned notifications on at THIS dashboard, and
// the owner's alert channel, the one the daemon already uses for operator alerts (lib/core/operator: a Telegram
// message from a token-holding agent on this computer, to the owner's own chat). Either may be missing; each failure
// is logged and the other still goes.

import { authDir, loadAuth, ownerHandles, type OwnerNoticeSend } from '../access/index.ts'
import { botsDirOf } from '../lib/core/declared.ts'
import { resolveOperator, resolveOperatorTransport } from '../lib/core/operator.ts'
import { sendTelegram } from './channel.ts'
import type { PushService } from '../notifications/index.ts'

interface TellDeps {
  push: Pick<PushService, 'notifyHandles'>
  seeyouraiHome: string
  botsDir?: string
  log?: (line: string) => void
  /** Injectable so tests send nothing real. */
  telegram?: (token: string, chatId: string, text: string) => Promise<boolean>
}

/** This computer's alert channel: the owner's own chat and a token of an agent here that may write to it, or why there is none. */
export function alertChannelOf(home: string, botsDir = botsDirOf(home)): { chatId: string; token: string } | { problem: string } {
  const to = resolveOperator({}, home)
  const via = resolveOperatorTransport('daemon', undefined, botsDir, home)
  return to.chatId && via ? { chatId: to.chatId, token: via.token } : { problem: to.problem ?? 'no agent with a Telegram token' }
}

/** Tell the owner by push (to `recipients`, session handles) and the alert channel. True when anyone was reached. */
async function tellOwner(o: TellDeps, what: string, n: { title: string; text: string; url: string; recipients: readonly string[] }): Promise<boolean> {
  const log = o.log ?? (() => {})
  const telegram = o.telegram ?? sendTelegram
  let reached = false
  try {
    const sent = await o.push.notifyHandles(n.recipients, { title: n.title, body: n.text, url: n.url })
    if (sent > 0) reached = true
    log(`${what}: pushed to ${sent} ${what === 'owner notice' ? 'other ' : ''}Owner device(s)`)
  } catch (e) { log(`${what}: push failed: ${e instanceof Error ? e.message : String(e)}`) }
  try {
    const channel = alertChannelOf(o.seeyouraiHome, o.botsDir)
    if ('problem' in channel) log(`${what}: no alert channel set up (${channel.problem})`)
    else {
      const told = await telegram(channel.token, channel.chatId, n.text)
      if (told) reached = true
      log(`${what}: alert channel ${told ? 'told' : 'did not answer'}`)
    }
  } catch (e) { log(`${what}: alert failed: ${e instanceof Error ? e.message : String(e)}`) }
  return reached
}

export function ownerNoticeSender(o: TellDeps): OwnerNoticeSend {
  return n => tellOwner(o, 'owner notice', { title: 'New Owner device', text: n.text, url: '/access', recipients: n.recipients })
}

/** Every Owner device of this computer, and the alert channel. `what` names the sender in the log (default: the quiet watch). */
export function ownerAlertSender(o: TellDeps & { title: string; url: string; what?: string }): (text: string) => Promise<boolean> {
  return async text => {
    // No sign-in set up (or unreadable): no Owner devices to push to, and the alert channel still goes.
    const recipients = await loadAuth(authDir(o.seeyouraiHome)).then(a => ownerHandles(a), () => [])
    return tellOwner(o, o.what ?? 'quiet watch', { title: o.title, text, url: o.url, recipients })
  }
}

/** Whether this computer can tell the owner anything: the alert channel, and how many Owner devices take notifications here. */
export interface OwnerReach {
  telegram: boolean
  pushDevices: number
  /** Why the alert channel is not set up, when it is not. */
  problem?: string
}

export async function ownerReach(o: { seeyouraiHome: string; botsDir?: string; push?: Pick<PushService, 'countHandles'> }): Promise<OwnerReach> {
  const to = resolveOperator({}, o.seeyouraiHome)
  const via = resolveOperatorTransport('daemon', undefined, o.botsDir ?? botsDirOf(o.seeyouraiHome), o.seeyouraiHome)
  const telegram = !!to.chatId && !!via
  let pushDevices = 0
  try { pushDevices = o.push?.countHandles(ownerHandles(await loadAuth(authDir(o.seeyouraiHome)))) ?? 0 } catch { pushDevices = 0 }
  return { telegram, pushDevices, ...(telegram ? {} : { problem: to.chatId ? 'no agent here has a Telegram token' : 'no Telegram id for you is set in this computer\'s config (TELEGRAM_ADMIN_CHAT_ID)' }) }
}
