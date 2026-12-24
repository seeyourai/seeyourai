// The owner's view of their agents' brains: explore, search with reasons, open a note and its story, answer proposals, and change
// a note. Plain records in and out, no file path in any answer and no throw for a caller's mistake, so a screen can use it
// from here today and from another server later.
//
//   const view = brainView({ home, agents, cache, decide, tell })  cache: one ViewCache per server
//   await view.search({ words: 'deploy port' })                    { ok: true, result: { items: [{ id, why, excerpt, ... }] } }
//   await view.edit({ agent: 'helperbot', id: 'deploy-steps', text, version })
//
// It is for the OWNER: it shows notes marked private. So it is not one of the brain functions (../functions.ts): the CLI, the MCP
// tools and the brain socket are made from those and never have it. routes.ts is the only caller, behind the owner's sign-in.

import { Fail } from '../types.ts'
import { edit, forget, markOutdated, undo } from './changes.ts'
import type { ReadCtx, ViewCache } from './common.ts'
import type { ViewAgent } from './notes.ts'
import { answer, askChanges, isAnswerUndo, proposals, takeBack, type Decide, type Tell } from './proposals.ts'
import { history, map, note, overview, search } from './read.ts'
import type { ViewError, ViewOutcome } from './types.ts'

export { ViewCache } from './common.ts'
export type { ViewAgent } from './notes.ts'
export type { Decide, Tell, Verb } from './proposals.ts'
export type * from './types.ts'

export interface BrainViewOpts {
  home: string
  /** The agents this reader may open, and no other. */
  agents: readonly ViewAgent[]
  cache: ViewCache
  /** The change queue's own accept and decline. */
  decide: Decide
  /** Sends the owner's words to an agent's web chat. */
  tell: Tell
  now?: number
}

const CODES: readonly string[] = ['bad_args', 'no_agent', 'not_found', 'conflict', 'rejected']

export function brainView(o: BrainViewOpts) {
  const c = (): ReadCtx => ({ home: o.home, agents: o.agents, cache: o.cache, now: o.now ?? Date.now() })
  /** A failure is a value; what an unexpected one says is not repeated, it may hold a path. */
  const say = <Q, T>(fn: (c: ReadCtx, q: Q) => Promise<T>) => async (q: Q): Promise<ViewOutcome<T>> => {
    try { return { ok: true, result: await fn(c(), q) } } catch (e) {
      if (e instanceof Fail) return { ok: false, error: { code: (CODES.includes(e.code) ? e.code : 'failed') as ViewError['code'], message: e.message, next: e.next } }
      // The log gets the code alone (EACCES): the words around it name the note.
      const code = String((e as { code?: unknown } | null)?.code ?? '')
      console.error(`brain view: failed (${/^[A-Z][A-Z0-9_]{1,40}$/.test(code) ? code : 'no code'})`)
      return { ok: false, error: { code: 'failed', message: 'that did not work', next: 'try again; the dashboard\'s log says why' } }
    }
  }
  return {
    overview: say((x, _q: void) => overview(x)), map: say(map), search: say(search), note: say(note), history: say(history), proposals: say(proposals),
    answer: say((x, q: Parameters<typeof answer>[1]) => answer(x, q, o.decide)),
    ask: say((x, q: Parameters<typeof askChanges>[1]) => askChanges(x, q, o.tell)),
    edit: say(edit), markOutdated: say(markOutdated), forget: say(forget),
    undo: say((x, q: { agent: string; undo: string }) => (isAnswerUndo(q.undo) ? takeBack(x, q, o.decide) : undo(x, q))),
  }
}
export type BrainView = ReturnType<typeof brainView>
