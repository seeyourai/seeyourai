/** Home's feed across every agent (lib/jobs/home-feed.ts, GET /api/brain-changes/feed). Types only: the dashboard page reads them too. */

import type { LearningDigest, ReviewRow } from './learning-review-types.ts'

/** What a row is about: a rule, a note, a skill, a file the agent edited itself, the nightly dream, or a card on its board. */
export type HomeFeedKind = 'rule' | 'note' | 'skill' | 'soul' | 'instructions' | 'schedule' | 'dream' | 'task'

/**
 * What happened. Learning: proposed, held (outside text, never shown here), learned, auto (saved on its own from the owner's
 * words), kept (held text the owner kept), undone, declined, asked (the owner's Request changes, its note in `why`). The agent's own edits: added, changed, removed. The dream: dream,
 * dream-failed, dream-deferred. The board: started, finished.
 */
export type HomeFeedChange =
  | 'proposed' | 'held' | 'learned' | 'auto' | 'kept' | 'undone' | 'declined' | 'asked'
  | 'added' | 'changed' | 'removed'
  | 'dream' | 'dream-failed' | 'dream-deferred'
  | 'started' | 'finished'

export interface HomeFeedRow {
  /** Unique in the feed. */
  key: string
  agent: string
  at: number
  kind: HomeFeedKind
  change: HomeFeedChange
  /** One line of what changed, for a learning row ("New rule: ask before paid bookings"); the text is then its detail. */
  title?: string
  /** When the title is the proposer's own: the first clause of what the change really says, shown with the title. */
  says?: string
  /** The one line (empty for a held change: its text is outside input). */
  text: string
  /** A learned line's trigger and source, for the page to word "From …" as the Memory tab does. */
  from?: string
  source?: string
  why?: string
  /** A board card's id (task rows). */
  card?: string
  /** A file the agent edited: its name (a note's name, `SOUL.md`, a schedule's file). */
  name?: string
  /** A held row's label (`agent` for the agent's own job, `mail`, …); never its text. */
  outside?: string
  /** Why the agent's own work waits for the owner (the day's share of saving on its own is used up). */
  waits?: string
  /** Saved by the upgrade to apply, then review, not when it was proposed. */
  upgrade?: true
  /** A saved line the owner may Request changes on: its change id. */
  changeId?: string
  /** The owner took it back (Flag), or undid it. */
  taken?: boolean
}

/** A day an agent that dreams had no good dream: none at all, or one that failed or was put off. */
export interface DreamMiss { agent: string; day: string; outcome: 'missed' | 'failed' | 'deferred' }

export interface HomeFeed {
  /** The agents read, in name order. */
  agents: string[]
  /** Whether held (outside) text may be read by this session: the signed-in owner only. */
  canReadHeld: boolean
  /** Everything waiting on the owner, every agent's, newest first. */
  waiting: (ReviewRow & { agent: string })[]
  /** The stream, newest first. */
  rows: HomeFeedRow[]
  /** Each agent's own short message about today (and yesterday), when it wrote one. */
  digests: (LearningDigest & { agent: string })[]
  missed: DreamMiss[]
  /** The local days the feed covers, newest first (YYYY-MM-DD). */
  days: string[]
}
