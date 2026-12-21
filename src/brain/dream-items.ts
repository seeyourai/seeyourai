// What a night's dream reads: one item per thing that happened, from every source (brain-care/dream-read.ts reads them).

export const DREAM_SOURCES = ['web', 'telegram', 'mail', 'jobs', 'board', 'session'] as const
export type DreamSource = (typeof DREAM_SOURCES)[number]

/** One thing that happened, in the shape every reader gives. */
export interface DreamItem {
  source: DreamSource
  /** The cursor this item moves: `web:<thread>`, `telegram`, `mail`, `jobs`, `board`. */
  cursor: string
  /** ISO time. */
  ts: string
  /** The tie-break within one millisecond (a message id, a job id, a mail file name). Empty when the source has none. */
  id: string
  who?: string
  /** Web only, set by the server and never by the message: the sender's role ('owner' | 'member'); absent = no person known. */
  role?: string
  /** Web only: an outside app posted it (the line has a `source`). Not the owner, whatever the role says. */
  fromSource?: boolean
  /** Web only: a side message of a clone's thread. Not the owner. */
  side?: boolean
  /**
   * Web only, from the server-set sender fields: the line was written in a session signed in on this computer with an
   * owner's own secret (passkey, password, PIN, recovery code) or predates sender fields altogether, and names no person,
   * no approved device, no other computer. Approved devices (any level), the trusted network, this computer's own
   * processes and relayed calls never are.
   */
  ownerSignIn?: boolean
  /** Telegram only: the sender's user id, when the log records it (the history files do; chat-log.jsonl does not). */
  senderId?: string
  text: string
}

/** Says which items are the owner's (or the agent's reply in the owner's thread), given everything the night would read. */
export type OwnerOnly = (fresh: readonly DreamItem[]) => (it: DreamItem) => boolean
