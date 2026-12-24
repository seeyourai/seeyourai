/** The rows of the Memory tab's review list (brain/learning-review.ts). No imports: the dashboard page reads these types too. */

export interface ReviewRow {
  id: string
  kind: 'instructions' | 'note' | 'skill'
  state: 'queued' | 'quarantined'
  name: string
  /** A rule to take out of the instructions (an undo), not one to add. */
  removes?: true
  /** The line itself; null for a held change whose text this session may not read. */
  text: string | null
  /** sha256 of a waiting note's or skill's whole text: a yes sends it back, and is refused when the text changed since. */
  contentHash?: string
  /** The owner's or agent's reason; for dreaming the sources it cited. */
  why: string
  /** Why it waits for the owner instead of taking effect by itself. */
  waits?: string
  /** What made it: `owner:/learn`, `agent`, `dream`, `job`, or the source for anything else. */
  trigger: string
  source: string
  outside: string | null
  /** Held, and the agent may keep it itself (brain/own-held.ts): not the owner's to decide. */
  sorts?: true
  /** Held, and nobody has to decide it: a note from the nightly read of other people's words, gone by itself within this many days. The owner may still keep it. */
  lapses?: number
  createdAt: number
  /** A rewrite of an earlier line ("Rewritten as you asked"): the line it replaces and that line's text (null when held text may not be read). `text` is the After. */
  generalizes?: { of: string; before: string | null; rev?: number; asks?: string[]; earlier?: string[] }
  /** A request is out: the Steward's card for it. */
  generalizing?: { card: string }
  /** The owner may ask the agent for a new version (brain/new-version.ts). `version` names the text on the row, and goes with the ask. */
  askable?: { version: string }
  /** What the owner asked to have changed, until the new version is there. */
  asked?: { words: string; at: number }
  /** The agent sent its text again: the text the owner last read, the whole new one, and what they had asked for. */
  revised?: { number: number; at: number; before: string; after: string; asked: string | null }
}

export interface LearnedRow {
  id: string
  kind: string
  /** What was learned (the rule, or the note's line); an undo reads "Removed: ...". */
  text: string
  from: string
  /** Where it came from (a dream's citation such as `web:main#a1 2026-12-01`, `mail:m7`), for the page to word. */
  source?: string
  /** accepted | promoted | undone */
  how: 'accepted' | 'promoted' | 'undone'
  /** Promoted by the agent itself (a note from its own job or its own day), not by the owner. */
  byAgent?: true
  why: string
  at: number
  /** For an undo: the change it reversed. */
  undoes?: string
  /** Saved on its own from the owner's own words (BOT_LEARN_AUTO). */
  auto?: true
  /** The owner's words a rule of the agent's took effect on, and when they were written. */
  said?: { text: string; at: number }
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
  /** A request is out: the Steward's card for it. */
  generalizing?: { card: string }
}

/** A file the agent changed in its own brain directly (brain/own-edits.ts): listed so the owner can steer; Flag marks it, Undo puts the old file back. */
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

/** The agent's own short message to the owner about what it learned today (brain/learning-digest.ts). */
export interface LearningDigest { day: string; text: string; at: number }
