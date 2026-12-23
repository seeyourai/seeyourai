// Who may keep a held note: the agent itself, or only the owner. ONE rule, here: the server's keep (quarantine.ts keepOwnHeld)
// decides by it, and every list, count and mail that says "the agent sorts it" carries its answer (`sorts`), so a note only the
// owner can keep is always shown to the owner.

import { CHANGE_LIMITS, type ChangeRecord } from './brain-changes.ts'
import { hiddenCount } from './held-text.ts'
import { isNotePrivate } from './note-rules.ts'

/** Names of the memory index and its topics: a note under one would be read as the index. */
const INDEX_NAME = /^(?:memory|index(?:-.*)?|.*-index)$/i

type Held = Pick<ChangeRecord, 'kind' | 'op' | 'name' | 'agent'> & Partial<Pick<ChangeRecord, 'outside' | 'generalizes' | 'startedBy' | 'source'>> & { content: string }

/** The label of a note the nightly read took from a stretch that was wholly the agent's own day (dream-extract.ts `ownDayFor`). Anything else it holds is `dream`, the owner's. */
export const OWN_DAY_OUTSIDE = 'dream-own'

/** The names the nightly read gives its notes (dream-extract.ts `noteName`). */
const READ_NAME = /^dream-(?:decision|fact|preference|open)-[0-9a-f]{10}$/

/** Labels only the nightly read gives. A job started with one is refused (workers/job-start.ts): it would pass for the read's own note. */
export const READ_LABELS: readonly string[] = ['dream', OWN_DAY_OUTSIDE]

/** Really from the nightly read: the label alone proves nothing. The read names its notes itself, and a job's `source` is stamped `job:<id>`. */
export const fromOwnDay = (r: Pick<Held, 'name' | 'outside' | 'source'>): boolean => r.outside === OWN_DAY_OUTSIDE && READ_NAME.test(r.name) && /^(?:web|telegram|board):(?!i-)/.test(r.source ?? '')

/** Why only the owner may keep this held change; null when the agent may: its own job (or its copy) wrote this short new note, or the nightly read took it from its own day. */
export function onlyOwnerKeeps(r: Held): string | null {
  if (r.kind !== 'note' || r.op !== 'add' || r.generalizes) return 'is not a new note'
  if (r.outside !== 'agent' && !fromOwnDay(r)) return `came from outside input (${r.outside ?? 'unknown'})`
  if (r.startedBy !== undefined && r.startedBy !== r.agent) return 'is from a job another agent started'
  if (INDEX_NAME.test(r.name)) return 'has the name of a memory index'
  if (Buffer.byteLength(r.content) > CHANGE_LIMITS.agentKeepBytes) return 'is over 2 KB'
  if (hiddenCount(r.content)) return 'holds hidden characters'
  // A held note is written without its private mark (brain-changes.ts headOf), so a person decides whether others may read it.
  if (isNotePrivate(r.content)) return 'is marked private, and the mark is not kept'
  return null
}

/**
 * Within how many days this held change goes by itself (sooner when a newer one needs its place, brain-care/dream-extract.ts givesWay), when nobody has to decide it: a note from the nightly read of other
 * people's words. The owner may still keep it, but it is not asked of them. Null for everything else, which somebody decides.
 */
export const lapsesIn = (r: Pick<ChangeRecord, 'state' | 'kind' | 'op' | 'name' | 'outside' | 'generalizes'>): number | null =>
  r.state === 'quarantined' && r.kind === 'note' && r.op === 'add' && !r.generalizes && r.outside === 'dream' && READ_NAME.test(r.name)
    ? CHANGE_LIMITS.keepQuarantinedMs / 86_400_000 : null

/** How a held change is marked in every list: `sorts` the agent's, `lapses` nobody's (the days until it goes), neither the owner's. */
export const heldMarks = (r: Held & ChangeRecord): { sorts?: true; lapses?: number } => {
  const days = lapsesIn(r)
  return { ...(agentSorts(r) ? { sorts: true as const } : {}), ...(days !== null ? { lapses: days } : {}) }
}

/** The agent sorts this change itself. */
export const agentSorts = (r: Held & Pick<ChangeRecord, 'state'>): boolean => r.state === 'quarantined' && onlyOwnerKeeps(r) === null
