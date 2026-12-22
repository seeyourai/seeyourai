// Who may keep a held note: the agent itself, or only the owner. ONE rule, here: the server's keep (quarantine.ts keepOwnHeld)
// decides by it, and every list, count and mail that says "the agent sorts it" carries its answer (`sorts`), so a note only the
// owner can keep is always shown to the owner.

import { CHANGE_LIMITS, type ChangeRecord } from './brain-changes.ts'
import { hiddenCount } from './held-text.ts'
import { isNotePrivate } from './note-rules.ts'

/** Names of the memory index and its topics: a note under one would be read as the index. */
const INDEX_NAME = /^(?:memory|index(?:-.*)?|.*-index)$/i

type Held = Pick<ChangeRecord, 'kind' | 'op' | 'name' | 'agent'> & Partial<Pick<ChangeRecord, 'outside' | 'generalizes' | 'startedBy'>> & { content: string }

/** Why only the owner may keep this held change; null when the agent may, because its own job (or its copy) wrote this short new note. */
export function onlyOwnerKeeps(r: Held): string | null {
  if (r.kind !== 'note' || r.op !== 'add' || r.generalizes) return 'is not a new note'
  if (r.outside !== 'agent') return `came from outside input (${r.outside ?? 'unknown'})`
  if (r.startedBy !== undefined && r.startedBy !== r.agent) return 'is from a job another agent started'
  if (INDEX_NAME.test(r.name)) return 'has the name of a memory index'
  if (Buffer.byteLength(r.content) > CHANGE_LIMITS.agentKeepBytes) return 'is over 2 KB'
  if (hiddenCount(r.content)) return 'holds hidden characters'
  // A held note is written without its private mark (brain-changes.ts headOf), so a person decides whether others may read it.
  if (isNotePrivate(r.content)) return 'is marked private, and the mark is not kept'
  return null
}

/** The agent sorts this change itself. */
export const agentSorts = (r: Held & Pick<ChangeRecord, 'state'>): boolean => r.state === 'quarantined' && onlyOwnerKeeps(r) === null
