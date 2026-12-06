// What the Board tab works out before it draws, with no React in it so the tests compile it.

import { assigneeKind, isDone, type Board, type BoardAction, type BoardTask } from '../lib/bot/board-model.ts'
import { reorderable, sortLane, type SortMode } from './board-sort.ts'

/** The cards of one lane, in the daemon's order (by position). */
export const laneOf = (board: Board, status: string): BoardTask[] => board.tasks.filter(t => t.status === status)

/** The cards of one lane as the chosen sort puts them: what the page draws. */
export const laneCards = (board: Board, status: string, mode: SortMode): BoardTask[] =>
  sortLane(laneOf(board, status), mode, isDone(status, board.statuses))

/**
 * The card whose details the address names. `stale`: it names one the board does not have
 * (deleted, or an old link), so the board shows no sheet and the address should be cleaned up.
 */
export function cardOpen(board: Board, id: string | null): { task: BoardTask | null; stale: boolean } {
  const task = id ? board.tasks.find(t => t.id === id) ?? null : null
  return { task, stale: !!id && !task }
}

/**
 * Where a dragged card lands: its index among the lane's OTHER cards (the number the daemon's
 * `move` takes). `over` is the card the pointer is on and `after` whether it is in that card's
 * lower half; no card (the lane's empty space) means the end.
 */
export function dropIndex(lane: Pick<BoardTask, 'id'>[], moving: string, over: string | null, after: boolean): number {
  const ids = lane.map(t => t.id).filter(id => id !== moving)
  const at = over === null ? -1 : ids.indexOf(over)
  return at < 0 ? ids.length : after ? at + 1 : at
}

/** `@helperbot` as a chip says it: the person is "you". */
export function chipLabel(assignee: string, bot: string): string {
  const kind = assigneeKind(assignee, bot)
  return kind === 'human' ? 'you' : assignee.trim().replace(/^@/, '')
}

/** Labels typed in one box, as a list: comma separated, no blanks, no repeats. */
export function parseLabels(text: string): string[] {
  return [...new Set(text.split(',').map(s => s.trim()).filter(Boolean))]
}

/**
 * What dropping a card on a lane asks the daemon. In the Queue, into a lane that is a queue: where
 * in the lane (that writes positions). Otherwise only a move to ANOTHER lane, to its end, so no
 * position is written for a place nobody chose; and a drop inside its own lane is nothing (null),
 * not an error. `done`: the lane is the Done lane, which is ordered by date in every sort.
 */
export function moveFor(mode: SortMode, id: string, from: string | undefined, lane: string, index: number, done = false): Extract<BoardAction, { action: 'move' }> | null {
  if (reorderable(mode, done)) return { action: 'move', id, status: lane, index }
  return from === lane ? null : { action: 'move', id, status: lane }
}

/** Whether the cards of this lane show their place in the queue (1, 2, 3 ...): the first lane, in the Queue. */
export const showsPosition = (mode: SortMode, status: string, statuses: string[]): boolean =>
  mode === 'queue' && status === statuses[0] && !isDone(status, statuses)
