// The Maintainer's door for routes that put a line in an agent's thread or type into its session:
// never a person's device or another computer, and never a Chat-only device (its allow list restarts
// and updates without asking). Shared by the chat, canvas and send-command routes.

import { scopeBelow } from '../lib/access/scope-policy.ts'
import { isMaintainerBot } from '../lib/bot/maintainer-store.ts'
import { no, type RouteCtx } from './route-kit.ts'

export const MAINTAINER_NEEDS_SCOPE = "a Chat-only device can read the Maintainer's chat but not talk to it: it can restart and update this computer, which needs a device with No Terminal access or more"
export const MAINTAINER_ONLY_OWNER = "this is a computer's Maintainer: only its owner talks to it, on that computer's own dashboard"

/** A refusal when `ctx` may not write to this agent as the Maintainer, or null (also null for any other agent). */
export function maintainerWriteGate(home: string, bot: string, ctx: RouteCtx): Response | null {
  if (!isMaintainerBot(home, bot)) return null
  if (ctx.scope === 'member' || ctx.person || ctx.via === 'host') return no(MAINTAINER_ONLY_OWNER, 403)
  if (ctx.scope && scopeBelow(ctx.scope, 'no-terminal')) return no(MAINTAINER_NEEDS_SCOPE, 403)
  return null
}
