// What one line of a bot's board feed is (board/feed.ts writes and reads them). Types and
// one list only, no imports, so the dashboard's pages can use them without the file functions.

/** `added`, `removed`, `status`, `note`, `reorder`, or the name of the field that changed. */
export type FeedKind = 'added' | 'removed' | 'status' | 'title' | 'priority' | 'assignee' | 'labels' | 'dependencies' | 'reorder' | 'note' | 'description' | 'idea' | 'accepted' | 'sent-back' | 'learning'
export const FEED_KINDS: readonly FeedKind[] = ['added', 'removed', 'status', 'title', 'priority', 'assignee', 'labels', 'dependencies', 'reorder', 'note', 'description', 'idea', 'accepted', 'sent-back', 'learning']

/** On a `learning` line: what became of it. Learning lines are not on the board's feed file; the feed route adds them (brain-care/learning-feed.ts). */
export type LearningChange = 'learned' | 'auto' | 'kept' | 'undone' | 'proposed' | 'declined' | 'withdrawn' | 'flagged' | 'restored' | 'held' | 'dream' | 'setting'

/** Who made the change: the bot (its CLI), the person (the dashboard), or not known (found by a compare with no hint). */
export type FeedBy = 'bot' | 'person' | 'unknown'

export interface FeedEvent {
  /** ISO time. */
  ts: string
  bot: string
  /** The card's id, so a page can link to it. */
  id: string
  title: string
  kind: FeedKind
  from?: string
  to?: string
  /** What a note appended, or what text changed. */
  text?: string
  /** On a status line: who the card is assigned to (`@name`, comma separated). */
  who?: string
  /** Why it was added, started, finished or moved, when the one who did it said. */
  why?: string
  /** `learning` lines: what became of it. Its `title` is the one line, `from` the trigger and `text` the source (for the Why words). */
  change?: LearningChange
  /** A `setting` line's record, when this reader may take the change back (brain-care/learning-feed.ts). */
  undo?: string
  by: FeedBy
  /**
   * The agent's own live session wrote every word on this line, its card's title included (board/own-session.ts). Set when the
   * line is written and never afterwards; `by: 'bot'` does not say it (a job, a clone and the harness write as the agent too).
   */
  own?: true
}
