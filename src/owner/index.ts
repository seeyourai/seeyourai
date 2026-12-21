// Telling the owner something. Every piece that has news for the owner uses this file, and only this file
// (tests/layers.test.ts); how it travels (the owner's own command, or Telegram) is decided inside.
//
//   await ownerOf(agent).tell('helperbot: the channel recovered.')          as one agent
//   await ownerHere(home, code).tell('A worker wants to join.')             as this computer, through any agent that can
//   await ownerHere(home, code).alert('The clock stopped.', { dedupKey })   the same, at most once in a while
//
// Where it goes is configuration, never something a message said, and no agent has to be running: it must work when the
// agent is the broken thing. ./fake.ts is the same in memory, for tests.

import type { BotContext } from '../agents/index.ts'
import { type AlertDeps, opsAlert, resolveAlertContext } from './alert.ts'
import { notify, resolveNotify } from './channel.ts'

export interface Owner {
  /** Sends the owner one message. True when it was handed over. Never throws for a channel that fails: that is false, and logged. */
  tell(text: string): Promise<boolean>
  /** Is there a way to reach the owner from here? */
  reachable(): boolean
}

/** The owner, spoken to as this agent: its own channel, else that of an agent on this computer that has one. */
export function ownerOf(agent: BotContext): Owner {
  return {
    tell: text => notify(agent, text),
    reachable: () => ['telegram', 'external'].includes(resolveNotify(agent).kind),
  }
}

export interface AlertOptions extends AlertDeps {
  /** What the alert is about: two with the same key within the cooldown are one. */
  dedupKey: string
  /** Default 30 minutes; 0 = always send. */
  cooldownMs?: number
}

export interface OwnerHere {
  /** Sends the owner one message through the first agent here with a channel. Null when none has one. */
  tell(text: string): Promise<boolean | null>
  /** The same, held back when the same thing was said within the cooldown. True when it was sent. Never throws. */
  alert(text: string, o: AlertOptions): Promise<boolean>
  /** The first agent here with a channel that `accept` agrees to, for a caller that has to know who speaks. */
  speaker(accept?: (agent: BotContext) => boolean): Promise<BotContext | null>
}

/** The owner, spoken to as this computer. `code` is the folder seeyourai runs from. */
export function ownerHere(home: string, code: string): OwnerHere {
  const speaker = (accept?: (agent: BotContext) => boolean) => resolveAlertContext(home, code, accept)
  return {
    speaker,
    async tell(text) {
      const agent = await speaker()
      return agent ? notify(agent, text) : null
    },
    alert: (text, o) => opsAlert(home, code, text, o),
  }
}

export type { AlertDeps } from './alert.ts'
export { sendTelegram } from './channel.ts'
export { alertChannelOf, ownerAlertSender, ownerNoticeSender, ownerReach } from './devices.ts'
