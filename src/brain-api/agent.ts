// Which agent a call is about, and whether this caller may use its brain. Never a guess.

import { readDeclared, botsDirOf } from '../lib/core/declared.ts'
import { resolveBot, readBotNames } from '../agents/names.ts'
import { callerRefusal, linkAgent, linkedAgent, BrainLinkError, type LinkAgent } from '../link/brain-link.ts'
import { BOT_ID_KEY, BOT_ID_RE } from '../agents/keys.ts'
import type { EnvRecord } from '../lib/core/env-file.ts'
import { Fail, type Args, type Caller } from './types.ts'

const agentIdOf = (raw: EnvRecord): string | null => { const id = (raw[BOT_ID_KEY] ?? '').trim(); return BOT_ID_RE.test(id) ? id : null }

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

/** What the access rules judge: a session the daemon VERIFIED is that agent (the locked-down check reads BOT_NAME); a request never sets it. */
export const rulesEnv = (c: Caller): Caller['env'] => (c.session ? { ...c.env, BOT_NAME: c.session } : c.env)

/**
 * The agent, once this caller may use its brain: a job or a clone is refused as the brain link refuses it (a narrowing claim
 * wins over everything, a valid session token included); the agent itself (BOT_NAME in its own process, or a session the daemon
 * VERIFIED by its token) needs no link for its own brain; anyone else, and anyone reading ANOTHER agent's brain, needs the link its
 * owner turned on (link/brain-link.ts linkedAgent). A locked-down agent is refused as callerRefusal refuses it.
 */
export async function agentFor(args: Args, c: Caller): Promise<LinkAgent> {
  const name = await whichAgent(args, c)
  const env = rulesEnv(c)
  const refusedNext = 'a job or a clone uses its own package, and an agent reads only its own brain unless its owner linked the other'
  try {
    if (env.BOT_NAME && env.BOT_NAME === name) {
      const why = await callerRefusal(env, c.home)
      if (why) throw new BrainLinkError(`refused: ${why}`)
      return await linkAgent(c.home, name)
    }
    return await linkedAgent(c.home, name, env, agentIdOf)
  } catch (e) {
    if (e instanceof BrainLinkError) {
      const narrowed = !!(c.env.SEEYOURAI_JOB || c.env.SEEYOURAI_INSTANCE || c.env.BOT_RESTRICTED === '1')
      // No verified session and not narrowed: this may be the agent's own session with no (or a gone) token.
      const next = !c.session && !narrowed && !c.env.BOT_NAME
        ? `if this is ${name}'s own session, it started before session tokens existed or its token is gone: restart the agent (seeyourai agent restart ${name}). Otherwise only the agent itself, or a tool its owner linked, may use its brain`
        : refusedNext
      throw new Fail('refused', e.message, next)
    }
    throw e
  }
}

/** True when the caller is the agent itself. */
export const isSelf = (a: LinkAgent, c: Caller): boolean => (!!c.env.BOT_NAME && c.env.BOT_NAME === a.name) || c.session === a.name
