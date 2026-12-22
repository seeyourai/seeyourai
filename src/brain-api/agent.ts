// Which agent a call is about, and whether this caller may use its brain. Never a guess.

import { readDeclared, botsDirOf } from '../lib/core/declared.ts'
import { resolveBot, readBotNames } from '../agents/names.ts'
import { callerRefusal, linkAgent, linkedAgent, BrainLinkError, type LinkAgent } from '../link/brain-link.ts'
import { BOT_ID_KEY, BOT_ID_RE } from '../agents/keys.ts'
import type { EnvRecord } from '../lib/core/env-file.ts'
import { Fail, type Args, type Caller } from './types.ts'

/** The agent's lasting ID as its declaration says it; null when it has none. */
export const agentIdOf = (raw: EnvRecord): string | null => { const id = (raw[BOT_ID_KEY] ?? '').trim(); return BOT_ID_RE.test(id) ? id : null }

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')

/** The declared agents' names, for an error that says what to choose from. */
async function declaredNames(home: string): Promise<string[]> {
  return ((await readDeclared(botsDirOf(home), { sort: true, unreadable: 'skip' })) ?? []).map(d => d.name)
}

/**
 * The agent a call means: the `agent` argument (a name or an ID), else the agent this process is (BOT_NAME), else the error
 * `which_agent`, which lists the declared agents.
 */
export async function whichAgent(args: Args, c: Caller): Promise<string> {
  const ref = str(args.agent) || str(c.env.BOT_NAME)
  if (!ref) {
    const names = await declaredNames(c.home)
    throw new Fail('which_agent', `no agent given, and this is not an agent's own session. Agents here: ${names.length ? names.join(', ') : '(none declared)'}`, 'pass the agent (a name or an ID), for example --agent NAME')
  }
  const hit = resolveBot(c.home, ref, readBotNames(c.home))
  if (!hit) {
    const names = await declaredNames(c.home)
    throw new Fail('no_agent', `no agent '${ref.slice(0, 64)}' on this computer. Agents here: ${names.length ? names.join(', ') : '(none declared)'}`, 'pick one of the names above')
  }
  return hit.name
}

/**
 * The agent, once this caller may use its brain: a job or a clone is refused as the brain link refuses it; the agent itself
 * (BOT_NAME) needs no link; anyone else needs the link its owner turned on (link/brain-link.ts linkedAgent).
 */
export async function agentFor(args: Args, c: Caller): Promise<LinkAgent> {
  const name = await whichAgent(args, c)
  try {
    if (c.env.BOT_NAME && c.env.BOT_NAME === name) {
      const why = await callerRefusal(c.env, c.home)
      if (why) throw new BrainLinkError(`refused: ${why}`)
      return await linkAgent(c.home, name)
    }
    return await linkedAgent(c.home, name, c.env, agentIdOf)
  } catch (e) {
    if (e instanceof BrainLinkError) throw new Fail('refused', e.message, 'only the agent itself, or a tool its owner linked, may use its brain; a job or a clone uses its own package')
    throw e
  }
}

/** True when the caller is the agent itself. */
export const isSelf = (a: LinkAgent, c: Caller): boolean => !!c.env.BOT_NAME && c.env.BOT_NAME === a.name
