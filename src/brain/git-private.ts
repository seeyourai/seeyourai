// Do the brain's git rules keep a note more private than the index that lists it? Two readers ask, each with its own rule: the
// memory index then does not repeat what the note says (brain-changes.ts: keptMorePrivate), and the brain link never shows the
// note to anyone but the agent itself (link/brain-link.ts: morePrivateNotes).
//
// Both: a note git ignores is, and so is one with a filter (git-crypt) the index does not have. A brain encrypted as a whole has
// the same filter on both: its notes are not. They differ when git ignores the index too. It is then never sent, so it may repeat
// anything; but a filter on a note still says "keep this one secret", so the note is still not shown.

import { hasGitAbove, ignoredPaths, pathFilters } from '../lib/core/git.ts'

/** The memory index's rule: may it not repeat what the note says? Paths are relative to the agent's folder. */
export function keptMorePrivate(ignored: ReadonlySet<string>, filters: ReadonlyMap<string, string>, note: string, index: string): boolean {
  if (ignored.has(index)) return false
  if (ignored.has(note)) return true
  return filters.has(note) && filters.get(note) !== filters.get(index)
}

/** The rule for showing a note: an ignored note counts only when the index is not ignored (a brain may ignore its whole memory/), a filter the index lacks always. */
const hiddenNote = (ignored: ReadonlySet<string>, filters: ReadonlyMap<string, string>, note: string, index: string): boolean =>
  (filters.has(note) && filters.get(note) !== filters.get(index)) || (ignored.has(note) && !ignored.has(index))

/** How long git may take to answer before the notes count as private. */
const GIT_MS = 10_000

/**
 * Which of `notes` git keeps more private than `index`, so they are not shown. Names are relative to `dir`, the folder they are in:
 * git is asked from there, so a memory/ that is a repo of its own answers by its own rules. Fails closed: when git cannot say (it
 * fails, or takes too long), all of them. A folder in no git repo has none.
 */
export async function morePrivateNotes(dir: string, notes: readonly string[], index: string, timeoutMs = GIT_MS): Promise<Set<string>> {
  if (!notes.length || !(await hasGitAbove(dir))) return new Set()
  let failed = false
  const o = { timeoutMs, failed: () => { failed = true } }
  const [ignored, filters] = await Promise.all([ignoredPaths(dir, [...notes, index], o), pathFilters(dir, [...notes, index], o)])
  return new Set(failed ? notes : notes.filter(n => hiddenNote(ignored, filters, n, index)))
}
