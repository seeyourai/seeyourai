// The task board: an agent's cards, the feed of what changed on them, and what they cost.
//
//   const board = boardOf({ dir: agentFolder, name: 'helperbot' })
//   const hit = await board.find('12')
//   if (!('error' in hit)) await board.change({ action: 'done', id: hit.card.id }, { now: new Date() })
//
// This file is all that other code may use, plus ./view.ts for the dashboard's pages. The program that puts the pieces together also uses
// ./app.ts. tests/layers.test.ts keeps it that way. ./fake.ts is the same thing in memory, for tests.

import type { Board, BoardAction, BoardTask, CardPick } from '../lib/core/board-model.ts'
import { resolveCardId } from '../lib/core/board-model.ts'
import type { Job } from '../workers/index.ts'
import type { FeedLimits } from './feed.ts'
import { readFeed } from './feed.ts'
import type { FeedBy, FeedEvent } from './feed-event.ts'
import type { PrCheckOpts } from './pr-checks.ts'
import { boardDir, boardsRootOf, getBoardsRoot, noteBot, setBoardsRoot } from './spaces.ts'
import { boardReadReport, changeBoard, loadBoard, loadFeed, type BoardChange, type ReadReport } from './store.ts'
import { newSpace } from './manage.ts'
import { readUsageLines, recordJobUsage, type UsageLine } from './usage.ts'

/** Where one agent's board is, and whose it is. */
export interface BoardPlace {
  /** The agent's folder. */
  dir: string
  /** The agent's name: the feed and a new board's prefix are named after it. */
  name: string
}

/** Who made a change, and how it is checked. */
export interface ChangeNote {
  /** When it happened. */
  now: Date
  /** The author a note carries: the person (`@human`) when not given. */
  who?: string
  /** Who is changing it, for the feed. When not given: the person if `who` is the person, else the agent. */
  by?: FeedBy
  /** The feed file's limits; a test passes small ones. */
  feed?: FeedLimits
  /** How a card's pull request is checked before Done (gh, the clock, the cache); a test passes its own. */
  prChecks?: PrCheckOpts
  /** How long to wait for another process's change to the board, in ms; a test passes a short one. */
  lockWaitMs?: number
}

export interface FeedAsk {
  limit?: number
  /** Only lines older than this `ts`. */
  before?: string
  /** Only this card's lines. */
  id?: string
}

/** The card an id or number names (or why none does), and the board it was found on. */
export type Found = CardPick<BoardTask> & { board: Board }

/** One agent's task board. */
export interface TaskBoard {
  /** The cards and ideas, the lanes, the prefix; each card with what it cost. */
  read(): Promise<Board>
  /** The card a person typed names: `HELP-12` in any case, an earlier prefix, `DRAFT-3` for an idea, or a bare number when only one card has it. Never the nearest match. */
  find(typed: string): Promise<Found>
  /** Makes one change, as a person or the agent: adds, moves, notes, finishes a card. The feed logs it. Throws a BoardError with a plain message and an HTTP status. */
  change(act: BoardAction, note: ChangeNote): Promise<BoardChange>
  /** What changed, newest first. Brings the feed up to date with the files first, so a hand edit is in it. */
  feed(ask: FeedAsk & { now: Date }): Promise<FeedEvent[]>
  /** The feed as it was last written, newest first, without comparing the files. */
  feedSoFar(ask?: Omit<FeedAsk, 'id'> & { /** One card's lines; a list is every spelling of its id (a card renamed with its board's prefix). */ id?: string | string[] }): Promise<FeedEvent[]>
  /** Card files left out of `read` (too big, unreadable) and how many cards are past the safety bound. */
  skipped(): Promise<ReadReport>
  /** The folder the cards are in. Two agents that share a space have the same one. */
  folder(): string
  /** What the board's work cost, a line per slice of a session or job. */
  usageLines(): Promise<UsageLine[]>
  /** Counts a finished job on its card; false when it has no card or was counted already. */
  recordJob(job: Job): Promise<boolean>
}

/** The board of one agent. */
export function boardOf({ dir, name }: BoardPlace): TaskBoard {
  return {
    read: () => loadBoard(dir, name),
    async find(typed) {
      const board = await loadBoard(dir, name)
      return { ...resolveCardId(board.tasks, board.ideas ?? [], typed, board.prefix, board.prefixAliases), board }
    },
    change: (act, { now, who, by, ...rest }) => changeBoard(dir, act, now, who, { bot: name, ...(by ? { by } : {}), ...rest }),
    feed: ({ now, ...ask }) => loadFeed(dir, name, now, ask),
    feedSoFar: (ask = {}) => readFeed(dir, ask),
    skipped: () => boardReadReport(dir),
    folder: () => boardDir(dir),
    usageLines: () => readUsageLines(dir),
    recordJob: job => recordJobUsage(dir, job),
  }
}

/** Which boards exist: one shared space, and one of an agent's own. */
export const boardSpaces = {
  /** Reads where this home keeps its boards; every board call after it finds them there. */
  useHome(home: string): void { setBoardsRoot(boardsRootOf(home)) },
  /** Whether this process uses spaces (`useHome` found a boards folder). */
  isOn(): boolean { return !!getBoardsRoot() },
  /** Makes a space (its prefix is `prefix` or made from the name). Refuses a name already taken. */
  create(name: string, prefix?: string): Promise<{ space: string; prefix: string; dir: string }> { return newSpace(name, prefix) },
  /** Says whose folder this is, for a folder not named after its agent: that one still finds the space it was given. */
  noteBot(dir: string, name: string): void { noteBot(dir, name) },
}

export { HUMAN } from '../lib/core/board-model.ts'
export { checkCardPrs, type GhRunner, type PrCheckOpts, prState } from './pr-checks.ts'
export type { Board, BoardAction, BoardTask } from '../lib/core/board-model.ts'
export { BoardError, stamp, type BoardChange, type ReadReport } from './store.ts'
export { finishedJobLines, type UsageLine } from './usage.ts'
export type { FeedBy, FeedEvent } from './feed-event.ts'
