import type { SyncNotice, SyncRun } from '../brain/sync.ts'
import type { BotContext } from '../agents/index.ts'
import { shortHostName } from '../lib/system/system-info.ts'
import { ownerOf } from '../owner/index.ts'
import { mailAt } from '../mail/index.ts'
import { maintainerOf } from '../host/index.ts'
import { operatorIdentity } from '../lib/core/operator.ts'

/** How the brain's sync tells the owner something, notify() with this computer's name; and by mail the agent itself, or this computer's Steward. */
export function syncNotice(ctx: BotContext): SyncNotice {
  const mail = async (to: string, subject: string, message: string): Promise<boolean> => {
    await mailAt(ctx.seeyouraiHome).tellAgent(to, message, { from: 'seeyourai', subject })
    return true
  }
  return {
    notify: message => ownerOf(ctx).tell(message), hostName: shortHostName, identity: operatorIdentity,
    // A locked-down agent (a child's, say) is not asked to tidy files.
    tellAgent: async (subject, message) => !ctx.restricted && mail(ctx.botName, subject, message),
    tellSteward: async (subject, message) => {
      const steward = maintainerOf(ctx.seeyouraiHome)?.name
      return steward !== undefined && steward !== ctx.botName && mail(steward, subject, message)
    },
  }
}

/** An agent's context for the brain's sync (brain/sync.ts), with the owner's notices on. */
export function syncContext(ctx: BotContext): BotContext & SyncRun {
  return { ...ctx, notice: syncNotice(ctx) }
}
