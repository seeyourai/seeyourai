// A running job or a clone looks something up in the brain of the agent it works for: the job tools `find` and `read`
// (workers/brain-lookup.ts). Whether it may look at all was decided before this, from its record on this computer, and so was
// the agent: no call names one. What may be shown is the answer of find and read themselves (functions.ts), nothing added.

import { linkAgent, restricted, type LinkAgent } from '../link/brain-link.ts'
import { agentIdOf } from './agent.ts'
import { findIn, readIn } from './functions.ts'
import { Fail } from './types.ts'

/** `since` (ms): only what changed from then on; asked by this computer before a job lands, never by the job. */
export type BrainLookupCall = { tool: 'find'; kind: 'note' | 'rule'; words: string; since?: number } | { tool: 'read'; kind: 'note' | 'rule'; id: string }

export interface FoundLine { id: string; line: string; age?: string; changed?: string }

export type BrainLookupAnswer =
  | { ok: true; items: FoundLine[]; more: boolean }
  | { ok: true; id: string; text: string; cut: boolean; age?: string; changed?: string }
  | { ok: false; error: string; status: number }

/** The agent a job or clone was made for, from its record: its name, and its lasting ID when it had one then. */
export interface LookupAgent { name: string; id: string | undefined }

/**
 * The agent, unless it is gone from this computer or locked down (nobody else may read such an agent's brain). By its declared
 * name only: a username, or an ID, may be another agent's by now. One made again under that name has another ID, and is not it.
 */
async function brainOf(home: string, agent: LookupAgent): Promise<LinkAgent | null> {
  const a = await linkAgent(home, agent.name).catch(() => null)
  if (!a || restricted(a)) return null
  return agent.id && agent.id !== agentIdOf(a.raw) ? null : a
}

/** One look-up in `agent`'s brain. Throws when the brain itself could not be read, which is never the same as finding nothing. */
export async function lookUpIn(home: string, agent: LookupAgent, call: BrainLookupCall, now = Date.now()): Promise<BrainLookupAnswer> {
  const a = await brainOf(home, agent)
  // Which of these it is, is not said.
  if (!a) return { ok: false, error: 'your agent\'s brain is not open to jobs (it is locked down, or no longer on this computer)', status: 403 }
  try {
    if (call.tool === 'find') {
      const r = await findIn({ kind: call.kind, words: call.words, ...(call.since !== undefined ? { since: new Date(call.since).toISOString() } : {}) }, now, async () => a)
      return { ok: true, items: r.items as unknown as FoundLine[], more: r.next_cursor !== undefined }
    }
    const r = await readIn({ kind: call.kind, id: call.id }, now, async () => a)
    return { ok: true, id: String(r.id), text: String(r.text), cut: r.cut === true, ...(r.age ? { age: String(r.age), changed: String(r.changed) } : {}) }
  } catch (e) {
    if (e instanceof Fail) return { ok: false, error: e.message, status: e.code === 'not_found' ? 404 : 400 }
    throw e
  }
}
