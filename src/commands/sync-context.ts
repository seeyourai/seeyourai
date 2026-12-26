import type { SyncNotice, SyncRun } from '../brain/sync.ts'
import type { BotContext } from '../agents/index.ts'
import { shortHostName } from '../lib/system/system-info.ts'
import { ownerOf } from '../owner/index.ts'
import { mailAt } from '../mail/index.ts'
import { maintainerOf } from '../host/index.ts'
import { raiseWithSteward } from '../host/raise.ts'
import { heldTitle } from '../brain/held-told.ts'
import { isDisabled } from '../agents/index.ts'
import { operatorIdentity } from '../lib/core/operator.ts'

/** How the brain's sync tells the owner something, notify() with this computer's name; the agent itself, by mail; and this computer's Steward, by a card. */
export function syncNotice(ctx: BotContext): SyncNotice {
  const home = ctx.seeyouraiHome
  return {
    notify: message => ownerOf(ctx).tell(message), hostName: shortHostName, identity: operatorIdentity,
    tellAgent: async (subject, message) => {
      // A locked-down agent (a child's, say) is not asked to tidy files, and one that is switched off cannot.
      if (ctx.restricted || isDisabled(ctx.raw)) return false
      // The Steward has no mail: its own card is how it hears.
      if (maintainerOf(home)?.name === ctx.botName) {
        return raiseWithSteward(home, { agent: ctx.botName, title: heldTitle(ctx.botName), what: message, todo: 'These are your own brain\'s files: move them to your data folder.' })
      }
      await mailAt(home).tellAgent(ctx.botName, message, { from: 'seeyourai', subject })
      return true
    },
    tellSteward: trouble => raiseWithSteward(home, { agent: ctx.botName, ...trouble }),
  }
}

/** An agent's context for the brain's sync (brain/sync.ts), with the owner's notices on. */
export function syncContext(ctx: BotContext): BotContext & SyncRun {
  return { ...ctx, notice: syncNotice(ctx) }
}
