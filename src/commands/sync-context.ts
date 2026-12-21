import type { SyncNotice, SyncRun } from '../brain/sync.ts'
import type { BotContext } from '../agents/index.ts'
import { shortHostName } from '../lib/system/system-info.ts'
import { ownerOf } from '../owner/index.ts'
import { operatorIdentity } from '../lib/core/operator.ts'

/** How the brain's sync tells the owner something: notify(), with this computer's name. */
export function syncNotice(ctx: BotContext): SyncNotice {
  return { notify: message => ownerOf(ctx).tell(message), hostName: shortHostName, identity: operatorIdentity }
}

/** An agent's context for the brain's sync (brain/sync.ts), with the owner's notices on. */
export function syncContext(ctx: BotContext): BotContext & SyncRun {
  return { ...ctx, notice: syncNotice(ctx) }
}
