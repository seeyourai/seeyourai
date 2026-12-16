/** The rows of the Memory tab's review list (lib/jobs/learning-review.ts). No imports: the dashboard page reads these types too. */

export interface ReviewRow {
  id: string
  kind: 'instructions' | 'note' | 'skill'
  state: 'queued' | 'quarantined'
  name: string
  /** The line itself; null for a held change whose text this session may not read. */
  text: string | null
  /** The owner's or agent's reason; for dreaming the sources it cited. */
  why: string
  /** What made it: `owner:/learn`, `agent`, `dream`, `job`, or the source for anything else. */
  trigger: string
  source: string
  outside: string | null
  createdAt: number
}

export interface LearnedRow {
  id: string
  kind: string
  /** What was learned (the rule, or the note's line); an undo reads "Removed: ...". */
  text: string
  from: string
  /** accepted | promoted | undone */
  how: 'accepted' | 'promoted' | 'undone'
  why: string
  at: number
  /** For an undo: the change it reversed. */
  undoes?: string
  /** Saved on its own from the owner's own words (BOT_LEARN_AUTO). */
  auto?: true
  /** The owner took it back with Flag. */
  flagged?: boolean
  /** The owner may Flag it: an accepted rule or note that is not an undo, not flagged, not undone. */
  flaggable?: boolean
}
