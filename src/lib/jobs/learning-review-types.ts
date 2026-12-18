/** The rows of the Memory tab's review list (lib/jobs/learning-review.ts). No imports: the dashboard page reads these types too. */

export interface ReviewRow {
  id: string
  kind: 'instructions' | 'note' | 'skill'
  state: 'queued' | 'quarantined'
  name: string
  /** One line of what changed ("New rule: ask before paid bookings"); for a held change, only its kind. The text is the detail. */
  title?: string
  /** When the title is the proposer's own: the first clause of what the change really says, shown beside the title. */
  says?: string
  /** The line itself; null for a held change whose text this session may not read. */
  text: string | null
  /** The owner's or agent's reason; for dreaming the sources it cited. */
  why: string
  /** What made it: `owner:/learn`, `agent`, `dream`, `job`, or the source for anything else. */
  trigger: string
  source: string
  outside: string | null
  createdAt: number
  /** A rewrite of an earlier line ("Rewritten as you asked"): the line it replaces and that line's text (null when held text may not be read). `text` is the After. */
  generalizes?: { of: string; before: string | null; rev?: number; asks?: string[]; earlier?: string[] }
  /** The owner may ask for it to be rewritten (Rewrite…). */
  generalizable?: boolean
  /** A request is out: the Host's card for it. */
  generalizing?: { card: string }
  /** Why the agent's own work waits for the owner instead of being saved on its own (the day's share is used up). */
  waits?: string
}

export interface LearnedRow {
  id: string
  kind: string
  /** One line of what changed ("Note: supplier lead times"); the text is the detail. */
  title?: string
  /** When the title is the proposer's own: the first clause of what the change really says. */
  says?: string
  /** What was learned (the rule, or the note's line); an undo reads "Removed: ...". */
  text: string
  from: string
  /** Where it came from (a dream's citation such as `web:main#a1 2026-12-01`, `mail:m7`), for the page to word. */
  source?: string
  /** accepted | promoted | undone */
  how: 'accepted' | 'promoted' | 'undone'
  why: string
  at: number
  /** For an undo: the change it reversed. */
  undoes?: string
  /** Saved on its own: from the owner's own words (BOT_LEARN_AUTO), or the agent's own work (LEARN_OWN_WORK_AUTO, lib/jobs/auto-apply.ts). */
  auto?: true
  /** Saved by the upgrade to apply, then review (migrations/007), not when it was proposed. */
  upgrade?: true
  /** A note's file in the agent's folder (`memory/<name>.md`), so a /why answer that names it can offer Rewrite and Flag. */
  file?: string
  /** The owner took it back with Flag. */
  flagged?: boolean
  /** When the owner took it back. */
  flaggedAt?: number
  /** The owner may Flag it: an accepted rule or note that is not an undo, not flagged, not undone. */
  flaggable?: boolean
  /** Flagged and still restorable: the owner may put it back with Restore. */
  restorable?: boolean
  /** The owner may ask for it to be rewritten (Rewrite…). */
  generalizable?: boolean
  /** A request is out: the Host's card for it. */
  generalizing?: { card: string }
}

/** A file the agent changed in its own brain directly (lib/jobs/own-edits.ts): listed so the owner can steer; Flag marks it, Undo puts the old file back. */
export interface OwnEditRow {
  id: string
  /** Path inside the agent's folder: `memory/<name>.md`, `SOUL.md`, `CLAUDE.md`, `schedules/<name>.md`, `.agents/skills/<name>/SKILL.md` (or `.claude/skills/...`). */
  path: string
  kind: 'note' | 'soul' | 'instructions' | 'schedule' | 'skill'
  op: 'added' | 'changed' | 'removed'
  at: number
  name: string
  /** A short line of what changed (a note's name and description, or its first new lines). */
  summary: string
  /** The owner may Undo it (a copy of the old file was kept, and it is not undone). */
  undoable: boolean
  flagged?: boolean
  flaggedAt?: number
  undone?: boolean
  undoneAt?: number
}

/** The agent's own short message to the owner about what it learned today (lib/jobs/learning-digest.ts). */
export interface LearningDigest { day: string; text: string; at: number }
