// How an Owner grant is told (lib/access/owner-notice): web push to the OTHER Owner devices, and the
// owner's alert channel, the one the daemon already uses for operator alerts (lib/channels/operator:
// a Telegram message from this computer's own bot, to the owner's own chat). Either may be missing;
// each failure is logged and the other still goes.

import { botsDirOf } from '../lib/bot/bot-roster.ts'
import { resolveOperator, resolveOperatorTransport } from '../lib/channels/operator.ts'
import type { OwnerNoticeSend } from '../lib/access/owner-notice.ts'
import { sendTelegram } from './notify.ts'
import type { PushService } from './push.ts'

export function ownerNoticeSender(o: {
  push: Pick<PushService, 'notifyHandles'>
  seeyouraiHome: string
  botsDir?: string
  log?: (line: string) => void
  /** Injectable so tests send nothing real. */
  telegram?: (token: string, chatId: string, text: string) => Promise<boolean>
}): OwnerNoticeSend {
  const log = o.log ?? (() => {})
  const telegram = o.telegram ?? sendTelegram
  return async n => {
    let reached = false
    try {
      const sent = await o.push.notifyHandles(n.recipients, { title: 'New Owner device', body: n.text, url: '/access' })
      if (sent > 0) reached = true
      log(`owner notice: pushed to ${sent} other Owner device(s)`)
    } catch (e) { log(`owner notice: push failed: ${e instanceof Error ? e.message : String(e)}`) }
    try {
      const to = resolveOperator({}, o.seeyouraiHome)
      const via = resolveOperatorTransport('daemon', undefined, o.botsDir ?? botsDirOf(o.seeyouraiHome), o.seeyouraiHome)
      if (!to.chatId || !via) log(`owner notice: no alert channel set up (${to.problem ?? 'no agent with a Telegram token'})`)
      else {
        const told = await telegram(via.token, to.chatId, n.text)
        if (told) reached = true
        log(`owner notice: alert channel ${told ? 'told' : 'did not answer'}`)
      }
    } catch (e) { log(`owner notice: alert failed: ${e instanceof Error ? e.message : String(e)}`) }
    return reached
  }
}
