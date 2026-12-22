// Who has no mail: this computer's Steward, and any copy of it (docs/STEWARD.md, "Only you talk to it"). Asked where a letter is put
// in an inbox: mail/store.ts deliverRecord, and the mail channel, which writes to inboxes itself.

import { resolveBot } from '../agents/names.ts'

/** Why mail to `to` is refused, for every sender, or null. */
export function noMailFor(home: string, to: string): string | null {
  const bot = resolveBot(home, to.split('+')[0]!)
  return bot?.maintainer ? `${to} is this computer's Steward, which has no mail: talk to it on this computer's dashboard, or with: seeyourai chat ${bot.name}` : null
}
