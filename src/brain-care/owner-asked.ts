// Did the OWNER ask this agent for that? Two facts that what an agent does on its owner's words rests on, in one place: the
// agent is the owner's alone, and the words are in a message of the owner to it (owner-words.ts). Used for a rule the agent
// takes from those words (learn-owner.ts) and for how many jobs a computer runs at once (workers/slots-ask.ts).

import { authDir, loadAuth, personAgentNamesNow } from '../access/index.ts'
import type { BotContext } from '../agents/index.ts'
import { maskSecrets } from '../lib/core/mask-secrets.ts'
import { findOwnerWords, type OwnerChats } from './owner-words.ts'

export interface OwnerAgent { home: string; agent: string; agentDir: string; /** For tests: where Claude Code keeps its records. */ projectsRoot?: string }

/** Why this agent is not the owner's alone: locked down, on another person's list, or that cannot be told. Null: it is. */
export async function notOwnersAlone(o: { home: string; agent: string }, ctx: BotContext): Promise<'locked' | 'shared' | 'unknown' | null> {
  if (ctx.restricted) return 'locked'
  const auth = await loadAuth(authDir(o.home))
  if (auth.damaged) return 'unknown'
  return Object.values(auth.people ?? {}).some(p => p.role !== 'owner' && personAgentNamesNow(p, o.home).includes(o.agent)) ? 'shared' : null
}

export const ownerChatsOf = (o: OwnerAgent, ctx: BotContext, now: number): OwnerChats => ({
  home: o.home, agent: o.agent, agentDir: o.agentDir, telegramStateDir: ctx.telegramStateDir, now,
  ...(ctx.raw.TELEGRAM_CHAT_ID ? { ownerChat: ctx.raw.TELEGRAM_CHAT_ID } : {}), ...(o.projectsRoot ? { projectsRoot: o.projectsRoot } : {}),
})

export type Asked =
  /** `said`: the words the agent named, secrets masked. */
  | { ok: true; said: string }
  | { ok: false; why: 'locked' | 'shared' | 'unknown' | 'words' }

/**
 * The agent is the owner's alone and `named` is in a message the owner typed to it in the last `withinMs`. What
 * findOwnerWords already bounds: the words are three or more and at most 500 characters; the message is in THIS agent's web
 * threads (not a clone's) or the owner's private Telegram chat, shown to be the owner's by the server or the channel (never
 * mail, a job, a group, another person or another agent); it was not edited, deleted, forwarded, quoted or pasted; and every
 * message after it is the owner's own too, at most 20. It looks back 7 days; `withinMs` makes that shorter.
 */
export async function askedByOwner(o: OwnerAgent, ctx: BotContext, named: string, now: number, withinMs: number): Promise<Asked> {
  const closed = await notOwnersAlone(o, ctx)
  if (closed) return { ok: false, why: closed }
  const found = findOwnerWords(ownerChatsOf(o, ctx, now), named)
  return found.ok && found.message.at >= now - withinMs ? { ok: true, said: maskSecrets(found.said) } : { ok: false, why: 'words' }
}
