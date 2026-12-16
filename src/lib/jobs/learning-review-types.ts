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
}
